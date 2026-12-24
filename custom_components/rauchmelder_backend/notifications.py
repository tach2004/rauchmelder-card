"""Independent Home Assistant alarm notifications, separate from forwarding rules."""
import asyncio
import logging
from uuid import uuid4

import voluptuous as vol
from homeassistant.core import callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.helpers import entity_registry as er

from .alarm_rules import DEVICE, identifier, registry_device
from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

EVENT_NAME = DOMAIN + "_notification"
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
    "automatic", "failed", "legacy", "reset", "stopping", "manual",
}
RULE = vol.Schema({
    vol.Required("id"): identifier,
    vol.Required("event"): vol.In(KINDS),
    vol.Required("enabled"): bool,
    vol.Required("source"): vol.Any(DEVICE, vol.All(str, vol.Match(r"^alarm_control_panel\.[a-z0-9_]{1,200}$"))),
})
SETTINGS = vol.Schema({
    vol.Required("enabled"): bool,
    vol.Required("rules"): vol.All([RULE], vol.Length(max=256)),
})


def source_entity(rule):
    field = KINDS[rule["event"]][0]
    return rule["source"] if field is None else rule["source"][field]


def valid_source(hass, rule):
    if rule["event"] == "panel":
        entry = er.async_get(hass).async_get(rule["source"])
        return entry is not None and not entry.disabled_by
    fields = ("smoke",) if rule["event"] == "smoke" else ("siren", "smoke")
    return registry_device(hass, rule["source"], fields)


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
    """Owns its config, persistence and listeners; never changes forwarding config."""

    def __init__(self, hass, reservations):
        self.hass = hass
        self.reservations = reservations
        self.store = NotificationStore(hass, 1, DOMAIN + "_notifications", private=True, atomic_writes=True)
        self.config = {"enabled": False, "rules": []}
        self.revision = uuid4().hex
        self.listeners = []
        self.subscribers = set()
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
                self.config = validate(self.hass, raw, registry=False)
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

    async def save(self, raw, revision):
        async with self.lock:
            if self.closed or not self.loaded:
                raise RuntimeError("notifications unavailable")
            if revision != self.revision:
                raise ValueError("revision conflict")
            config = validate(self.hass, raw)
            await self.store.async_save(config)
            self.config = config
            self.load_error = False
            self.revision = uuid4().hex
            self.listen()
            self.publish()
            return self.snapshot()

    @callback
    def listen(self):
        for unsubscribe in self.listeners:
            unsubscribe()
        self.listeners.clear()
        if (self.closed or not self.loaded or not self.activated or self.load_error or
                not self.config["enabled"]):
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
            friendly = new.attributes.get("friendly_name") or new.entity_id
            device_name = source.get("device") if isinstance(source, dict) else None
            self.hass.bus.async_fire(EVENT_NAME, {
                "event_id": uuid4().hex,
                "event_type": kind,
                "source_entity": new.entity_id,
                "source_name": friendly,
                "source_device": device_name,
                "source_state": new.state,
                "occurred_at": new.last_changed.isoformat(),
            })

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
        return {"revision": self.revision, "config": self.config, "status": status,
                "initialized": self.loaded and self.activated and not self.load_error}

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
        task = self.load_task
        if task is not None and task is not asyncio.current_task() and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
