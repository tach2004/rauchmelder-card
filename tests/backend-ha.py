"""Isolated Home Assistant 2026.11.3 regression tests. No network or physical devices."""
import asyncio
import ast
from copy import deepcopy
from os import getenv
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile
from tempfile import TemporaryDirectory
from time import perf_counter, process_time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from homeassistant import auth, bootstrap, config_entries, loader
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_READ_ONLY, GROUP_ID_USER
from homeassistant.components.mqtt import debug_info, services as mqtt_services
from homeassistant.components.mqtt.const import ATTR_DISCOVERY_PAYLOAD
import voluptuous as vol
from homeassistant.const import __version__
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.service import entity_service_call
from homeassistant.helpers.storage import Store
from homeassistant.util.file import WriteError

from custom_components.rauchmelder_backend import DOMAIN, coordinator, reservations, websocket_api as api
from custom_components.rauchmelder_backend.notifications import NotificationStore, RESULT_EVENT_NAME


class Connection:
    """Capture HA WebSocket messages without sending them over a socket."""

    def __init__(self, admin):
        self.user = SimpleNamespace(is_admin=admin)
        self.subscriptions = {}
        self.messages = []

    def send_result(self, *args):
        self.messages.append(args)

    def send_message(self, message):
        self.messages.append(message)

    def send_error(self, *args):
        self.messages.append(args)


class ForwardingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.assertEqual(__version__, "2026.11.3")
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        archive = root / "backend.zip"
        run_path("scripts/package-backend.py")["package"](archive)
        with ZipFile(archive) as packed:
            self.assertIn(f"{DOMAIN}/manifest.json", packed.namelist())
            self.assertEqual(len(packed.namelist()), 14)
            packed.extractall(root / "custom_components")
        self.hass = hass = HomeAssistant(str(root))
        hass.config_entries = config_entries.ConfigEntries(hass, {})
        loader.async_setup(hass)
        self.assertTrue(await bootstrap.async_load_base_functionality(hass))
        hass.auth = await auth.auth_manager_from_config(hass, [], [])
        # Isolate WS handling from the HTTP listener. The real registry and
        # integration setup still handle flows, commands and storage.
        hass.http = SimpleNamespace(register_view=lambda view: None)
        hass.config.components.add("http")
        await loader.async_get_integration(hass, DOMAIN)
        await hass.async_start()
        self.guard = patch.object(coordinator, "RECONNECT_GUARD", 0)
        self.connected = patch.object(coordinator, "mqtt_connected", return_value=True)
        self.guard.start()
        episode_guard = patch.object(reservations, "GUARD", 0)
        episode_guard.start()
        self.addCleanup(episode_guard.stop)
        self.connected.start()
        self.addCleanup(self.guard.stop)
        self.addCleanup(self.connected.stop)
        flow = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
        self.assertEqual(flow["type"], "form")
        done = await hass.config_entries.flow.async_configure(flow["flow_id"], {})
        self.entry = done["result"]
        self.assertEqual(self.entry.state, config_entries.ConfigEntryState.LOADED)
        self.engine = self.entry.runtime_data
        self.notifications = self.hass.data[DOMAIN + "_notifications"]
        if self.notifications.load_task is not None:
            await self.notifications.load_task
        self.devices = [self.device(i) for i in range(4)]
        self.calls = []
        self.failure = None
        self.echo = False
        self.echo_automatic = False
        self.slow = None
        self.blocked = asyncio.Event()
        self.continue_slow = asyncio.Event()

        async def service(call):
            target = call.data["entity_id"]
            self.calls.append((target, call.data["option"]))
            if target == self.slow:
                self.blocked.set()
                await self.continue_slow.wait()
            if target == self.failure:
                raise RuntimeError("synthetic delivery error")
            if (self.echo_automatic or self.echo and call.context.user_id) and call.data["option"] != "stop":
                number = next(i for i, device in enumerate(self.devices) if device["alarm"] == target)
                self.report(number, "siren", call.data["option"])

        hass.services.async_register("select", "select_option", service)
        self.panel = er.async_get(hass).async_get_or_create(
            "alarm_control_panel", "manual", "demo_panel", suggested_object_id="demo_panel"
        ).entity_id
        hass.states.async_set(self.panel, "disarmed")
        await hass.async_block_till_done()

    async def asyncTearDown(self):
        if self.hass.config_entries.async_get_entry(self.entry.entry_id):
            await self.hass.config_entries.async_remove(self.entry.entry_id)
        await self.hass.async_stop(force=True)

    def device(self, number):
        name = f"demo_device_{number}"
        owner = dr.async_get(self.hass).async_get_or_create(
            config_entry_id=self.entry.entry_id, identifiers={("mqtt", name)}, name="Demomelder"
        ).id
        output = {"device": owner}
        for field, role, domain, value, attrs in (
            ("smoke", "smoke", "binary_sensor", "off", {"device_class": "smoke"}),
            ("siren", "siren_state", "sensor", "clear", {}),
            ("alarm", "alarm", "select", "unknown", {"options": ["fire", "pre_alarm", "burglar", "stop"]}),
        ):
            key = name + "_" + role
            entity = er.async_get(self.hass).async_get_or_create(
                domain, "mqtt", key, suggested_object_id=key, device_id=owner
            ).entity_id
            output[field] = entity
            self.hass.states.async_set(entity, value, attrs)
        return output

    def rule(self, kind, source, *targets, enabled=True):
        return {"id": f"rule_{kind}_{source}", "event": kind, "enabled": enabled, "allow_siren": True,
                "source": self.panel if kind == "panel" else self.devices[source],
                "targets": [self.devices[i] for i in targets]}

    async def save(self, *rules, enabled=True):
        return await self.engine.save({"enabled": enabled, "rules": list(rules)}, self.engine.revision)

    async def settle(self):
        await self.hass.async_block_till_done()
        if self.engine.flush_handle is not None:
            self.engine.flush_handle.cancel()
            self.engine.flush()
        await self.hass.async_block_till_done(wait_background_tasks=True)

    def report(self, device, field, value, **attributes):
        entity = self.devices[device][field]
        old = self.hass.states.get(entity)
        self.hass.states.async_set(entity, value, {**(dict(old.attributes) if old else {}), **attributes})

    async def test_config_flow_permissions_revision_and_persistence(self):
        self.assertEqual(self.engine.snapshot()["status"], "disabled")
        flow = await self.hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
        self.assertEqual(flow["reason"], "already_configured")
        revision = self.engine.revision
        await self.save(self.rule("smoke", 0, 1))
        with self.assertRaises(ValueError):
            await self.engine.save({"enabled": False, "rules": []}, revision)
        for command in (api.subscribe, api.save):
            with self.assertRaises(Unauthorized):
                command(self.hass, Connection(False), {"id": 1, "api": 1})
        admin = Connection(True)
        api.subscribe(self.hass, admin, {"id": 2, "api": 9})
        self.assertEqual(admin.messages[-1][1], "incompatible_version")
        for idx in (3, 4):
            api.subscribe(self.hass, admin, {"id": idx, "api": 1})
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[1]["alarm"], "fire")])
        self.assertTrue(any(isinstance(message, dict) and message.get("type") == "event" for message in admin.messages))
        messages = len(admin.messages)
        admin.user.is_admin = False
        self.engine.publish()
        await self.hass.async_block_till_done()
        self.assertEqual(len(admin.messages), messages)
        self.assertFalse(self.engine.subscribers)
        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        self.engine = self.entry.runtime_data
        self.assertTrue(self.engine.config["enabled"])
        self.assertIn(self.devices[1]["device"], self.engine.reservations.records)
        await self.settle()
        self.assertEqual(len(self.calls), 1)

    async def test_echo_barrier_independent_smoke_and_all_native_tones(self):
        await self.save(self.rule("smoke", 0, 1), self.rule("fire", 1, 0, 2),
                        self.rule("smoke", 1, 2), self.rule("pre_alarm", 3, 2),
                        self.rule("burglar", 3, 1), self.rule("panel", 0, 0))
        self.report(3, "siren", "pre_alarm")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[2]["alarm"], "pre_alarm"))
        self.report(3, "siren", "clear")
        self.report(3, "siren", "burglar")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[1]["alarm"], "burglar"))
        self.report(0, "smoke", "on")
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[1]["alarm"], "fire"))
        self.report(1, "siren", "fire")
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual(len(self.calls), 3)
        self.report(1, "smoke", "on")
        await self.settle()
        self.assertEqual(len(self.calls), 3)  # Ein automatisch adressierter Melder bleibt gegen Rückkopplung gesperrt.
        self.hass.states.async_set(self.panel, "armed_away")
        await self.settle()
        self.assertEqual(len(self.calls), 3)  # Scharfschalten ist noch kein Alarmereignis.
        self.hass.states.async_set(self.panel, "triggered")
        await self.settle()
        self.assertEqual(len(self.calls), 3)  # Rauch am Ziel blockiert auch den Panel-Befehl.
        self.report(0, "smoke", "off")
        self.report(0, "siren", "clear")
        self.hass.states.async_set(self.panel, "armed_night")
        self.hass.states.async_set(self.panel, "triggered")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[0]["alarm"], "burglar"), self.engine.snapshot()["events"])

    async def test_siren_progression_with_smoke_on_and_reserved_target_never_rebroadcasts(self):
        await self.save(self.rule("pre_alarm", 0, 1, 2), self.rule("fire", 0, 1, 2),
                        self.rule("smoke", 1, 2))
        self.report(0, "smoke", "on")
        self.report(0, "siren", "pre_alarm")
        await self.settle()
        self.assertCountEqual(self.calls, [
            (self.devices[1]["alarm"], "pre_alarm"), (self.devices[2]["alarm"], "pre_alarm")
        ])
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertCountEqual(self.calls, [
            (self.devices[1]["alarm"], "pre_alarm"), (self.devices[2]["alarm"], "pre_alarm"),
            (self.devices[1]["alarm"], "fire"), (self.devices[2]["alarm"], "fire")
        ])
        self.report(1, "siren", "fire")
        self.report(1, "smoke", "on")
        await self.settle()
        self.assertEqual(len(self.calls), 4)  # Eigene Sireneneskalation und Rauchmeldung werden nicht zurückgeleitet.

    async def test_configured_smoke_rule_takes_precedence_over_siren_pre_alarm(self):
        await self.save(self.rule("smoke", 0, 1, 2), self.rule("pre_alarm", 0, 1, 2),
                        self.rule("fire", 0, 1, 2))
        self.report(0, "smoke", "on")
        self.report(0, "siren", "pre_alarm")
        await self.settle()
        self.assertCountEqual(self.calls, [
            (self.devices[1]["alarm"], "fire"), (self.devices[2]["alarm"], "fire")
        ])

    async def test_simultaneous_and_sequential_smoke_without_dashboard(self):
        self.devices.extend(self.device(index) for index in (4, 5, 6))
        await self.save(self.rule("smoke", 0, 2, 3), self.rule("smoke", 1, 3, 4),
                        self.rule("smoke", 5, 6), self.rule("fire", 2, 5))
        self.assertFalse(self.engine.subscribers)
        listeners = len(self.engine.listeners)
        ready = asyncio.Event()
        limit = 3

        async def service(call):
            self.calls.append((call.domain, call.service, call.data["entity_id"], call.data["option"]))
            if len(self.calls) == limit:
                ready.set()

        self.hass.services.async_register("select", "select_option", service)
        def commands(indices):
            return [("select", "select_option", self.devices[index]["alarm"], "fire") for index in indices]
        with patch.object(self.engine.store, "async_save", wraps=self.engine.store.async_save) as writes:
            start, cpu = perf_counter(), process_time()
            self.report(0, "smoke", "on")
            self.report(1, "smoke", "on")
            await asyncio.wait_for(ready.wait(), 2)
            simultaneous_ms = (perf_counter() - start) * 1000
            simultaneous_cpu_ms = (process_time() - cpu) * 1000
            await self.settle()
            self.assertCountEqual(self.calls, commands((2, 3, 4)))
            self.report(0, "smoke", "on")
            self.report(2, "siren", "fire")
            await self.settle()
            self.assertEqual(len(self.calls), 3)
            ready.clear()
            limit = 4
            start, cpu = perf_counter(), process_time()
            self.report(5, "smoke", "on")
            await asyncio.wait_for(ready.wait(), 2)
            sequential_ms = (perf_counter() - start) * 1000
            sequential_cpu_ms = (process_time() - cpu) * 1000
            await self.settle()
            self.assertEqual(self.calls[3:], commands((6,)))
            if getenv("RM_BENCHMARK"):
                from resource import getrusage, RUSAGE_SELF
                print({"trace": [sorted(self.calls[:3]), self.calls[3:]], "listeners": listeners,
                       "subscribers": len(self.engine.subscribers),
                       "writes": writes.await_count, "pending_tasks": len(self.engine.workers),
                       "simultaneous_ms": simultaneous_ms, "sequential_ms": sequential_ms,
                       "simultaneous_cpu_ms": simultaneous_cpu_ms, "sequential_cpu_ms": sequential_cpu_ms,
                       "peak_rss_kib": getrusage(RUSAGE_SELF).ru_maxrss})

    async def test_partial_failures_unavailable_and_manual_clear(self):
        await self.save(self.rule("smoke", 0, 1, 2, 3))
        self.report(1, "alarm", "unavailable")
        self.failure = self.devices[2]["alarm"]
        self.report(0, "smoke", "on")
        await self.settle()
        outcomes = self.engine.snapshot()["events"][0]["results"]
        self.assertEqual(outcomes[self.devices[1]["alarm"]]["reason"], "unavailable")
        self.assertEqual(outcomes[self.devices[2]["alarm"]]["outcome"], "failed")
        self.assertEqual(outcomes[self.devices[3]["alarm"]]["outcome"], "sent")
        self.report(3, "siren", "fire")
        self.report(3, "siren", "clear")
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(len(self.calls), 2)
        self.assertNotIn("stop", [option for _, option in self.calls])

    async def test_activation_recovery_dedup_validation_and_unload(self):
        self.report(0, "smoke", "on")
        await self.save(self.rule("smoke", 0, 1))
        self.report(0, "smoke", "unavailable")
        self.report(0, "smoke", "on", restored=True)
        self.report(0, "smoke", "off", restored=True)
        self.report(0, "smoke", "on", restored=False)
        await self.settle()
        self.assertEqual(self.calls, [])
        self.report(0, "smoke", "off")
        self.report(0, "smoke", "on")
        await self.save(enabled=False)
        await self.settle()
        self.assertEqual(self.calls, [])
        invalid = deepcopy(self.rule("smoke", 0, 1))
        invalid["targets"].append(invalid["targets"][0])
        with self.assertRaises(vol.Invalid):
            await self.save(invalid)
        invalid["targets"] = [dict(self.devices[1], alarm=self.devices[2]["alarm"])]
        with self.assertRaises(vol.Invalid):
            await self.save(invalid)
        self.assertTrue(await self.hass.config_entries.async_unload(self.entry.entry_id))
        self.assertNotIn(DOMAIN, self.hass.data)
        self.assertFalse(self.engine.listeners)


    async def test_notification_initialization_is_parallel_and_isolated_from_forwarding(self):
        await self.save(self.rule("smoke", 0, 1))
        self.assertTrue(await self.hass.config_entries.async_unload(self.entry.entry_id))

        gate = asyncio.Event()
        started = asyncio.Event()

        async def delayed_store_failure(_store):
            started.set()
            await gate.wait()
            raise OSError("synthetic notification store error")

        with patch.object(NotificationStore, "async_load", delayed_store_failure):
            setup_task = asyncio.create_task(self.hass.config_entries.async_setup(self.entry.entry_id))
            await asyncio.wait_for(started.wait(), timeout=2)
            await asyncio.wait_for(setup_task, timeout=2)

            self.engine = self.entry.runtime_data
            self.notifications = self.hass.data[DOMAIN + "_notifications"]
            self.assertEqual(self.notifications.snapshot()["status"], "starting")
            self.assertTrue(self.engine.config["enabled"])
            self.assertEqual(len(self.engine.config["rules"]), 1)

            gate.set()
            await self.notifications.load_task

        self.assertEqual(self.notifications.snapshot()["status"], "configuration_error")
        self.calls.clear()
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[1]["alarm"], "fire")])

    async def test_uncertain_forwarding_journal_does_not_hide_independent_notifications(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_fire_b", "event": "fire", "source": self.devices[1], "enabled": True},
            {"id": "notify_fire_c", "event": "fire", "source": self.devices[2], "enabled": True},
        ]}, notifications.revision)

        # The forwarding engine must retain its global safety guard, while an
        # unrelated source without its own reservation remains notifiable.
        self.engine.reservations.uncertain = True
        self.assertTrue(self.engine.source_is_echo_blocked(self.devices[2]["device"]))
        self.report(2, "siren", "fire")
        await self.settle()
        self.assertEqual([item["source_entity"] for item in received], [self.devices[2]["siren"]])

        # A known reservation for the specific destination still suppresses its echo.
        self.engine.reservations.records[self.devices[1]["device"]] = [3, 100, "automatic", False, False]
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual([item["source_entity"] for item in received], [self.devices[2]["siren"]])

    async def test_websocket_schema_and_registry_changes(self):
        admin = Connection(True)
        command, schema = self.hass.data["websocket_api"][DOMAIN + "/save"]
        request = {"id": 8, "type": DOMAIN + "/save", "api": 1, "revision": self.engine.revision,
                   "config": {"enabled": True, "rules": [self.rule("smoke", 0, 1, 2, 3)]}}
        bad = deepcopy(request)
        bad["config"]["rules"][0]["targets"][0]["alarm"] = "sensor.demo_unrelated"
        with self.assertRaises(vol.Invalid):
            schema(bad)
        bad = deepcopy(request)
        bad["config"]["rules"][0]["service"] = "demo_unrelated"
        with self.assertRaises(vol.Invalid):
            schema(bad)
        command(self.hass, admin, schema(request))
        await self.hass.async_block_till_done(wait_background_tasks=True)
        self.assertTrue(admin.messages[-1][1]["config"]["enabled"])
        command(self.hass, admin, schema(request))
        await self.hass.async_block_till_done(wait_background_tasks=True)
        self.assertEqual(admin.messages[-1][1], "conflict")
        er.async_get(self.hass).async_remove(self.devices[1]["alarm"])
        self.report(2, "alarm", "unknown", options=["stop"])
        self.report(0, "smoke", "on")
        await self.settle()
        reasons = self.engine.snapshot()["events"][0]["results"]
        self.assertEqual(reasons[self.devices[1]["alarm"]]["reason"], "registry")
        self.assertEqual(reasons[self.devices[2]["alarm"]]["reason"], "option")
        self.assertEqual(self.calls, [(self.devices[3]["alarm"], "fire")])
        saved = await self.save(*self.engine.config["rules"], enabled=False)
        self.assertEqual(saved["status"], "disabled")

    async def test_untainted_fire_source_and_combined_race(self):
        await self.save(self.rule("fire", 0, 1, 2), self.rule("fire", 1, 0), self.rule("smoke", 0, 1),
                        self.rule("smoke", 3, 1, 2), self.rule("panel", 0, 1))
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual(set(self.calls), {(self.devices[i]["alarm"], "fire") for i in [1, 2]})
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual(len(self.calls), 2)
        self.report(0, "siren", "clear")
        for i in (1, 2):
            self.report(i, "siren", "fire")
            self.report(i, "siren", "clear")
        self.hass.states.async_set(self.panel, "triggered")
        self.report(0, "siren", "fire")
        self.report(0, "smoke", "on")
        self.report(3, "smoke", "on")
        await self.settle()
        self.assertEqual(len(self.calls), 4)
        self.assertTrue(all(option == "fire" for _, option in self.calls))

    async def test_reconnect_and_independent_workers(self):
        with patch.object(coordinator, "RECONNECT_GUARD", 15):
            async_dispatcher_send(self.hass, "mqtt_connection_state", False)
            await self.hass.async_block_till_done()
        await self.save(self.rule("smoke", 0, 1, 2))
        with patch.object(coordinator, "RECONNECT_GUARD", 15):
            async_dispatcher_send(self.hass, "mqtt_connection_state", True)
            await self.hass.async_block_till_done()
        self.report(0, "smoke", "on", restored=True)
        await self.settle()
        self.assertEqual(self.calls, [])
        self.slow = self.devices[1]["alarm"]
        self.report(0, "smoke", "off", restored=False)
        self.report(0, "smoke", "on")
        try:
            await asyncio.wait_for(self.blocked.wait(), 2)
            for _ in range(50):
                if (self.devices[2]["alarm"], "fire") in self.calls:
                    break
                await asyncio.sleep(.02)
            self.assertIn((self.devices[2]["alarm"], "fire"), self.calls)
            await self.save(enabled=False)
        finally:
            self.continue_slow.set()
        await self.settle()
        self.assertEqual(len(self.calls),2)

    async def test_storage_write_failure_prevents_all_delivery(self):
        await self.save(self.rule("smoke", 0, 1, 2))
        with patch.object(Store, "_async_write_data", side_effect=WriteError("synthetic I/O failure")):
            self.report(0, "smoke", "on")
            await self.settle()
        self.assertEqual(self.calls, [])
        self.assertEqual(self.engine.snapshot()["status"], "configuration_error")

    async def test_native_manual_intent_fast_and_delayed_after_completion(self):
        admin = await self.hass.auth.async_create_user("Demoadmin", group_ids=[GROUP_ID_ADMIN])
        context = Context(user_id=admin.id)
        await self.save(*(self.rule(option, 0, 1) for option in ("fire", "pre_alarm", "burglar")),
                        self.rule("fire", 1, 0), self.rule("smoke", 0, 2))
        for option in ("fire", "pre_alarm", "burglar"):
            self.echo = option != "pre_alarm"
            offset = len(self.calls)
            await self.hass.services.async_call("select", "select_option", {
                "entity_id": self.devices[0]["alarm"], "option": option,
            }, blocking=True, context=context)
            await self.settle()
            if not self.echo:
                # The echo lacks the context of the original HA service.
                self.report(0, "siren", option)
                await self.settle()
            self.assertEqual(self.calls[offset:], [(self.devices[0]["alarm"], option)])
            self.report(0, "siren", "clear")
            await self.settle()
            self.assertNotIn(self.devices[0]["device"], self.engine.reservations.records)
        switch = er.async_get(self.hass).async_get_or_create(
            "switch", "mqtt", "demo_self_test_zigbee2mqtt", suggested_object_id="demo_test",
            device_id=self.devices[0]["device"],
        ).entity_id

        async def self_test(_call):
            self.report(0, "siren", "self_test")
            self.report(0, "siren", "fire")

        self.hass.services.async_register("switch", "turn_on", self_test)
        await self.hass.services.async_call("switch", "turn_on", {"entity_id": switch}, blocking=True, context=context)
        await self.settle()
        self.assertEqual(len(self.calls), 3)
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[2]["alarm"], "fire"))
        self.report(0, "smoke", "off")
        self.report(0, "siren", "silenced")
        await self.settle()
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[1]["alarm"], "fire"))

    async def test_manual_test_without_report_never_blocks_independent_smoke(self):
        admin = await self.hass.auth.async_create_user("Demoadmin", group_ids=[GROUP_ID_ADMIN])
        target = self.devices[1]["alarm"]
        owner = self.devices[1]["device"]
        await self.save(self.rule("smoke", 0, 1), self.rule("fire", 1, 0), self.rule("fire", 0, 1))

        async def manual_test():
            await self.hass.services.async_call("select", "select_option", {"entity_id": target, "option": "fire"},
                                                blocking=True, context=Context(user_id=admin.id))

        for failed in (True, False):
            with self.subTest(failed=failed):
                start = len(self.calls)
                self.failure = target if failed else None
                if failed:
                    with self.assertRaises(RuntimeError):
                        await manual_test()
                else:
                    await manual_test()
                await self.settle()
                record = self.engine.reservations.records[owner]
                self.assertEqual((record[0], record[2]), (0, "manual"))
                self.assertFalse(record[3])
                self.assertEqual(self.hass.states.get(self.devices[1]["siren"]).state, "clear")
                self.failure = None
                self.report(0, "smoke", "on")
                await self.settle()
                # The delayed manual echo is indistinguishable from the automatic echo.
                self.report(1, "siren", "fire")
                self.report(0, "smoke", "on")
                self.report(1, "siren", "fire")
                await self.settle()
                self.assertEqual(self.calls[start:], [(target, "fire")] * 2)
                self.report(1, "siren", "clear")
                self.report(0, "smoke", "off")
                await self.settle()
                self.assertNotIn(owner, self.engine.reservations.records)

        await manual_test()
        await self.settle()
        with patch.object(reservations, "GUARD", 8):
            self.report(1, "siren", "clear")
            await self.settle()
            self.assertIn(owner, self.engine.reservations.records)
        self.report(1, "siren", "silenced")
        await self.settle()
        self.assertNotIn(owner, self.engine.reservations.records)

    async def test_denied_manual_service_leaves_independent_siren_source_usable(self):
        await self.hass.auth.async_create_user("Demoadmin", group_ids=[GROUP_ID_ADMIN])
        readonly = await self.hass.auth.async_create_user("Demoleser", group_ids=[GROUP_ID_READ_ONLY])
        await self.save(self.rule("fire", 1, 0))
        original = self.hass.services.async_services()["select"]["select_option"].job.target

        async def service(call):
            if call.context.user_id:
                # Use HA's entity-service permission check before executing a synthetic command.
                await entity_service_call(self.hass, {}, "async_select_option", call)
            await original(call)

        self.hass.services.async_register("select", "select_option", service)
        with self.assertRaises(Unauthorized):
            await self.hass.services.async_call("select", "select_option", {
                "entity_id": self.devices[1]["alarm"], "option": "fire",
            }, blocking=True, context=Context(user_id=readonly.id))
        await self.settle()
        self.assertEqual(self.calls, [])
        self.assertEqual(self.engine.reservations.records, {})
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[0]["alarm"], "fire")])

    async def test_existing_manual_record_loses_only_its_obsolete_outgoing_priority(self):
        await self.save(self.rule("smoke", 0, 1, 2), self.rule("fire", 1, 0))
        manual, automatic = (device["device"] for device in self.devices[1:3])
        await Store(self.hass, 1, DOMAIN, minor_version=2).async_save({
            "config": self.engine.config,
            "journal": {manual: [3, 100, "manual", False, False],
                        automatic: [3, 100, "automatic", False, False]},
        })
        await self.hass.config_entries.async_reload(self.entry.entry_id)
        self.engine = self.entry.runtime_data
        self.assertEqual(self.engine.reservations.records[manual], [0, 100, "manual", False, False])
        self.assertEqual(self.engine.reservations.records[automatic], [3, 100, "automatic", False, False])
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[1]["alarm"], "fire")])

    async def test_reset_api_native_button_pending_and_recovery(self):
        await self.save(self.rule("fire", 0, 1), self.rule("fire", 1, 0))
        self.failure = self.devices[1]["alarm"]
        self.report(0, "siren", "fire")
        await self.settle()
        self.report(1, "siren", "unavailable")
        command, schema = self.hass.data["websocket_api"][DOMAIN + "/reset"]
        request = schema({"id": 13, "type": DOMAIN + "/reset", "api": 1})
        with self.assertRaises(Unauthorized):
            command(self.hass, Connection(False), request)
        administrator = Connection(True)
        command(self.hass, administrator, request)
        await self.settle()
        self.assertEqual(administrator.messages[-1], (13, {"cleared": 0, "pending": 2}))
        original_rules = deepcopy(self.engine.config)
        await self.hass.config_entries.async_reload(self.entry.entry_id)
        self.engine = self.entry.runtime_data
        self.assertEqual(self.engine.config, original_rules)
        self.assertEqual(self.engine.snapshot()["reset"], {"cleared": 0, "pending": 2})
        registry = er.async_get(self.hass)
        entity = registry.async_get_entity_id("button", DOMAIN, DOMAIN + "_reset")
        self.assertEqual(registry.async_get(entity).original_name, "Alarmvernetzung zurücksetzen")
        self.assertTrue(self.hass.states.get(entity).attributes["friendly_name"].endswith("Alarmvernetzung zurücksetzen"))
        button_owner = dr.async_get(self.hass).async_get(registry.async_get(entity).device_id)
        self.assertIn((DOMAIN, DOMAIN), button_owner.identifiers)
        admin = await self.hass.auth.async_create_user("Demoadmin", group_ids=[GROUP_ID_ADMIN])
        user = await self.hass.auth.async_create_user("Demobenutzer", group_ids=[GROUP_ID_USER])
        with self.assertRaises(Unauthorized):
            await self.hass.services.async_call("button", "press", {"entity_id": entity}, blocking=True,
                                                context=Context(user_id=user.id))
        await self.hass.services.async_call("button", "press", {"entity_id": entity}, blocking=True,
                                            context=Context(user_id=admin.id))
        self.report(1, "siren", "fire")
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual(len(self.calls), 1)
        self.report(1, "siren", "silenced")
        self.report(0, "siren", "clear")
        await self.settle()
        self.assertEqual(self.engine.snapshot()["reset"], {"cleared": 2, "pending": 0})
        await self.hass.config_entries.async_reload(self.entry.entry_id)
        self.engine = self.entry.runtime_data
        self.assertEqual(self.engine.snapshot()["reset"], {"cleared": 2, "pending": 0})
        self.failure = None
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[1]["alarm"], "fire")] * 2)

    async def test_query_is_registered_before_service_echo_and_smoke_stays_independent(self):
        await self.save(self.rule("fire", 0, 1), self.rule("smoke", 0, 2))
        topic = "demo-zigbee/Demomelder A/get"
        queries = []

        async def publish(topic, payload, qos, retain, **_kwargs):
            queries.append({"topic": topic, "payload": payload, "qos": qos, "retain": retain})
            self.report(0, "siren", "fire")

        admin = await self.hass.auth.async_create_user("Demoadmin", group_ids=[GROUP_ID_ADMIN])
        user = await self.hass.auth.async_create_user("Demobenutzer", group_ids=[GROUP_ID_USER])
        self.hass.config.components.add("mqtt")
        self.hass.data[mqtt_services.DATA_MQTT] = SimpleNamespace(
            client=SimpleNamespace(async_publish=publish), debug_info_entities={}, debug_info_triggers={}
        )
        base = topic.removesuffix("/get")
        debug_info.add_entity_discovery_data(self.hass, {
            ATTR_DISCOVERY_PAYLOAD: {"~": base, "cmd_t": "~/set/alarm"},
        }, self.devices[0]["alarm"])
        debug_info.add_entity_discovery_data(self.hass, {
            ATTR_DISCOVERY_PAYLOAD: {"stat_t": base},
        }, self.devices[0]["siren"])
        mqtt_services.async_setup_services(self.hass)
        request = {"topic": topic, "payload": '{"alarm":""}', "retain": False, "qos": 0}
        with patch.object(mqtt_services, "mqtt_config_entry_enabled", return_value=True):
            with self.assertRaises(Unauthorized):
                await self.hass.services.async_call("mqtt", "publish", request, blocking=True,
                                                    context=Context(user_id=user.id))
            self.assertEqual(queries, [])
            self.assertEqual(self.engine.reservations.records, {})
            for _ in range(2):
                await self.hass.services.async_call("mqtt", "publish", request, blocking=True,
                                                    context=Context(user_id=admin.id))
            await self.settle()
        self.assertEqual(queries, [request, request])
        self.assertEqual(self.calls, [])
        self.assertEqual(len(self.engine.reservations.records), 1)
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[2]["alarm"], "fire")])
        self.report(0, "smoke", "off")
        self.report(0, "siren", "clear")
        await self.settle()
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual(self.calls[-1], (self.devices[1]["alarm"], "fire"))

    async def test_legacy_journal_migration_and_native_manual_stop_while_disabled(self):
        rules = [self.rule("fire", 0, 1)]
        await self.save(*rules, enabled=False)
        owner = self.devices[0]["device"]
        await Store(self.hass, 1, DOMAIN, minor_version=1).async_save({
            "config": self.engine.config, "journal": {owner: [3, 100]},
        })
        await self.hass.config_entries.async_reload(self.entry.entry_id)
        self.engine = self.entry.runtime_data
        self.assertEqual(self.engine.config["rules"], rules)
        self.assertEqual(self.engine.reservations.records[owner][2], "legacy")
        self.report(0, "siren", "fire")
        self.report(0, "smoke", "on")
        await self.hass.services.async_call("select", "select_option", {
            "entity_id": self.devices[0]["alarm"], "option": "stop",
        }, blocking=True)
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[0]["alarm"], "stop")])
        self.assertEqual((await self.engine.reset_events())["pending"], 1)
        self.report(0, "smoke", "off")
        self.report(0, "siren", "silenced")
        await self.settle()
        self.assertEqual(self.engine.snapshot()["reset"], {"cleared": 1, "pending": 0})

    async def test_reset_waits_for_guard_and_a_new_quiet_report_without_active_echo(self):
        await self.save(self.rule("smoke", 0, 1), self.rule("fire", 1, 0))
        self.failure = self.devices[1]["alarm"]
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual((await self.engine.reset_events())["pending"], 2)
        self.report(0, "smoke", "off")
        self.report(0, "siren", "clear")
        with patch.object(reservations, "GUARD", 8):
            self.report(1, "siren", "clear")
            await self.settle()
            self.assertEqual(self.engine.snapshot()["reset"], {"cleared": 1, "pending": 1})
        self.report(1, "siren", "clear")  # Same value still fires real HA state_reported.
        await self.settle()
        self.assertEqual(self.engine.snapshot()["reset"], {"cleared": 2, "pending": 0})

    async def test_failed_delivery_closes_after_a_fresh_quiet_report_without_reset(self):
        await self.save(self.rule("smoke", 0, 1), self.rule("fire", 1, 0))
        self.failure = self.devices[1]["alarm"]
        self.report(0, "smoke", "on")
        await self.settle()
        owner = self.devices[1]["device"]
        self.assertEqual(self.engine.reservations.records[owner][2], "failed")
        self.report(1, "siren", "clear")
        await self.settle()
        self.assertNotIn(owner, self.engine.reservations.records)
        self.report(0, "smoke", "off")
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual(self.calls, [(self.devices[1]["alarm"], "fire"), (self.devices[0]["alarm"], "fire")])


    async def test_notifications_are_independent_from_forwarding_and_emit_source_events(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        config = {"enabled": True, "rules": [
            {"id": "notify_smoke_a", "event": "smoke", "source": self.devices[0], "enabled": True},
            {"id": "notify_pre_a", "event": "pre_alarm", "source": self.devices[0], "enabled": True},
            {"id": "notify_fire_a", "event": "fire", "source": self.devices[0], "enabled": True},
        ]}
        await notifications.save(config, notifications.revision)
        self.assertFalse(self.engine.config["enabled"])
        self.assertEqual(self.engine.config["rules"], [])
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual([item["event_type"] for item in received], ["smoke"])
        self.report(0, "siren", "pre_alarm")
        await self.settle()
        self.report(0, "siren", "fire")
        await self.settle()
        self.assertEqual([item["event_type"] for item in received], ["smoke", "pre_alarm", "fire"])
        self.assertEqual([item["source_entity"] for item in received],
                         [self.devices[0]["smoke"], self.devices[0]["siren"], self.devices[0]["siren"]])
        self.assertEqual(self.calls, [])

    async def test_forwarded_fire_notifies_only_origin_and_never_rebroadcasts_targets(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))

        # A is the original source. B and C receive automatic fire commands;
        # B is also configured as a possible source so a missing echo guard
        # would create a feedback command back to A.
        await self.save(self.rule("fire", 0, 1, 2), self.rule("fire", 1, 0))
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_fire_a", "event": "fire", "source": self.devices[0], "enabled": True},
            {"id": "notify_fire_b", "event": "fire", "source": self.devices[1], "enabled": True},
            {"id": "notify_fire_c", "event": "fire", "source": self.devices[2], "enabled": True},
        ]}, notifications.revision)

        self.echo_automatic = True
        self.report(0, "siren", "fire")
        await self.settle()

        self.assertEqual(len(received), 1)
        self.assertEqual(received[0]["event_type"], "fire")
        self.assertEqual(received[0]["source_entity"], self.devices[0]["siren"])
        self.assertCountEqual(self.calls, [
            (self.devices[1]["alarm"], "fire"),
            (self.devices[2]["alarm"], "fire"),
        ])
        history = notifications.snapshot()["history"]
        suppressed = {
            item["source_entity"] for item in history
            if item["status"] == "suppressed" and item["suppression_reason"] == "automatic"
        }
        self.assertSetEqual(suppressed, {self.devices[1]["siren"], self.devices[2]["siren"]})

    async def test_notifications_suppress_forwarded_echo_and_have_independent_master_switch(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_fire_b", "event": "fire", "source": self.devices[1], "enabled": True},
        ]}, notifications.revision)
        owner = self.devices[1]["device"]
        self.engine.reservations.records[owner] = [3, 100, "automatic", False, False]
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual(received, [])
        suppressed = self.notifications.snapshot()["history"][0]
        self.assertEqual(suppressed["status"], "suppressed")
        self.assertEqual(suppressed["suppression_reason"], "automatic")
        self.engine.reservations.records.clear()
        self.report(1, "siren", "clear")
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual([item["event_type"] for item in received], ["fire"])
        await notifications.save({"enabled": False, "rules": notifications.config["rules"]},
                                 notifications.revision)
        self.report(1, "siren", "clear")
        self.report(1, "siren", "fire")
        await self.settle()
        self.assertEqual(len(received), 1)
        self.assertFalse(self.engine.config["enabled"])


    async def test_full_journal_blocks_unreserved_forwarding_and_keeps_known_echo_suppression(self):
        await self.save(self.rule("smoke", 0, 1), self.rule("fire", 2, enabled=False))
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_fire_c", "event": "fire", "source": self.devices[2], "enabled": True},
        ]}, notifications.revision)

        reserved_owner = self.devices[2]["device"]
        target_owner = self.devices[1]["device"]
        siren_state = self.hass.states.get(self.devices[2]["siren"])
        self.engine.reservations.records[reserved_owner] = [
            3, siren_state.last_reported.timestamp() - 1, "automatic", False, False
        ]

        # A full journal must stop a new automatic delivery before it is sent
        # or a reservation for its target is created.
        with patch.object(coordinator, "JOURNAL_LIMIT", 1), patch.object(reservations, "JOURNAL_LIMIT", 1):
            self.report(2, "siren", "fire")
            await self.settle()
            self.assertEqual(received, [])  # The known reservation suppresses this target echo.

            self.report(0, "smoke", "on")
            await self.settle()
            self.assertEqual(self.calls, [])
            self.assertNotIn(target_owner, self.engine.reservations.records)
            self.assertEqual(
                self.engine.snapshot()["events"][0]["results"][self.devices[1]["alarm"]]["reason"],
                "capacity",
            )
            self.assertFalse(self.engine.reservations.uncertain)

        # Once the reserved device reports a fresh quiet state, its record is
        # reconciled automatically; a later independent alarm is not suppressed.
        self.report(2, "siren", "clear")
        await self.settle()
        self.assertNotIn(reserved_owner, self.engine.reservations.records)
        self.report(2, "siren", "fire")
        await self.settle()
        self.assertEqual([item["event_type"] for item in received], ["fire"])



    async def test_notifications_accept_reconnect_and_self_test_alarm_transitions(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_smoke_a", "event": "smoke", "source": self.devices[0], "enabled": True},
            {"id": "notify_pre_b", "event": "pre_alarm", "source": self.devices[1], "enabled": True,
             "ios_interruption_level": "active"},
            {"id": "notify_fire_b", "event": "fire", "source": self.devices[1], "enabled": True,
             "ios_interruption_level": "critical"},
            {"id": "notify_burglar_b", "event": "burglar", "source": self.devices[1], "enabled": True},
            {"id": "notify_panel", "event": "panel", "source": self.panel, "enabled": True},
        ]}, notifications.revision)

        # A newly reconnected source can report an active alarm from unknown or
        # unavailable; a self-test state must not hide a subsequent real alarm.
        self.report(0, "smoke", "unavailable")
        self.report(0, "smoke", "on")
        self.report(1, "siren", "self_test")
        self.report(1, "siren", "pre_alarm")
        self.report(1, "siren", "self_test")
        self.report(1, "smoke", "on")
        self.report(1, "siren", "fire")
        self.report(1, "siren", "clear")
        # A live alarm after a previously restored state is a real transition;
        # only a restored new snapshot itself must be ignored.
        self.report(1, "siren", "clear", restored=True)
        self.report(1, "siren", "fire", restored=False)
        self.report(1, "siren", "clear")
        self.report(1, "siren", "burglar")
        self.hass.states.async_set(self.panel, "unavailable")
        self.hass.states.async_set(self.panel, "triggered")
        await self.settle()

        self.assertCountEqual(
            [item["event_type"] for item in received],
            ["smoke", "pre_alarm", "fire", "fire", "burglar", "panel"],
        )
        self.assertEqual(len(received), 6)
        self.assertEqual(next(item["ios_interruption_level"] for item in received if item["event_type"] == "pre_alarm"), "active")
        self.assertEqual(next(item["ios_interruption_level"] for item in received if item["event_type"] == "fire"), "critical")
        self.assertEqual(received[0]["ios_interruption_level"], "inherit")
        by_event = {item["event_type"]: item for item in received}
        self.assertEqual(by_event["pre_alarm"]["source_name"], "Demomelder")
        self.assertEqual(by_event["pre_alarm"]["smoke_state"], "off")
        self.assertEqual(by_event["fire"]["smoke_state"], "on")
        self.assertNotIn("smoke_state", by_event["burglar"])
        self.assertNotIn("smoke_state", by_event["panel"])

    async def test_read_only_query_and_manual_alarm_notify_but_forwarded_echo_is_suppressed(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_fire_b", "event": "fire", "source": self.devices[1], "enabled": True},
            {"id": "notify_fire_c", "event": "fire", "source": self.devices[2], "enabled": True},
            {"id": "notify_fire_d", "event": "fire", "source": self.devices[3], "enabled": True},
        ]}, notifications.revision)

        self.engine.reservations.records[self.devices[1]["device"]] = [0, 100, "query", False, False]
        self.engine.reservations.records[self.devices[2]["device"]] = [3, 100, "automatic", False, False]
        self.engine.reservations.records[self.devices[3]["device"]] = [0, 100, "manual", False, False]

        self.report(1, "siren", "unknown")
        self.report(1, "siren", "fire")
        self.report(2, "siren", "self_test")
        self.report(2, "siren", "fire")
        self.report(3, "siren", "unknown")
        self.report(3, "siren", "fire")
        await self.settle()

        self.assertEqual([item["source_entity"] for item in received],
                         [self.devices[1]["siren"], self.devices[3]["siren"]])
        self.assertTrue(received[1]["manual"])
        history = notifications.snapshot()["history"]
        suppressed = next(item for item in history if item["status"] == "suppressed")
        self.assertEqual(suppressed["source_entity"], self.devices[2]["siren"])
        self.assertEqual(suppressed["suppression_reason"], "automatic")

    async def test_notification_pending_history_recovers_as_unconfirmed_after_config_entry_reload(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        config = {"enabled": True, "rules": [
            {"id": "notify_smoke_reload", "event": "smoke", "source": self.devices[0], "enabled": True},
        ]}
        await notifications.save(config, notifications.revision)
        self.report(0, "smoke", "on")
        await self.settle()

        pending = notifications.snapshot()["history"][0]
        self.assertEqual(pending["status"], "pending")
        stored = await notifications.store.async_load()
        self.assertEqual(stored["history"][0]["event_id"], pending["event_id"])
        self.assertEqual(stored["history"][0]["status"], "pending")

        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        self.engine = self.entry.runtime_data
        notifications = self.hass.data[DOMAIN + "_notifications"]
        if notifications.load_task is not None:
            await notifications.load_task
        self.notifications = notifications

        recovered = notifications.snapshot()["history"][0]
        self.assertEqual(recovered["event_id"], pending["event_id"])
        self.assertEqual(recovered["status"], "unconfirmed")
        self.assertFalse(notifications.pending_handles)
        self.assertFalse(any(item["status"] == "pending" for item in notifications.snapshot()["history"]))

    async def test_notification_store_loads_legacy_014_config_and_migrates_on_save(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        legacy_config = {"enabled": True, "rules": [
            {"id": "notify_smoke_legacy", "event": "smoke", "source": self.devices[0], "enabled": True},
        ]}
        # Write the exact pre-history storage shape, then let a fresh
        # integration instance load it through Home Assistant's real Store.
        await notifications.store.async_save(legacy_config)
        self.assertEqual(await notifications.store.async_load(), legacy_config)

        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        self.engine = self.entry.runtime_data
        notifications = self.hass.data[DOMAIN + "_notifications"]
        if notifications.load_task is not None:
            await notifications.load_task
        self.notifications = notifications

        restored = notifications.snapshot()
        self.assertEqual(restored["status"], "active")
        expected_config = deepcopy(legacy_config)
        expected_config["rules"][0]["ios_interruption_level"] = "inherit"
        self.assertEqual(restored["config"], expected_config)

        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification",
                                   lambda event: received.append(event.data))
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual(len(received), 1)
        self.assertEqual(received[0]["event_type"], "smoke")

        # A normal save migrates the legacy shape to the current envelope.
        await notifications.save(legacy_config, notifications.revision)
        migrated = await notifications.store.async_load()
        self.assertEqual(migrated["config"], expected_config)
        self.assertIsInstance(migrated["history"], list)
        self.assertEqual(migrated["history"][0]["event_id"], received[0]["event_id"])

    async def test_notification_history_tracks_success_timeout_and_survives_reload(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        await notifications.save({"enabled": True, "rules": [
            {"id": "notify_smoke_a", "event": "smoke", "source": self.devices[0], "enabled": True},
        ]}, notifications.revision)

        self.report(0, "smoke", "on")
        await self.settle()
        pending = notifications.snapshot()["history"][0]
        self.assertEqual(pending["status"], "pending")
        self.assertEqual(pending["event_type"], "smoke")

        self.hass.bus.async_fire(RESULT_EVENT_NAME, {
            "event_id": pending["event_id"], "outcome": "sent", "target": "notify.demo_phone",
        })
        await self.settle()
        sent = notifications.snapshot()["history"][0]
        self.assertEqual(sent["status"], "sent")
        self.assertEqual(sent["target"], "notify.demo_phone")
        self.assertIsNotNone(sent["reported_at"])

        self.report(0, "smoke", "off")
        await self.settle()
        self.report(0, "smoke", "on")
        await self.settle()
        unconfirmed_id = notifications.snapshot()["history"][0]["event_id"]
        notifications.expire_result(unconfirmed_id)
        await self.settle()
        self.assertEqual(notifications.snapshot()["history"][0]["status"], "unconfirmed")
        self.hass.bus.async_fire(RESULT_EVENT_NAME, {
            "event_id": unconfirmed_id, "outcome": "sent", "target": "notify.demo_late",
        })
        await self.settle()
        self.assertEqual(notifications.snapshot()["history"][0]["status"], "sent")
        self.assertEqual(notifications.snapshot()["history"][0]["target"], "notify.demo_late")

        self.report(0, "smoke", "off")
        await self.settle()
        self.report(0, "smoke", "on")
        await self.settle()
        persisted_unconfirmed = notifications.snapshot()["history"][0]["event_id"]
        notifications.expire_result(persisted_unconfirmed)
        await self.settle()
        self.assertEqual(notifications.snapshot()["history"][0]["status"], "unconfirmed")

        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        self.engine = self.entry.runtime_data
        notifications = self.hass.data[DOMAIN + "_notifications"]
        if notifications.load_task is not None:
            await notifications.load_task
        self.notifications = notifications
        history = notifications.snapshot()["history"]
        self.assertEqual([item["status"] for item in history[:3]], ["unconfirmed", "sent", "sent"])
        self.assertEqual(history[1]["target"], "notify.demo_late")
        self.assertEqual(history[2]["target"], "notify.demo_phone")
        self.assertFalse(any(item["status"] == "pending" for item in history))

    async def test_notification_history_reset_clears_only_history_and_preserves_configuration(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        config = {"enabled": True, "rules": [
            {"id": "notify_smoke_reset", "event": "smoke", "source": self.devices[0], "enabled": True},
        ]}
        await notifications.save(config, notifications.revision)
        self.report(0, "smoke", "on")
        await self.settle()

        pending = notifications.snapshot()["history"][0]
        self.assertEqual(pending["status"], "pending")
        event_id = pending["event_id"]
        handle = notifications.pending_handles[event_id]
        stored_config = deepcopy(notifications.config)
        forwarding_config = deepcopy(self.engine.config)
        forwarding_journal = deepcopy(self.engine.reservations.records)

        command, schema = self.hass.data["websocket_api"][DOMAIN + "/notifications/reset"]
        request = schema({"id": 21, "type": DOMAIN + "/notifications/reset", "api": 1})
        with self.assertRaises(Unauthorized):
            command(self.hass, Connection(False), request)

        administrator = Connection(True)
        command(self.hass, administrator, request)
        await self.settle()

        self.assertEqual(administrator.messages[-1], (21, {"cleared": 1}))
        self.assertEqual(notifications.snapshot()["history"], [])
        self.assertEqual(notifications.config, stored_config)
        self.assertNotIn(event_id, notifications.pending_handles)
        self.assertTrue(handle.cancelled())
        stored = await notifications.store.async_load()
        self.assertEqual(stored["config"], stored_config)
        self.assertEqual(stored["history"], [])
        self.assertEqual(self.engine.config, forwarding_config)
        self.assertEqual(self.engine.reservations.records, forwarding_journal)

        # The independent listener and configuration remain active after reset.
        self.report(0, "smoke", "off")
        await self.settle()
        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual([item["event_type"] for item in notifications.snapshot()["history"]], ["smoke"])

    async def test_notification_store_failure_preserves_config_and_config_survives_reload(self):
        notifications = self.hass.data[DOMAIN + "_notifications"]
        received = []
        self.hass.bus.async_listen("rauchmelder_backend_notification", lambda event: received.append(event.data))
        config = {"enabled": True, "rules": [
            {"id": "notify_smoke_a", "event": "smoke", "source": self.devices[0], "enabled": True},
        ]}
        await notifications.save(config, notifications.revision)
        expected = deepcopy(notifications.config)

        with patch.object(Store, "_async_write_data", side_effect=WriteError("synthetic notification I/O failure")):
            with self.assertRaises(OSError):
                await notifications.save({"enabled": False, "rules": []}, notifications.revision)

        self.assertEqual(notifications.config, expected)
        self.assertEqual(notifications.snapshot()["status"], "active")

        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        self.engine = self.entry.runtime_data
        notifications = self.hass.data[DOMAIN + "_notifications"]
        if notifications.load_task is not None:
            await notifications.load_task
        self.notifications = notifications
        self.assertEqual(notifications.config, expected)

        self.report(0, "smoke", "on")
        await self.settle()
        self.assertEqual([item["event_type"] for item in received], ["smoke"])


class MarketplaceTests(unittest.TestCase):
    def test_notification_blueprint_loads_and_substitutes_valid_automation(self):
        from homeassistant.components.automation.config import AUTOMATION_BLUEPRINT_SCHEMA, PLATFORM_SCHEMA
        from homeassistant.components.blueprint.models import Blueprint, BlueprintInputs
        from homeassistant.util.yaml import load_yaml_dict

        path = Path(__file__).resolve().parents[1] / "blueprints/automation/rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml"
        blueprint_source = path.read_text()
        self.assertIn("Die Alarmanlage wurde in Home Assistant ausgelöst", blueprint_source)
        self.assertIn("Die Rauchmelder geben daraufhin den Alarmton aus.", blueprint_source)
        self.assertIn("**Rauch erkannt**", blueprint_source)
        self.assertIn("𝗥𝗮𝘂𝗰𝗵 𝗲𝗿𝗸𝗮𝗻𝗻𝘁", blueprint_source)
        self.assertNotIn("<b>", blueprint_source)
        self.assertNotIn("</b>", blueprint_source)
        self.assertIn("**Einbruchalarm**", blueprint_source)
        blueprint = Blueprint(load_yaml_dict(path), expected_domain="automation",
                              schema=AUTOMATION_BLUEPRINT_SCHEMA)
        config = {
            "id": "demo_notification_blueprint",
            "alias": "Demo Rauchmelder Benachrichtigung",
            "use_blueprint": {
                "path": "rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml",
                "input": {"notify_service": "notify.demo_device", "title": "Demo Alarm",
                          "ios_interruption_level": "time-sensitive"},
            },
        }
        inputs = BlueprintInputs(blueprint, config)
        inputs.validate()
        generated = inputs.async_substitute()
        validated = PLATFORM_SCHEMA(generated)
        self.assertEqual(validated["triggers"][0]["event_type"], "rauchmelder_backend_notification")
        self.assertEqual(validated["mode"], "parallel")
        actions = str(validated["actions"])
        self.assertIn("persistent_notification.create", actions)
        blueprint_variables = validated["actions"][0]["variables"].variables
        self.assertEqual(blueprint_variables["selected_notify_service"], "notify.demo_device")
        self.assertEqual(blueprint_variables["selected_interruption_level"], "time-sensitive")
        self.assertEqual(blueprint_variables["selected_alarm_title"], "Demo Alarm")
        for variable in ("notification_event", "event_icon", "notification_source_heading",
                         "smoke_detection_status", "smoke_detection_status_mobile",
                         "notification_details", "notification_details_mobile",
                         "notification_source_name_mobile", "notification_source_message",
                         "notification_source_message_mobile",
                         "alarm_message", "alarm_message_mobile"):
            self.assertIn(variable, blueprint_variables)
        self.assertIn("interruption-level", actions)
        self.assertIn("event_interruption_level", blueprint_variables)
        self.assertIn("effective_interruption_level", blueprint_variables)
        self.assertEqual(blueprint_variables["selected_interruption_level"], "time-sensitive")
        self.assertIn("rauchmelder_backend_notification_result", actions)
        self.assertEqual(blueprint_variables["selected_notify_action"], [])

        action_config = {
            "id": "demo_notification_action_blueprint",
            "alias": "Demo Rauchmelder Mobile-App-Aktion",
            "use_blueprint": {
                "path": "rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml",
                "input": {
                    "notify_service_action": [{"action": "notify.mobile_app_demo_device"}],
                    "title": "Demo Action Alarm",
                    "ios_interruption_level": "time-sensitive",
                },
            },
        }
        action_inputs = BlueprintInputs(blueprint, action_config)
        action_inputs.validate()
        action_generated = action_inputs.async_substitute()
        action_validated = PLATFORM_SCHEMA(action_generated)
        action_actions = str(action_validated["actions"])
        action_variables = action_validated["actions"][0]["variables"].variables
        self.assertEqual(
            action_variables["selected_notify_action"],
            [{"action": "notify.mobile_app_demo_device"}],
        )
        self.assertIn("selected_notify_action[0].action", action_actions)
        self.assertIn("notify.mobile_app_", action_actions)
        self.assertIn("interruption-level", action_actions)
        self.assertIn("rauchmelder_backend_notification_result", action_actions)

        entity_config = {
            "id": "demo_notification_entity_blueprint",
            "alias": "Demo Rauchmelder Notify-Entität",
            "use_blueprint": {
                "path": "rauchmelder_backend/rauchmelder_ha_benachrichtigungen.yaml",
                "input": {"notify_entity": "notify.demo_entity", "title": "Demo Entity Alarm"},
            },
        }
        entity_inputs = BlueprintInputs(blueprint, entity_config)
        entity_inputs.validate()
        entity_generated = entity_inputs.async_substitute()
        entity_validated = PLATFORM_SCHEMA(entity_generated)
        entity_actions = str(entity_validated["actions"])
        self.assertIn("notify.send_message", entity_actions)
        entity_variables = entity_validated["actions"][0]["variables"].variables
        self.assertEqual(entity_variables["selected_notify_entity"], "notify.demo_entity")
        self.assertIn("rauchmelder_backend_notification_result", entity_actions)

    def test_dashboard_release_assets_and_source_tree_fallback(self):
        # Exercise the actual installed Core downloader method with local GitHub fixtures.
        import homeassistant
        path = Path(homeassistant.__file__).parent / "components/marketplace/repositories/base.py"
        ast_tree = ast.parse(path.read_text())
        method = next(node for node in ast.walk(ast_tree)
                      if isinstance(node, ast.FunctionDef) and node.name == "gather_files_to_download")
        scope = {"FileInformation": lambda _url, name, _path: name, "ref_version": lambda ref: ref,
                 "github_listed_release_asset": lambda **kwargs: kwargs["url"]}
        exec(compile(ast.Module(body=[method], type_ignores=[]), str(path), "exec"), scope)
        gather = scope[method.name]
        release = SimpleNamespace(tag_name="v0.1.0", assets=[])
        repository = SimpleNamespace(ref="v0.1.0", releases=SimpleNamespace(objects=[release]),
                                     data=SimpleNamespace(full_name="demo/dashboard"), should_try_releases=True,
                                     gather_tree_files_to_download=lambda: ["dist/rauchmelder-card.js"])
        self.assertEqual(gather(repository), ["dist/rauchmelder-card.js"])
        def asset(name):
            return SimpleNamespace(name=name, browser_download_url="https://example.com/" + name)
        release.assets = [asset("rauchmelder-card.js"), asset("rauchmelder-backend.zip")]
        self.assertEqual(gather(repository), ["rauchmelder-card.js", "rauchmelder-backend.zip"])
        release.assets.pop()
        self.assertEqual(gather(repository), ["rauchmelder-card.js"])


if __name__ == "__main__":
    unittest.main()
