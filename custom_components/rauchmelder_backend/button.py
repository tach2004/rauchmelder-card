"""Native one-shot reset for the forwarding backend."""
from homeassistant.components.button import ButtonEntity
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers.device_registry import DeviceInfo
from .const import DOMAIN


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([ResetButton(entry.runtime_data)])


class ResetButton(ButtonEntity):
    _attr_name = "Alarmvernetzung zurücksetzen"
    _attr_unique_id = DOMAIN + "_reset"
    _attr_device_info = DeviceInfo(identifiers={(DOMAIN, DOMAIN)}, name="Rauchmelder Backend")
    _attr_icon = "mdi:restart"

    def __init__(self, runtime):
        self.runtime = runtime

    async def async_press(self):
        context = self._context
        user = await self.hass.auth.async_get_user(context.user_id) if context and context.user_id else None
        if not user or not user.is_admin:
            raise Unauthorized
        await self.runtime.reset_events()
