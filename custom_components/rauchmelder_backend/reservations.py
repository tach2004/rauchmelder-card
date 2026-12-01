"""Track HA service intent and confirmed alarm-session completion."""
import json
from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.target import TargetSelection, async_extract_referenced_entity_ids
from homeassistant.util import dt as dt_util

from .alarm_rules import registry_device
from .const import JOURNAL_LIMIT

QUIET = {"clear", "silenced"}
GUARD = 8
PAYLOAD = '{"alarm":""}'


def get_topic(hass, device):
    """Use existing MQTT discovery metadata, without sending a device request."""
    if "mqtt" not in hass.config.components:
        return None
    from homeassistant.components.mqtt.debug_info import info_for_device
    try:
        info = info_for_device(hass, device["device"])
        payloads = {row["entity_id"]: row["discovery_data"]["payload"] for row in info["entities"]}
        alarm = payloads[device["alarm"]]
        siren = payloads[device["siren"]]
        alarm = json.loads(alarm) if isinstance(alarm, str) else alarm
        siren = json.loads(siren) if isinstance(siren, str) else siren
        def discovery_topic(payload, field, abbreviated):
            topic = payload.get(field, payload.get(abbreviated, ""))
            base = payload.get("~")
            return topic.replace("~", base) if isinstance(base, str) else topic

        command = discovery_topic(alarm, "command_topic", "cmd_t")
        for suffix in ("/set/alarm", "/set"):
            if command.endswith(suffix):
                base = command[:-len(suffix)]
                state = discovery_topic(siren, "state_topic", "stat_t")
                return base + "/get" if state in {base, base + "/siren_state"} else None
    except (AttributeError, KeyError, TypeError, ValueError):
        return None
    return None


