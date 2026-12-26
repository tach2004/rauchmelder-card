"""Independent Home Assistant alarm notifications, separate from forwarding rules."""
import asyncio
import logging
from collections import deque
from uuid import uuid4

import voluptuous as vol
from homeassistant.core import callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .alarm_rules import DEVICE, identifier, registry_device
from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

EVENT_NAME = DOMAIN + "_notification"
RESULT_EVENT_NAME = DOMAIN + "_notification_result"
HISTORY_LIMIT = 32
RESULT_TIMEOUT = 60
KINDS = {
    "smoke": ("smoke", "on"),
    "pre_alarm": ("siren", "pre_alarm"),
    "fire": ("siren", "fire"),
    "burglar": ("siren", "burglar"),
    "panel": (None, "triggered"),
}
RANK = {"clear": 0, "silenced": 0, "burglar": 1, "pre_alarm": 2, "fire": 3}
# These states can precede a newly observed alarm without proving that the
# alarm is a duplicate. This matters when a device reconnects or self-tests.
UNKNOWN_SIREN_PREDECESSORS = {"unknown", "unavailable", "self_test"}
UNKNOWN_SMOKE_PREDECESSORS = {"unknown", "unavailable"}
PANEL_IDLE = {"disarmed", "armed_home", "armed_away", "armed_night", "armed_vacation",
              "armed_custom_bypass", "arming", "pending", "disarming", "unknown", "unavailable"}
# Only actions which can have caused a siren command suppress a notification.
# A query is read-only and must not hide a genuine alarm reported in its reply.
SIREN_ECHO_RESERVATION_KINDS = {
    "automatic", "failed", "legacy", "reset", "stopping",
}
SUPPRESSION_REASONS = SIREN_ECHO_RESERVATION_KINDS
RULE = vol.Schema({
    vol.Required("id"): identifier,
    vol.Required("event"): vol.In(KINDS),
    vol.Required("enabled"): bool,
    vol.Optional("ios_interruption_level", default="inherit"): vol.In(
        {"inherit", "standard", "passive", "active", "time-sensitive", "critical"}
    ),
    vol.Required("source"): vol.Any(DEVICE, vol.All(str, vol.Match(r"^alarm_control_panel\.[a-z0-9_]{1,200}$"))),
})
SETTINGS = vol.Schema({
    vol.Required("enabled"): bool,
    vol.Required("rules"): vol.All([RULE], vol.Length(max=256)),
})
HISTORY_STATUSES = {"pending", "sent", "unconfirmed", "suppressed"}


def source_entity(rule):
    field = KINDS[rule["event"]][0]
    return rule["source"] if field is None else rule["source"][field]


def valid_source(hass, rule):
    if rule["event"] == "panel":
        entry = er.async_get(hass).async_get(rule["source"])
        return entry is not None and not entry.disabled_by
    fields = ("smoke",) if rule["event"] == "smoke" else ("siren", "smoke")
    return registry_device(hass, rule["source"], fields)


def display_source_name(hass, source, state):
    """Prefer the physical device's display name over an entity-specific suffix."""
    if isinstance(source, dict):
        device = dr.async_get(hass).async_get(source["device"])
        if device is not None:
            for name in (device.name_by_user, device.name):
                if isinstance(name, str) and name.strip():
                    return name.strip()
    return state.attributes.get("friendly_name") or state.entity_id


def validate(hass, raw, registry=True):
    config = SETTINGS(raw)
    ids, pairs = set(), set()
    for rule in config["rules"]:
        if rule["id"] in ids:
            raise vol.Invalid("duplicate notification rule")
        ids.add(rule["id"])
        panel = rule["event"] == "panel"
        if panel != isinstance(rule["source"], str):
            raise vol.Invalid("invalid notification source")
        pair = (rule["event"], source_entity(rule))
        if pair in pairs:
            raise vol.Invalid("duplicate notification source and event")
        pairs.add(pair)
        if registry and config["enabled"] and rule["enabled"] and not valid_source(hass, rule):
            raise vol.Invalid("invalid notification source registry assignment")
    return config


