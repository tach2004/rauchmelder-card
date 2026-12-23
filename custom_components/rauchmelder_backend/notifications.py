"""Independent Home Assistant alarm notifications, separate from forwarding rules."""
import asyncio
from uuid import uuid4

import voluptuous as vol
from homeassistant.core import callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.helpers import entity_registry as er

from .alarm_rules import DEVICE, identifier, registry_device
from .const import DOMAIN

EVENT_NAME = DOMAIN + "_notification"
KINDS = {
    "smoke": ("smoke", "on"),
    "pre_alarm": ("siren", "pre_alarm"),
    "fire": ("siren", "fire"),
    "burglar": ("siren", "burglar"),
    "panel": (None, "triggered"),
}
RANK = {"clear": 0, "silenced": 0, "burglar": 1, "pre_alarm": 2, "fire": 3}
PANEL_IDLE = {"disarmed", "armed_home", "armed_away", "armed_night", "armed_vacation",
              "armed_custom_bypass", "arming", "pending"}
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
    def __init__(self, hass, forwarding):
        self.hass = hass
        self.forwarding = forwarding
        self.store = NotificationStore(hass, 1, DOMAIN + "_notifications", private=True, atomic_writes=True)
        self.config = {"enabled": False, "rules": []}
        self.revision = uuid4().hex
        self.listeners = []
        self.subscribers = set()
        self.closed = False
        self.lock = asyncio.Lock()

    async def load(self):
        raw = await self.store.async_load()
        if raw is not None:
            self.config = validate(self.hass, raw, registry=False)
        self.listen()

    async def save(self, raw, revision):
        async with self.lock:
            if self.closed:
                raise RuntimeError("notifications unavailable")
            if revision != self.revision:
                raise ValueError("revision conflict")
            config = validate(self.hass, raw)
            await self.store.async_save(config)
            self.config = config
            self.revision = uuid4().hex
            self.listen()
            self.publish()
            return self.snapshot()

    @callback
    def listen(self):
        for unsubscribe in self.listeners:
            unsubscribe()
        self.listeners.clear()
        if self.closed or not self.config["enabled"]:
            return
        entities = {source_entity(rule) for rule in self.config["rules"] if rule["enabled"]}
        if entities:
            self.listeners.append(async_track_state_change_event(self.hass, entities, self.receive))

    @callback
    def receive(self, event):
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if not old or not new or old.state == new.state or any(
            state.attributes.get("restored") for state in (old, new)
        ):
            return
        emitted = set()
        for rule in self.config["rules"]:
            if not rule["enabled"] or source_entity(rule) != new.entity_id:
                continue
            kind = rule["event"]
            field, expected = KINDS[kind]
            if new.state != expected or not valid_source(self.hass, rule):
                continue
            source = rule["source"]
            if kind == "smoke":
                if old.state != "off":
                    continue
            elif kind == "panel":
                if old.state not in PANEL_IDLE:
                    continue
            else:
                # A siren state on a destination melder is an echo while its
                # forwarding reservation is active. The forwarding rules themselves
                # are never consulted or modified here.
                if (self.forwarding.source_is_echo_blocked(source["device"]) or
                    source["device"] in self.forwarding.reservations.records or
                    self.forwarding.reservations.uncertain):
                    continue
                if old.state not in RANK or RANK[old.state] >= RANK[expected]:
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
        status = "disabled" if not self.config["enabled"] else "configuration_error" if invalid else "active"
        return {"revision": self.revision, "config": self.config, "status": status}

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