class Reservations:
    """A record remains until an observed session closes or reset confirms quiet."""

    def __init__(self, engine):
        self.engine = engine
        self.records = {}
        self.devices = {}
        self.by_entity = {}
        self.timer = None
        self.reset = None
        self.uncertain = False

    def rebuild(self):
        retained = {owner: device for owner, device in self.devices.items() if owner in self.records}
        configured = {device["device"]: device for rule in self.engine.config["rules"]
                      for device in [rule["source"], *rule["targets"]] if isinstance(device, dict)}
        self.devices = {**retained, **configured}
        self.by_entity = {device[field]: owner for owner, device in self.devices.items() for field in ("smoke", "siren")}
        return self.by_entity

    def mark(self, owner, kind, *, rank=0, persist=True):
        """Track an echo, with an outgoing priority only for automatic delivery."""
        if owner not in self.records and len(self.records) >= JOURNAL_LIMIT:
            self.uncertain = True
            self.engine.reservations_changed()
            return
        previous = self.records.get(owner)
        if kind == "query" and previous:
            return
        self.records[owner] = [max(rank, previous[0] if previous else 0), dt_util.utcnow().timestamp(),
                               kind, bool(previous and previous[3]), bool(previous and previous[4])]
        if persist:
            self.engine.reservations_changed()
        return self.records[owner]

    def discard(self, owner, intent, previous):
        if self.records.get(owner) is intent:
            if previous is None:
                del self.records[owner]
            else:
                self.records[owner] = previous
            self.engine.reservations_changed()

    def failed(self, owner, intent):
        current = self.records.get(owner)
        if current and current[1:3] == intent[1:3]:
            self.mark(owner, "failed")

    @callback
    def observe(self, event):
        owner = self.by_entity.get(event.data["entity_id"])
        if owner in self.records:
            device = self.devices[owner]
            state = event.data.get("new_state")
            record = self.records[owner]
            if (state and state.entity_id == device["siren"] and
                state.state in {"fire", "pre_alarm", "burglar", "self_test"} and
                state.last_reported.timestamp() > record[1] and not record[3]):
                self.records[owner] = [*record[:3], True, record[4]]
                self.engine.reservations_changed()
            self.reconcile()

    @callback
    def reconcile(self):
        if self.timer:
            self.timer.cancel()
            self.timer = None
        if not self.engine.ready(smoke=True):
            return
        now = dt_util.utcnow().timestamp()
        wake = None
        changed = False
        for owner, record in list(self.records.items()):
            _, stamp, kind, seen, reset = record
            device = self.devices.get(owner)
            if reset and self.reset and dr.async_get(self.engine.hass).async_get(owner) is None:
                self.records.pop(owner)
                self.reset["cleared"] += 1
                changed = True
                continue
            if device is None:
                continue
            if not registry_device(self.engine.hass, device, ("smoke", "siren")):
                continue
            smoke = self.engine.hass.states.get(device["smoke"])
            siren = self.engine.hass.states.get(device["siren"])
            if not siren or not smoke or siren.attributes.get("restored") or smoke.attributes.get("restored"):
                continue
            reported = siren.last_reported.timestamp()
            if siren.state in {"fire", "pre_alarm", "burglar", "self_test"} and reported > stamp and not seen:
                self.records[owner] = [*record[:3], True, reset]
                changed = True
            if (owner in self.engine.workers or smoke.state != "off" or siren.state not in QUIET or
                    reported <= stamp or now - smoke.last_reported.timestamp() > 90000 or
                    not (seen or reset or kind in {"manual", "query", "stopping", "failed"})):
                continue
            deadline = max(stamp, siren.last_changed.timestamp()) + GUARD
            # Consecutive identical quiet reports do not postpone an otherwise confirmed close.
            if not seen:
                deadline = stamp + GUARD
            if now < deadline:
                wake = deadline if wake is None else min(wake, deadline)
                continue
            del self.records[owner]
            if reset and self.reset:
                self.reset["cleared"] += 1
            changed = True
        if wake is not None:
            self.timer = self.engine.hass.loop.call_later(max(0, wake-now), self.reconcile)
        if changed:
            self.engine.reservations_changed()

    @callback
    def service(self, event):
        data = event.data["service_data"]
        domain, service = event.data["domain"], event.data["service"]
        if event.context.id in self.engine.own_calls:
            return
        topic = data.get("topic")
        if ((domain, service) == ("mqtt", "publish") and isinstance(topic, str) and topic.endswith("/get")
                and data.get("payload") == PAYLOAD and not data.get("retain", False)):
            # Core fires the service event before the native service checks permissions.
            if event.context.user_id:
                self.engine.hass.async_create_task(
                    self.authorized_query(event.context.user_id, topic), eager_start=True
                )
            else:
                self.mark_query(topic)
            return
        is_select = (domain, service) == ("select", "select_option")
        is_test = domain == "switch" and service in {"turn_on", "toggle"}
        if not (is_select or is_test):
            return
        option = data.get("option")
        if is_select and (not isinstance(option, str) or option not in {"fire", "pre_alarm", "burglar", "stop"}):
            return
        target = TargetSelection(data)
        referenced = async_extract_referenced_entity_ids(self.engine.hass, target, primary_entities_only=True)
        entities = referenced.referenced | referenced.indirectly_referenced
        all_targets = "all" in target.entity_ids
        if is_select:
            candidates = {device["alarm"]: owner for owner, device in self.devices.items()}
        else:
            registry = er.async_get(self.engine.hass)
            entries = registry.entities.values() if all_targets else (registry.async_get(entity) for entity in entities)
            candidates = {entry.entity_id: entry.device_id for entry in entries if entry and
                          entry.domain == "switch" and entry.device_id in self.devices and entry.platform == "mqtt" and
                          (entry.entity_id.endswith("_self_test") or entry.unique_id.removesuffix("_zigbee2mqtt").endswith("_self_test"))}
        candidates = {entity: owner for entity, owner in candidates.items() if all_targets or entity in entities}
        if not candidates:
            return
        stopping = is_select and option == "stop"
        if event.context.user_id:
            self.engine.hass.async_create_task(
                self.authorized_manual(event.context.user_id, entities, all_targets, candidates, stopping),
                eager_start=True,
            )
        else:
            self.mark_manual(set(candidates.values()), stopping)

    async def authorized_manual(self, user_id, entities, all_targets, candidates, stopping):
        user = await self.engine.hass.auth.async_get_user(user_id)
        if not user or self.engine.closed:
            return
        if not user.is_admin:
            can_control = user.permissions.check_entity
            if not all_targets and any(not can_control(entity, POLICY_CONTROL) for entity in entities):
                return
            candidates = {entity: owner for entity, owner in candidates.items() if can_control(entity, POLICY_CONTROL)}
        self.mark_manual(set(candidates.values()), stopping)

    def mark_manual(self, owners, stopping):
        if stopping:
            # A stop request only allows a subsequent quiet report to close that episode.
            for owner in owners & self.records.keys():
                self.mark(owner, "stopping")
            return
        for owner in owners:
            self.mark(owner, "manual")

    async def authorized_query(self, user_id, topic):
        user = await self.engine.hass.auth.async_get_user(user_id)
        if user and user.is_admin and not self.engine.closed:
            self.mark_query(topic)

    def mark_query(self, topic):
        discovered = {owner: get_topic(self.engine.hass, device) for owner, device in self.devices.items()}
        matches = [owner for owner, mapped in discovered.items() if mapped == topic]
        unresolved = [owner for owner, mapped in discovered.items() if mapped is None]
        for owner in matches or unresolved:
            self.mark(owner, "query")

    def snapshot(self):
        return {"unmapped_intent": self.uncertain,
                "pending": [{"device": owner, "entity": self.devices.get(owner, {}).get("alarm"),
                             "kind": record[2], "reset": record[4]} for owner, record in self.records.items()],
                "reset": None if self.reset is None else {
                    "cleared": self.reset["cleared"], "pending": sum(record[4] for record in self.records.values())
                }}
