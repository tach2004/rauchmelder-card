"""Home Assistant lifecycle for the optional forwarding integration."""
from homeassistant.exceptions import ConfigEntryError
from .const import DOMAIN
from .coordinator import Forwarding
from .storage import store_for
from .websocket_api import register


async def async_setup(hass, config):
    register(hass)
    return True


async def async_setup_entry(hass, entry):
    if DOMAIN in hass.data:
        raise ConfigEntryError("A forwarding backend is already installed")
    runtime = Forwarding(hass, store_for(hass))
    await runtime.load()
    entry.runtime_data = runtime
    hass.data[DOMAIN] = runtime
    return True


async def async_unload_entry(hass, entry):
    runtime = hass.data.pop(DOMAIN)
    await runtime.stop()
    return True


async def async_remove_entry(hass, entry):
    await store_for(hass).async_remove()


async def async_migrate_entry(hass, entry):
    if entry.version != 1:
        return False
    if entry.minor_version == 0:
        hass.config_entries.async_update_entry(entry, minor_version=1)
    return True
