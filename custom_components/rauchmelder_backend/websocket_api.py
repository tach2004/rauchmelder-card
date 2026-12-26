"""Administrator-only versioned local API."""
import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import callback

from .alarm_rules import SETTINGS, identifier
from .const import API, DOMAIN


def backend(hass, connection, msg):
    runtime = hass.data.get(DOMAIN)
    if runtime is None:
        connection.send_error(msg["id"], "backend_unavailable", "Backend unavailable")
    return runtime


@websocket_api.websocket_command({"type": DOMAIN + "/subscribe", vol.Required("api"): int})
@websocket_api.require_admin
@callback
def subscribe(hass, connection, msg):
    if msg["api"] != API:
        connection.send_error(msg["id"], "incompatible_version", "Incompatible API version")
        return
    if (runtime := backend(hass, connection, msg)) is None:
        return

    def send(snapshot):
        if connection.user and connection.user.is_admin:
            connection.send_message(websocket_api.event_message(msg["id"], snapshot))
        else:
            runtime.subscribers.discard(send)

    runtime.subscribers.add(send)
    connection.subscriptions[msg["id"]] = lambda: runtime.subscribers.discard(send)
    connection.send_result(msg["id"])
    send(runtime.snapshot())


@websocket_api.websocket_command({
    "type": DOMAIN + "/save", vol.Required("api"): int,
    vol.Required("revision"): identifier, vol.Required("config"): SETTINGS,
})
@websocket_api.require_admin
@websocket_api.async_response
async def save(hass, connection, msg):
    if msg["api"] != API:
        connection.send_error(msg["id"], "incompatible_version", "Incompatible API version")
        return
    if (runtime := backend(hass, connection, msg)) is None:
        return
    try:
        snapshot = await runtime.save(msg["config"], msg["revision"])
    except vol.Invalid:
        connection.send_error(msg["id"], "invalid_rules", "Invalid rules or registry assignments")
    except ValueError:
        connection.send_error(msg["id"], "conflict", "Configuration has changed")
    except Exception:
        connection.send_error(msg["id"], "backend_unavailable", "Unable to save")
    else:
        connection.send_result(msg["id"], snapshot)


@websocket_api.websocket_command({"type": DOMAIN + "/reset", vol.Required("api"): int})
@websocket_api.require_admin
@websocket_api.async_response
async def reset(hass, connection, msg):
    if msg["api"] != API:
        connection.send_error(msg["id"], "incompatible_version", "Incompatible API version")
        return
    if (runtime := backend(hass, connection, msg)) is None:
        return
    try:
        result = await runtime.reset_events()
    except Exception:
        connection.send_error(msg["id"], "backend_unavailable", "Unable to reset")
    else:
        connection.send_result(msg["id"], result)



def notification_backend(hass, connection, msg):
    runtime = hass.data.get(DOMAIN + "_notifications")
    if runtime is None:
        connection.send_error(msg["id"], "backend_unavailable", "Notification backend unavailable")
    return runtime


@websocket_api.websocket_command({"type": DOMAIN + "/notifications/subscribe", vol.Required("api"): int})
@websocket_api.require_admin
@callback
def notifications_subscribe(hass, connection, msg):
    if msg["api"] != API:
        connection.send_error(msg["id"], "incompatible_version", "Incompatible API version")
        return
    if (runtime := notification_backend(hass, connection, msg)) is None:
        return

    def send(snapshot):
        if connection.user and connection.user.is_admin:
            connection.send_message(websocket_api.event_message(msg["id"], snapshot))
        else:
            runtime.subscribers.discard(send)

    runtime.subscribers.add(send)
    connection.subscriptions[msg["id"]] = lambda: runtime.subscribers.discard(send)
    connection.send_result(msg["id"])
    send(runtime.snapshot())


@websocket_api.websocket_command({
    "type": DOMAIN + "/notifications/save", vol.Required("api"): int,
    vol.Required("revision"): identifier, vol.Required("config"): vol.Schema({
        vol.Required("enabled"): bool, vol.Required("rules"): list,
    }),
})
@websocket_api.require_admin
@websocket_api.async_response
async def notifications_save(hass, connection, msg):
    if msg["api"] != API:
        connection.send_error(msg["id"], "incompatible_version", "Incompatible API version")
        return
    if (runtime := notification_backend(hass, connection, msg)) is None:
        return
    try:
        snapshot = await runtime.save(msg["config"], msg["revision"])
    except vol.Invalid:
        connection.send_error(msg["id"], "invalid_rules", "Invalid notification rules or registry assignments")
    except ValueError:
        connection.send_error(msg["id"], "conflict", "Notification configuration has changed")
    except Exception:
        connection.send_error(msg["id"], "backend_unavailable", "Unable to save notification rules")
    else:
        connection.send_result(msg["id"], snapshot)



@websocket_api.websocket_command({"type": DOMAIN + "/notifications/reset", vol.Required("api"): int})
@websocket_api.require_admin
@websocket_api.async_response
async def notifications_reset(hass, connection, msg):
    if msg["api"] != API:
        connection.send_error(msg["id"], "incompatible_version", "Incompatible API version")
        return
    if (runtime := notification_backend(hass, connection, msg)) is None:
        return
    try:
        result = await runtime.reset_history()
    except Exception:
        connection.send_error(msg["id"], "backend_unavailable", "Unable to reset notification history")
    else:
        connection.send_result(msg["id"], result)


def register(hass):
    for command in (subscribe, save, reset, notifications_subscribe, notifications_save, notifications_reset):
        websocket_api.async_register_command(hass, command)
