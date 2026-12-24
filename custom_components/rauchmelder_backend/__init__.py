"""Home Assistant lifecycle for the optional forwarding integration."""
from homeassistant.exceptions import ConfigEntryError

from .const import DOMAIN
from .coordinator import Forwarding
from .notifications import Notifications
from .storage import store_for
from .websocket_api import register


async def async_setup(hass, config):
    register(hass)
    return True


async def async_setup_entry(hass, entry):
    if DOMAIN in hass.data:
        raise ConfigEntryError("A forwarding backend is already installed")

    runtime = Forwarding(hass, store_for(hass))
    notifications = Notifications(hass, runtime.reservations)
    # Notification storage is initialized concurrently. Its failure or slow I/O
    # must never hold up the forwarding backend's own startup.
    notifications.start_loading()

    try:
        await runtime.load()
        notifications.activate()
        entry.runtime_data = runtime
        hass.data[DOMAIN] = runtime
        hass.data[DOMAIN + "_notifications"] = notifications
        await hass.config_entries.async_forward_entry_setups(entry, ["button"])
    except Exception:
        hass.data.pop(DOMAIN, None)
        hass.data.pop(DOMAIN + "_notifications", None)
        await notifications.stop()
        await runtime.stop()
        raise
    return True


async def async_unload_entry(hass, entry):
    if not await hass.config_entries.async_unload_platforms(entry, ["button"]):
        return False
    runtime = hass.data.pop(DOMAIN)
    notifications = hass.data.pop(DOMAIN + "_notifications", None)
    if notifications:
        await notifications.stop()
    await runtime.stop()
    return True


async def async_remove_entry(hass, entry):
    await store_for(hass).async_remove()
    await Notifications(hass, None).store.async_remove()


async def async_migrate_entry(hass, entry):
    if entry.version != 1:
        return False
    if entry.minor_version == 0:
        hass.config_entries.async_update_entry(entry, minor_version=1)
    return True
