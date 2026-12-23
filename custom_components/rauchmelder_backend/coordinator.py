"""Dashboard-independent forwarding with a durable conservative echo barrier."""
import asyncio
from collections import deque
from datetime import timedelta
from os.path import exists
from time import monotonic
from uuid import uuid4

import voluptuous as vol
from homeassistant.const import EVENT_CALL_SERVICE
from homeassistant.core import Context, CoreState, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_track_state_change_event, async_track_state_report_event
from homeassistant.util import dt as dt_util

from .alarm_rules import DEVICE, identifier, registry_device, source_entity, source_valid, validate_settings
from .const import ALARM_EVENT, API, EVENTS, JOURNAL_LIMIT, SIREN_EVENTS, TONES, VERSION

from .reservations import QUIET, Reservations
MAX_AGE = timedelta(hours=25)
RECONNECT_GUARD = 15


def mqtt_connected(hass):
    if "mqtt" not in hass.config.components:
        return False
    from homeassistant.components.mqtt import is_connected
    try:
        return is_connected(hass)
    except KeyError:
        return False


class Forwarding:
    """Own all listeners, target workers, reservations and configuration."""

    def __init__(self, hass, store):
        self.hass = hass
        self.store = store
        self.config = {"enabled": False, "rules": []}
        self.revision = uuid4().hex
        self.reservations = Reservations(self)
        self.own_calls = deque(maxlen=256)
        self.persist_task = None
        self.reset_epoch = 0
        self.history = deque(maxlen=32)
        self.subscribers = set()
        self.lock = asyncio.Lock()
        self.listeners = []
        self.pending = {}
        self.workers = {}
        self.flush_handle = None
        self.ready_handle = None
        self.publish_handle = None
        self.closed = False
        self.fault = False
        self.ready_at = monotonic() + RECONNECT_GUARD
        self.valid_after = dt_util.utcnow()

    async def load(self):
        try:
            if (data := await self.store.async_load()) is not None:
                self.config = validate_settings(self.hass, data["config"], registry=False)
                journal = data["journal"]
                if not isinstance(journal, dict) or len(journal) > JOURNAL_LIMIT:
                    raise ValueError
                for device, reservation in journal.items():
                    identifier(device)
                    if (not isinstance(reservation, list) or len(reservation) != 5 or
                        type(reservation[0]) is not int or reservation[0] not in (0, 1, 2, 3) or
                        type(reservation[1]) not in (int, float) or not 0 < reservation[1] < 1e12 or
                        reservation[2] not in ("automatic", "manual", "query", "legacy", "reset", "stopping", "failed") or
                        type(reservation[3]) is not bool or type(reservation[4]) is not bool):
                        raise ValueError
                self.reservations.records = journal
                self.reservations.devices = {owner: DEVICE(device) for owner, device in data.get("devices", {}).items()
                                             if owner in journal and device.get("device") == owner}
                self.reservations.uncertain = data.get("unmapped_intent") is True
                reset = data.get("reset")
                if isinstance(reset, dict) and type(reset.get("cleared")) is int and reset["cleared"] >= 0:
                    self.reservations.reset = reset
                elif any(record[4] for record in journal.values()):
                    self.reservations.reset = {"cleared": 0}
            elif await self.hass.async_add_executor_job(exists, self.store.path):
                self.fault = True
        except (AttributeError, ValueError, KeyError, TypeError, OSError, vol.Invalid):
            self.fault = True
        self.listen()

    async def save(self, raw, revision):
        async with self.lock:
            if self.closed or self.fault:
                raise RuntimeError("configuration unavailable")
            if revision != self.revision:
                raise ValueError("revision conflict")
            config = validate_settings(self.hass, raw)
            await self.persist(config)
            if self.closed:
                raise RuntimeError("configuration unloaded")
            self.config = config
            self.valid_after = dt_util.utcnow()
            self.revision = uuid4().hex
            self.listen()
            self.publish()
            return self.snapshot()

    @callback
    def listen(self):
        for unsubscribe in self.listeners:
            unsubscribe()
        self.listeners.clear()
        if self.ready_handle:
            self.ready_handle.cancel()
            self.ready_handle = None
        if self.closed or self.fault:
            return
        tracked = self.reservations.rebuild()
        if tracked:
            self.listeners.append(async_track_state_change_event(self.hass, tracked, self.reservations.observe))
            self.listeners.append(async_track_state_report_event(self.hass, tracked, self.reservations.observe))
            self.listeners.append(self.hass.bus.async_listen(EVENT_CALL_SERVICE, self.reservations.service))
        if not self.config["enabled"]:
            return
        entities = {source_entity(rule) for rule in self.config["rules"] if rule["enabled"]}
        if entities:
            self.listeners.append(async_track_state_change_event(self.hass, entities, self.receive))
            self.listeners.append(async_dispatcher_connect(self.hass, "mqtt_connection_state", self.mqtt_changed))
            self.listeners.append(self.hass.bus.async_listen("homeassistant_started", self.mqtt_changed))
            self.schedule_status()

    async def persist(self, config=None):
        reset = self.reservations.reset
        await self.store.async_save({"config": config if config is not None else self.config,
                                    "journal": dict(self.reservations.records), "reset": dict(reset) if reset else None,
                                    "devices": {owner: device for owner, device in self.reservations.devices.items()
                                                if owner in self.reservations.records},
                                    "unmapped_intent": self.reservations.uncertain})

    def reservations_changed(self):
        self.publish()
        if not self.closed and (self.persist_task is None or self.persist_task.done()):
            self.persist_task = self.hass.async_create_background_task(
                self.persist_reservations(), "rauchmelder_backend journal", eager_start=False
            )

    async def persist_reservations(self):
        async with self.lock:
            while not self.closed and not self.fault:
                saved = dict(self.reservations.records)
                uncertain = self.reservations.uncertain
                try:
                    await self.persist()
                except Exception:
                    self.fault = True
                    self.listen()
                    self.publish()
                    return
                if saved == self.reservations.records and uncertain == self.reservations.uncertain:
                    return

    async def reset_events(self):
        async with self.lock:
            if self.closed or self.fault:
                raise RuntimeError("configuration unavailable")
            self.reset_epoch += 1
            self.pending.clear()
            self.reservations.reset = {"cleared": 0}
            for owner, device in self.reservations.devices.items():
                smoke, siren = (self.hass.states.get(device[key]) for key in ("smoke", "siren"))
                if owner not in self.reservations.records and (
                    not smoke or smoke.state != "off" or not siren or siren.state not in QUIET
                ):
                    self.reservations.mark(owner, "reset", persist=False)
            for owner, record in list(self.reservations.records.items()):
                self.reservations.records[owner] = [*record[:4], True]
            self.history.clear()
            self.reservations.reconcile()
            if len(self.reservations.records) < JOURNAL_LIMIT:
                self.reservations.uncertain = False
            try:
                await self.persist()
            except Exception:
                self.fault = True
                self.listen()
                self.publish()
                raise
            self.publish()
            return self.reservations.snapshot()["reset"]

    @callback
    def mqtt_changed(self, _status):
        self.ready_at = monotonic() + RECONNECT_GUARD
        self.schedule_status()
        self.reservations.reconcile()
        self.publish()

    def schedule_status(self):
        if self.ready_handle:
            self.ready_handle.cancel()
        self.ready_handle = self.hass.loop.call_later(max(0, self.ready_at - monotonic()), self.publish)

    def ready(self, *, smoke=False):
        if self.closed or self.fault or self.hass.state != CoreState.running or (not smoke and monotonic() < self.ready_at):
            return False
        return mqtt_connected(self.hass)

    def snapshot(self):
        active = []
        invalid = False
        for rule in self.config["rules"]:
            if not rule["enabled"]:
                continue
            entity = source_entity(rule)
            state = self.hass.states.get(entity)
            if state and state.state == EVENTS[rule["event"]][1] and entity not in active:
                active.append(entity)
            invalid |= not source_valid(self.hass, rule) or not all(
                registry_device(self.hass, target) for target in rule["targets"]
            )
        status = ("unavailable" if self.closed else
                  "configuration_error" if self.fault else
                  "disabled" if not self.config["enabled"] else
                  "configuration_error" if invalid else
                  "active" if self.ready() else "unavailable")
        return {"api": API, "version": VERSION, "revision": self.revision, "config": self.config,
                "status": status, "active_sources": active, "events": list(self.history),
                **self.reservations.snapshot()}

    @callback
    def publish(self):
        if self.subscribers and self.publish_handle is None:
            self.publish_handle = self.hass.loop.call_soon(self.send_snapshot)

    @callback
    def send_snapshot(self):
        self.publish_handle = None
        if self.subscribers:
            snapshot = self.snapshot()
            for subscriber in list(self.subscribers):
                subscriber(snapshot)

    @callback
    def receive(self, event):
        old = event.data.get("old_state")
        new = event.data.get("new_state")
        if not self.ready(smoke=True) or not old or not new or new.last_changed <= self.valid_after or old.state == new.state or any(
            state.attributes.get("restored") for state in (old, new)
        ):
            return
        emitted = set()
        for rule in self.config["rules"]:
            if not rule["enabled"] or source_entity(rule) != new.entity_id:
                continue
            kind = rule["event"]
            if not self.ready(smoke=kind == "smoke"):
                continue
            _, state, tone, priority = EVENTS[kind]
            if new.state != state or not source_valid(self.hass, rule):
                continue
            if kind == "smoke" and old.state != "off":
                continue
            if kind == "panel" and old.state not in {
                "disarmed", "armed_home", "armed_away", "armed_night", "armed_vacation",
                "armed_custom_bypass", "arming", "pending"
            }:
                continue
            source = rule["source"]
            if isinstance(source, dict) and self.source_is_echo_blocked(source["device"]):
                continue

            if kind in SIREN_EVENTS:
                self.reservations.reconcile()
                source = rule["source"]
                if (
                    source["device"] in self.reservations.records
                    or self.reservations.uncertain
                    or TONES.get(old.state, 99) >= TONES[tone]
                ):
                    continue

            # This event describes the original source transition, never a target
            # command. Multiple forwarding rules for the same source/event still
            # produce exactly one HA event.
            event_key = (kind, new.entity_id)
            if event_key not in emitted:
                device = (
                    dr.async_get(self.hass).async_get(source["device"])
                    if isinstance(source, dict) else None
                )
                source_name = (
                    (device.name_by_user or device.name) if device else None
                ) or new.attributes.get("friendly_name") or new.entity_id
                self.hass.bus.async_fire(ALARM_EVENT, {
                    "event_id": uuid4().hex,
                    "event_type": kind,
                    "source_entity": new.entity_id,
                    "source_name": source_name,
                    "source_state": new.state,
                    "occurred_at": new.last_changed.isoformat(),
                })
                emitted.add(event_key)

            if kind in SIREN_EVENTS:
                # The opt-in controls forwarding only. HA notifications remain
                # independent of whether forwarding is enabled for siren events.
                if not rule["allow_siren"]:
                    continue
                smoke_rule = any(
                    candidate["enabled"] and candidate["event"] == "smoke" and
                    candidate["source"]["device"] == source["device"]
                    for candidate in self.config["rules"]
                    if isinstance(candidate["source"], dict)
                )
                # Keep the existing forwarding priority: smoke is forwarded once
                # as fire; the subsequent siren escalation is still published to HA.
                if smoke_rule and self.hass.states.is_state(source["smoke"], "on"):
                    continue

            record = {"id": uuid4().hex, "source": new.entity_id, "event": kind,
                      "time": new.last_changed.isoformat(), "tone": tone,
                      "targets": [target["alarm"] for target in rule["targets"]], "results": {}}
            self.history.appendleft(record)
            for target in rule["targets"]:
                self.enqueue(target["device"], (priority, self.revision, rule, target, record, self.reset_epoch))
        if self.pending and not self.flush_handle:
            self.flush_handle = self.hass.loop.call_later(0.06, self.flush)
        self.publish()

    def source_is_echo_blocked(self, owner):
        """Block a device from relaying while its automatic echo reservation is active."""
        record = self.reservations.records.get(owner)
        return self.reservations.uncertain or bool(
            record and record[2] in {"automatic", "failed", "legacy", "reset", "stopping"}
        )

    def enqueue(self, owner, job):
        previous = self.pending.get(owner)
        if previous is not None and previous[0] >= job[0]:
            self.finish(job, "skipped", "duplicate_or_priority")
            return
        if previous is not None:
            self.finish(previous, "skipped", "duplicate_or_priority")
        if owner not in self.pending and len(self.pending) + len(self.workers) >= JOURNAL_LIMIT:
            self.finish(job, "skipped", "capacity")
            return
        self.pending[owner] = job

    @callback
    def flush(self):
        self.flush_handle = None
        if self.closed:
            return
        for owner in list(self.pending):
            if owner not in self.workers:
                self.workers[owner] = self.hass.async_create_background_task(
                    self.send(owner), "rauchmelder_backend target", eager_start=False
                )

    def finish(self, job, outcome, reason=None):
        target, record = job[3:5]
        record["results"][target["alarm"]] = {"outcome": outcome, "reason": reason}
        self.publish()

    def check(self, job, reservation):
        _, revision, rule, target, _, epoch = job
        tone = EVENTS[rule["event"]][2]
        if self.revision != revision or self.reset_epoch != epoch or not self.config["enabled"] or self.closed:
            return "configuration_changed"
        if not self.ready(smoke=rule["event"] == "smoke"):
            return "unavailable"
        if not source_valid(self.hass, rule) or not self.hass.states.is_state(
            source_entity(rule), EVENTS[rule["event"]][1]
        ):
            return "source_changed"
        if isinstance(rule["source"], dict) and self.source_is_echo_blocked(rule["source"]["device"]):
            return "echo"
        if rule["event"] in SIREN_EVENTS:
            source = rule["source"]
            if source["device"] in self.reservations.records or self.reservations.uncertain:
                return "echo"
            smoke_rule = any(
                candidate["enabled"] and candidate["event"] == "smoke" and
                candidate["source"]["device"] == source["device"]
                for candidate in self.config["rules"]
                if isinstance(candidate["source"], dict)
            )
            if smoke_rule and self.hass.states.is_state(source["smoke"], "on"):
                return "smoke_priority"
        if not registry_device(self.hass, target):
            return "registry"
        smoke, siren, select_state = (self.hass.states.get(target[key]) for key in ("smoke", "siren", "alarm"))
        if not smoke or not siren or not select_state or select_state.state == "unavailable":
            return "unavailable"
        if smoke.state == "on":
            return "smoke"
        now = dt_util.utcnow()
        if smoke.state != "off" or siren.state not in TONES or any(
            state.attributes.get("restored") or not timedelta(0) <= now - state.last_reported <= MAX_AGE
            for state in (smoke, siren)
        ):
            return "uncertain"
        options = select_state.attributes.get("options")
        if not isinstance(options, (list, tuple)) or tone not in options:
            return "option"
        rank = TONES[tone]
        if TONES[siren.state] >= rank:
            return "duplicate_or_priority"
        # A manual test guards incoming echoes, but adds no outgoing priority.
        if reservation and reservation[0] >= rank:
            return "duplicate_or_priority"
        return None

    async def send(self, owner):
        try:
            while not self.closed and (job := self.pending.pop(owner, None)) is not None:
                async with self.lock:
                    reservation = self.reservations.records.get(owner)
                    reason = self.check(job, reservation)
                    if reason is None and reservation is None and len(self.reservations.records) >= JOURNAL_LIMIT:
                        reason = "capacity"
                    if reason:
                        self.finish(job, "skipped", reason)
                        continue
                    target, record = job[3:5]
                    tone = record["tone"]
                    intent = self.reservations.mark(owner, "automatic", rank=TONES[tone], persist=False)
                    try:
                        await self.persist()
                    except Exception:
                        self.fault = True
                        self.listen()
                        self.finish(job, "failed", "storage")
                        continue
                if reason := self.check(job, reservation):
                    self.reservations.discard(owner, intent, reservation)
                    self.finish(job, "skipped", reason)
                    continue
                if (next_job := self.pending.get(owner)) and next_job[0] > job[0] and next_job[4]["tone"] != tone:
                    self.reservations.discard(owner, intent, reservation)
                    self.finish(job, "skipped", "duplicate_or_priority")
                    continue
                context = Context()
                self.own_calls.append(context.id)
                try:
                    async with asyncio.timeout(8):
                        await self.hass.services.async_call(
                            "select", "select_option",
                            {"entity_id": target["alarm"], "option": tone}, blocking=True, context=context
                        )
                except Exception:
                    self.reservations.failed(owner, intent)
                    self.finish(job, "failed", "service")
                else:
                    self.finish(job, "sent")
        finally:
            self.workers.pop(owner, None)
            self.reservations.reconcile()

    async def stop(self):
        self.closed = True
        self.listen()
        if self.flush_handle:
            self.flush_handle.cancel()
        if self.ready_handle:
            self.ready_handle.cancel()
        self.pending.clear()
        if self.reservations.timer:
            self.reservations.timer.cancel()
        if self.publish_handle:
            self.publish_handle.cancel()
        self.send_snapshot()
        self.subscribers.clear()
        tasks = list(self.workers.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        async with self.lock:
            if self.persist_task and not self.fault and self.hass.state == CoreState.running:
                try:
                    await self.persist()
                except OSError:
                    self.fault = True