def _valid_history_item(item):
    if not isinstance(item, dict):
        return False
    return (
        isinstance(item.get("event_id"), str) and len(item["event_id"]) == 32
        and item.get("event_type") in KINDS
        and isinstance(item.get("source_entity"), str)
        and isinstance(item.get("source_name"), str)
        and isinstance(item.get("occurred_at"), str)
        and item.get("status") in HISTORY_STATUSES
        and (item.get("target") is None or isinstance(item.get("target"), str))
        and (item.get("reported_at") is None or isinstance(item.get("reported_at"), str))
        and type(item.get("manual", False)) is bool
        and (
            (item.get("status") == "suppressed" and item.get("suppression_reason") in SUPPRESSION_REASONS)
            or (item.get("status") != "suppressed" and item.get("suppression_reason") is None)
        )
    )


class NotificationStore(Store):
    """Treat a failed HA Store write as a failed configuration save."""

    async def async_save(self, data):
        self._write_completed = False
        await super().async_save(data)
        if not self._write_completed:
            raise OSError("notification configuration was not saved")

    async def _async_write_data(self, data):
        await super()._async_write_data(data)
        self._write_completed = True


class Notifications:
    """Owns its config, persistence, history and listeners; never changes forwarding config."""

    def __init__(self, hass, reservations):
        self.hass = hass
        self.reservations = reservations
        self.store = NotificationStore(hass, 1, DOMAIN + "_notifications", private=True, atomic_writes=True)
        self.config = {"enabled": False, "rules": []}
        self.revision = uuid4().hex
        self.listeners = []
        self.subscribers = set()
        self.history = deque(maxlen=HISTORY_LIMIT)
        self.pending_handles = {}
        self.closed = False
        self.loaded = False
        self.activated = False
        self.load_error = False
        self.load_task = None
        self.lock = asyncio.Lock()

    def start_loading(self):
        """Start persistence loading independently; forwarding startup never awaits it."""
        if self.load_task is None:
            try:
                self.load_task = self.hass.async_create_task(
                    self.load(), "rauchmelder_backend notifications", eager_start=False
                )
            except Exception:
                self.loaded = True
                self.load_error = True
                _LOGGER.exception("Unable to schedule notification initialization")
                self.publish()
        return self.load_task

    async def load(self):
        """Load only the notification store; failure is isolated from forwarding."""
        try:
            raw = await self.store.async_load()
            if raw is not None:
                # The first notification release stored the config object directly.
                # Accept that legacy shape as well as the current config/history envelope.
                if isinstance(raw, dict) and "config" in raw:
                    config_raw = raw["config"]
                    history_raw = raw.get("history", [])
                else:
                    config_raw, history_raw = raw, []
                self.config = validate(self.hass, config_raw, registry=False)
                if isinstance(history_raw, list):
                    for item in history_raw[-HISTORY_LIMIT:]:
                        if _valid_history_item(item):
                            restored = dict(item)
                            # A pending action cannot be proven to have completed
                            # after Home Assistant restarts.
                            if restored["status"] == "pending":
                                restored["status"] = "unconfirmed"
                            self.history.append(restored)
        except Exception:
            self.load_error = True
            _LOGGER.exception("Unable to initialize the independent notification subsystem")
        self.loaded = True
        if self.activated:
            self.listen()
        self.publish()

    def activate(self):
        """Allow event listeners only after the forwarding runtime has finished loading."""
        if self.closed:
            return
        self.activated = True
        if self.loaded:
            self.listen()
        self.publish()

    def _stored_data(self, config=None):
        return {
            "config": config if config is not None else self.config,
            "history": list(self.history),
        }

    async def save(self, raw, revision):
        async with self.lock:
            if self.closed or not self.loaded:
                raise RuntimeError("notifications unavailable")
            if revision != self.revision:
                raise ValueError("revision conflict")
            config = validate(self.hass, raw)
            await self.store.async_save(self._stored_data(config))
            self.config = config
            self.load_error = False
            self.revision = uuid4().hex
            self.listen()
            self.publish()
            return self.snapshot()

    async def persist_history(self):
        async with self.lock:
            if self.closed or not self.loaded or self.load_error:
                return
            try:
                await self.store.async_save(self._stored_data())
            except Exception:
                # A history write failure must not disable state listeners or
                # change the independent forwarding runtime.
                _LOGGER.exception("Unable to persist notification history")

    async def reset_history(self):
        """Clear only notification history while preserving its configuration."""
        async with self.lock:
            if self.closed or not self.loaded or self.load_error:
                raise RuntimeError("notifications unavailable")
            event_ids = {item["event_id"] for item in self.history}
            # Persist the empty history before changing in-memory state. Events
            # arriving during this write are kept and persisted after the lock.
            await self.store.async_save({"config": self.config, "history": []})
            if event_ids:
                self.history = deque(
                    (item for item in self.history if item["event_id"] not in event_ids),
                    maxlen=HISTORY_LIMIT,
                )
            for event_id in event_ids:
                handle = self.pending_handles.pop(event_id, None)
                if handle is not None:
                    handle.cancel()
            self.publish()
            return {"cleared": len(event_ids)}

    def _schedule_history_save(self):
        if not self.closed and self.loaded:
            self.hass.async_create_task(
                self.persist_history(), "rauchmelder_backend notification history", eager_start=False
            )

    @callback
    def listen(self):
        for unsubscribe in self.listeners:
            unsubscribe()
        self.listeners.clear()
        if self.closed or not self.loaded or not self.activated or self.load_error:
            return
        # Result callbacks are independent of the notification master switch:
        # an already-started automation may finish after the switch is disabled.
        self.listeners.append(self.hass.bus.async_listen(RESULT_EVENT_NAME, self.receive_result))
        if not self.config["enabled"]:
            return
        entities = {source_entity(rule) for rule in self.config["rules"] if rule["enabled"]}
        if entities:
            self.listeners.append(async_track_state_change_event(self.hass, entities, self.receive))

    @callback
    def receive(self, event):
        if self.closed or not self.loaded or not self.activated or self.load_error or not self.config["enabled"]:
            return
        old, new = event.data.get("old_state"), event.data.get("new_state")
        # Ignore a restored snapshot as the new state, but accept a live
        # report that changes a previously restored state into an alarm.
        if not old or not new or old.state == new.state or new.attributes.get("restored"):
            return
        emitted = set()
        for rule in self.config["rules"]:
            if not rule["enabled"] or source_entity(rule) != new.entity_id:
                continue
            kind = rule["event"]
            _, expected = KINDS[kind]
            if new.state != expected or not valid_source(self.hass, rule):
                continue
            source = rule["source"]
            reservation = None
            if kind == "smoke":
                if old.state != "off" and old.state not in UNKNOWN_SMOKE_PREDECESSORS:
                    continue
            elif kind == "panel":
                if old.state not in PANEL_IDLE:
                    continue
            else:
                # Suppress only reservations that can represent a siren command.
                # A read-only "query" reservation must not hide a real alarm
                # returned by the queried device.
                reservation = self.reservations.records.get(source["device"])
                if reservation and reservation[2] in SIREN_ECHO_RESERVATION_KINDS:
                    event_id = uuid4().hex
                    friendly = display_source_name(self.hass, source, new)
                    device_name = source.get("device")
                    self.history.appendleft({
                        "event_id": event_id,
                        "event_type": kind,
                        "source_entity": new.entity_id,
                        "source_name": friendly,
                        "source_device": device_name,
                        "source_state": new.state,
                        "occurred_at": new.last_changed.isoformat(),
                        "status": "suppressed",
                        "target": None,
                        "reported_at": None,
                        "suppression_reason": reservation[2],
                        "manual": False,
                    })
                    self._schedule_history_save()
                    self.publish()
                    continue
                previous_rank = RANK.get(old.state)
                if previous_rank is None:
                    if old.state not in UNKNOWN_SIREN_PREDECESSORS:
                        continue
                elif previous_rank >= RANK[expected]:
                    continue
            key = (kind, new.entity_id)
            if key in emitted:
                continue
            emitted.add(key)
            event_id = uuid4().hex
            friendly = display_source_name(self.hass, source, new)
            device_name = source.get("device") if isinstance(source, dict) else None
            smoke_state = None
            if kind in {"pre_alarm", "fire"}:
                smoke_entity = source.get("smoke") if isinstance(source, dict) else None
                smoke = self.hass.states.get(smoke_entity) if isinstance(smoke_entity, str) else None
                smoke_state = smoke.state if smoke is not None else "unavailable"
            occurred_at = new.last_changed.isoformat()
            record = {
                "event_id": event_id,
                "event_type": kind,
                "source_entity": new.entity_id,
                "source_name": friendly,
                "source_device": device_name,
                "source_state": new.state,
                "occurred_at": occurred_at,
                "status": "pending",
                "target": None,
                "reported_at": None,
                "manual": bool(reservation and reservation[2] == "manual"),
            }
            self.history.appendleft(record)
            handle = self.hass.loop.call_later(RESULT_TIMEOUT, self.expire_result, event_id)
            self.pending_handles[event_id] = handle
            notification_event = {
                "event_id": event_id,
                "event_type": kind,
                "source_entity": new.entity_id,
                "source_name": friendly,
                "source_device": device_name,
                "source_state": new.state,
                "occurred_at": occurred_at,
                "ios_interruption_level": rule["ios_interruption_level"],
                "manual": bool(reservation and reservation[2] == "manual"),
            }
            if smoke_state is not None:
                notification_event["smoke_state"] = smoke_state
            self.hass.bus.async_fire(EVENT_NAME, notification_event)
            self._schedule_history_save()
            self.publish()

    @callback
    def receive_result(self, event):
        if self.closed:
            return
        data = event.data
        event_id = data.get("event_id")
        if not isinstance(event_id, str):
            return
        record = next((item for item in self.history if item["event_id"] == event_id), None)
        if record is None or record["status"] == "sent" or data.get("outcome") != "sent":
            return
        target = data.get("target")
        if not isinstance(target, str) or not target or len(target) > 255:
            target = "Notify-Dienst"
        record["status"] = "sent"
        record["target"] = target
        record["reported_at"] = dt_util.utcnow().isoformat()
        handle = self.pending_handles.pop(event_id, None)
        if handle:
            handle.cancel()
        self._schedule_history_save()
        self.publish()

    @callback
    def expire_result(self, event_id):
        self.pending_handles.pop(event_id, None)
        record = next((item for item in self.history if item["event_id"] == event_id), None)
        if record is None or record["status"] != "pending":
            return
        record["status"] = "unconfirmed"
        self._schedule_history_save()
        self.publish()

    def snapshot(self):
        invalid = any(rule["enabled"] and not valid_source(self.hass, rule) for rule in self.config["rules"])
        if self.closed:
            status = "unavailable"
        elif not self.loaded or not self.activated:
            status = "starting"
        elif self.load_error or (self.config["enabled"] and invalid):
            status = "configuration_error"
        else:
            status = "active" if self.config["enabled"] else "disabled"
        return {
            "revision": self.revision,
            "config": self.config,
            "status": status,
            "initialized": self.loaded and self.activated and not self.load_error,
            "active_rules": sum(1 for rule in self.config["rules"] if rule["enabled"]),
            "history": list(self.history),
        }

    @callback
    def publish(self):
        snapshot = self.snapshot()
        for subscriber in list(self.subscribers):
            subscriber(snapshot)

    async def stop(self):
        self.closed = True
        self.listen()
        self.publish()
        self.subscribers.clear()
        for handle in self.pending_handles.values():
            handle.cancel()
        self.pending_handles.clear()
        task = self.load_task
        if task is not None and task is not asyncio.current_task() and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
