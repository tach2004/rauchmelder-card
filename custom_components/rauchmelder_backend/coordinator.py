"""Dashboard-independent forwarding with a durable conservative echo barrier."""
import asyncio
from collections import deque
from datetime import timedelta
from os.path import exists
from time import monotonic
from uuid import uuid4

import voluptuous as vol
from homeassistant.core import CoreState, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from .alarm_rules import identifier, registry_device, source_entity, source_valid, validate_settings
from .const import API, EVENTS, JOURNAL_LIMIT, SIREN_EVENTS, TONES, VERSION

QUIET = {"clear", "silenced"}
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
        self.journal = {}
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
                    if (not isinstance(reservation, list) or len(reservation) != 2 or
                        type(reservation[0]) is not int or reservation[0] not in (1, 2, 3) or
                        type(reservation[1]) not in (int, float) or not 0 < reservation[1] < 1e12):
                        raise ValueError
                self.journal = journal
            elif await self.hass.async_add_executor_job(exists, self.store.path):
                self.fault = True
        except (ValueError, KeyError, TypeError, OSError, vol.Invalid):
            self.fault = True
        self.listen()

    async def save(self, raw, revision):
        async with self.lock:
            if self.closed or self.fault:
                raise RuntimeError("configuration unavailable")
            if revision != self.revision:
                raise ValueError("revision conflict")
            config = validate_settings(self.hass, raw)
            await self.store.async_save({"config": config, "journal": self.journal})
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
        if self.closed or self.fault or not self.config["enabled"]:
            return
        entities = {source_entity(rule) for rule in self.config["rules"] if rule["enabled"]}
        if entities:
            self.listeners.append(async_track_state_change_event(self.hass, entities, self.receive))
            self.listeners.append(async_dispatcher_connect(self.hass, "mqtt_connection_state", self.mqtt_changed))
            self.listeners.append(self.hass.bus.async_listen("homeassistant_started", self.mqtt_changed))
            self.schedule_status()

    @callback
    def mqtt_changed(self, _status):
        self.ready_at = monotonic() + RECONNECT_GUARD
        self.schedule_status()
        self.publish()

    def schedule_status(self):
        if self.ready_handle:
            self.ready_handle.cancel()
        self.ready_handle = self.hass.loop.call_later(max(0, self.ready_at - monotonic()), self.publish)

    def ready(self):
        if self.closed or self.fault or self.hass.state != CoreState.running or monotonic() < self.ready_at:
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
                "status": status, "active_sources": active, "events": list(self.history)}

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
        if not self.ready() or not old or not new or new.last_changed <= self.valid_after or old.state == new.state or any(
            state.attributes.get("restored") for state in (old, new)
        ):
            return
        for rule in self.config["rules"]:
            if not rule["enabled"] or source_entity(rule) != new.entity_id:
                continue
            kind = rule["event"]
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
            if kind in SIREN_EVENTS:
                source = rule["source"]
                if (not rule["allow_siren"] or source["device"] in self.journal or
                    TONES.get(old.state, 99) >= TONES[tone] or
                    not self.hass.states.is_state(source["smoke"], "off")):
                    continue
            record = {"id": uuid4().hex, "source": new.entity_id, "event": kind,
                      "time": new.last_changed.isoformat(), "tone": tone,
                      "targets": [target["alarm"] for target in rule["targets"]], "results": {}}
            self.history.appendleft(record)
            for target in rule["targets"]:
                self.enqueue(target["device"], (priority, self.revision, rule, target, record))
        if self.pending and not self.flush_handle:
            self.flush_handle = self.hass.loop.call_later(0.06, self.flush)
        self.publish()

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
        target, record = job[3:]
        record["results"][target["alarm"]] = {"outcome": outcome, "reason": reason}
        self.publish()

    def check(self, job, reservation):
        _, revision, rule, target, _ = job
        tone = EVENTS[rule["event"]][2]
        if self.revision != revision or not self.config["enabled"] or self.closed:
            return "configuration_changed"
        if not self.ready():
            return "unavailable"
        if not source_valid(self.hass, rule) or not self.hass.states.is_state(
            source_entity(rule), EVENTS[rule["event"]][1]
        ):
            return "source_changed"
        if rule["event"] in SIREN_EVENTS:
            if rule["source"]["device"] in self.journal:
                return "echo"
            if not self.hass.states.is_state(rule["source"]["smoke"], "off"):
                return "source_changed"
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
        if reservation and reservation[0] >= rank and not (
            siren.state in QUIET and siren.last_changed.timestamp() > reservation[1]
        ):
            return "duplicate_or_priority"
        return None

    async def send(self, owner):
        try:
            while not self.closed and (job := self.pending.pop(owner, None)) is not None:
                async with self.lock:
                    reservation = self.journal.get(owner)
                    reason = self.check(job, reservation)
                    if reason is None and reservation is None and len(self.journal) >= JOURNAL_LIMIT:
                        reason = "capacity"
                    if reason:
                        self.finish(job, "skipped", reason)
                        continue
                    target, record = job[3:]
                    tone = record["tone"]
                    intent = {**self.journal, owner: [TONES[tone], dt_util.utcnow().timestamp()]}
                    try:
                        await self.store.async_save({"config": self.config, "journal": intent})
                    except Exception:
                        self.fault = True
                        self.listen()
                        self.finish(job, "failed", "storage")
                        continue
                    self.journal = intent
                if reason := self.check(job, reservation):
                    self.finish(job, "skipped", reason)
                    continue
                if (next_job := self.pending.get(owner)) and next_job[0] > job[0] and next_job[4]["tone"] != tone:
                    self.finish(job, "skipped", "duplicate_or_priority")
                    continue
                try:
                    async with asyncio.timeout(8):
                        await self.hass.services.async_call(
                            "select", "select_option",
                            {"entity_id": target["alarm"], "option": tone}, blocking=True
                        )
                except Exception:
                    self.finish(job, "failed", "service")
                else:
                    self.finish(job, "sent")
        finally:
            self.workers.pop(owner, None)

    async def stop(self):
        self.closed = True
        self.listen()
        if self.flush_handle:
            self.flush_handle.cancel()
        if self.ready_handle:
            self.ready_handle.cancel()
        self.pending.clear()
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
            pass
