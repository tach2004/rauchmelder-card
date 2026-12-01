"""Versioned configuration and durable echo suppression."""
from homeassistant.helpers.storage import Store
from .const import DOMAIN


class ForwardingStore(Store):
    """Store version 1.1 uses an alarm reservation map."""

    async def async_save(self, data):
        # HA Store can log an I/O failure and return. A reservation must be durable
        # before the coordinator submits a command.
        self._write_completed = False
        await super().async_save(data)
        if not self._write_completed:
            raise OSError("forwarding state was not saved")

    async def _async_write_data(self, data):
        await super()._async_write_data(data)
        self._write_completed = True

    async def _async_migrate_func(self, old_major_version, old_minor_version, old_data):
        if old_major_version == 1 and old_minor_version == 0:
            return {**old_data, "journal": old_data.get("journal", {})}
        return await super()._async_migrate_func(old_major_version, old_minor_version, old_data)


def store_for(hass):
    return ForwardingStore(hass, 1, DOMAIN, minor_version=1, private=True, atomic_writes=True)
