"""Versioned configuration and durable echo suppression."""
from homeassistant.helpers.storage import Store
from .const import DOMAIN


class ForwardingStore(Store):
    """Store version 1.3 separates manual echo guards from outgoing priority."""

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
        if old_major_version == 1 and old_minor_version in (0, 1):
            journal = {owner: [*record, "legacy", False, False]
                       for owner, record in old_data.get("journal", {}).items()}
            return {**old_data, "journal": journal}
        if old_major_version == 1 and old_minor_version == 2:
            journal = {owner: [0, *record[1:]] if isinstance(record, list) and len(record) == 5
                       and record[2] in ("manual", "stopping") else record
                       for owner, record in old_data.get("journal", {}).items()}
            return {**old_data, "journal": journal}
        return await super()._async_migrate_func(old_major_version, old_minor_version, old_data)


def store_for(hass):
    return ForwardingStore(hass, 1, DOMAIN, minor_version=3, private=True, atomic_writes=True)
