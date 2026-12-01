"""Validate the narrow rule protocol and resolve current registry ownership."""
import re
import voluptuous as vol
from homeassistant.helpers import device_registry as dr, entity_registry as er
from .const import EVENTS, RULE_LIMIT, SIREN_EVENTS


def identifier(value):
    """Validate an opaque identifier without depending on its display name."""
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", value):
        raise vol.Invalid("invalid identifier")
    return value


def entity(domain):
    return vol.All(str, vol.Match(rf"^{domain}\.[a-z0-9_]{{1,200}}\Z"))


DEVICE = vol.Schema({
    vol.Required("device"): identifier,
    vol.Required("smoke"): entity("binary_sensor"),
    vol.Required("siren"): entity("sensor"),
    vol.Required("alarm"): entity("select"),
})
RULE = vol.Schema({
    vol.Required("id"): identifier,
    vol.Required("event"): vol.In(EVENTS),
    vol.Required("enabled"): bool,
    vol.Required("allow_siren"): bool,
    vol.Required("source"): vol.Any(DEVICE, entity("alarm_control_panel")),
    vol.Required("targets"): vol.All([DEVICE], vol.Length(max=RULE_LIMIT)),
})
SETTINGS = vol.Schema({
    vol.Required("enabled"): bool,
    vol.Required("rules"): vol.All([RULE], vol.Length(max=RULE_LIMIT)),
})


def registry_device(hass, device, fields=("smoke", "siren", "alarm")):
    """Check that the configured entities still belong to one physical MQTT device."""
    owner = device["device"]
    registry = er.async_get(hass)
    if dr.async_get(hass).async_get(owner) is None:
        return False

    for field in fields:
        entry = registry.async_get(device[field])
        if entry is None or entry.device_id != owner or entry.platform != "mqtt" or entry.disabled_by:
            return False
        if field == "smoke":
            state = hass.states.get(entry.entity_id)
            if (state and state.attributes.get("device_class") or entry.device_class or entry.original_device_class) != "smoke":
                return False
        else:
            prop = "siren_state" if field == "siren" else "alarm"
            values = (entry.entity_id.partition(".")[2], entry.unique_id, entry.translation_key, entry.original_name)
            if not any(
                re.search(rf"(?:^|_){prop}(?:_zigbee2mqtt)?$", str(value).strip().lower().replace(" ", "_"))
                for value in values if value
            ):
                return False
    return True


def source_entity(rule):
    field = EVENTS[rule["event"]][0]
    return rule["source"][field] if field else rule["source"]


def source_valid(hass, rule):
    if rule["event"] == "panel":
        entry = er.async_get(hass).async_get(rule["source"])
        return entry is not None and not entry.disabled_by
    fields = ("smoke",) if rule["event"] == "smoke" else ("siren", "smoke")
    return registry_device(hass, rule["source"], fields)


def validate_settings(hass, raw, *, registry=True):
    """Validate shape, uniqueness, explicit opt-in and references."""
    config = SETTINGS(raw)
    ids = set()
    for rule in config["rules"]:
        if rule["id"] in ids:
            raise vol.Invalid("duplicate rule")
        ids.add(rule["id"])
        panel = rule["event"] == "panel"
        if panel != isinstance(rule["source"], str):
            raise vol.Invalid("invalid source domain")
        if rule["enabled"] and (not rule["targets"] or
                                rule["event"] in SIREN_EVENTS and not rule["allow_siren"]):
            raise vol.Invalid("explicit opt-in and targets required")
        seen = set() if panel else {rule["source"]["device"]}
        for target in rule["targets"]:
            if target["device"] in seen:
                raise vol.Invalid("duplicate target or self-target")
            seen.add(target["device"])
        if registry and config["enabled"] and rule["enabled"]:
            if not source_valid(hass, rule) or not all(registry_device(hass, target) for target in rule["targets"]):
                raise vol.Invalid("invalid registry assignment")
    return config
