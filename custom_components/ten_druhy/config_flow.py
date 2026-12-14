"""Config flow: the server URL and a channel API key."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import TenDruhyAuthError, TenDruhyClient, TenDruhyError
from .const import CONF_API_KEY, CONF_CHANNEL, CONF_URL, DEFAULT_CHANNEL, DOMAIN

SCHEMA = vol.Schema({
    vol.Required(CONF_URL, default="http://localhost:8787"): str,
    vol.Required(CONF_API_KEY): str,
})


class TenDruhyConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            client = TenDruhyClient(async_get_clientsession(self.hass), user_input[CONF_URL], user_input[CONF_API_KEY])
            try:
                await client.health()
                await client.check_key()
            except TenDruhyAuthError:
                errors["base"] = "invalid_auth"
            except TenDruhyError:
                errors["base"] = "cannot_connect"
            else:
                await self.async_set_unique_id(user_input[CONF_URL].rstrip("/"))
                self._abort_if_unique_id_configured()
                return self.async_create_entry(title="Ten druhý", data=user_input)
        return self.async_show_form(step_id="user", data_schema=SCHEMA, errors=errors)

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return TenDruhyOptionsFlow()


class TenDruhyOptionsFlow(OptionsFlow):
    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        return self.async_show_form(step_id="init", data_schema=vol.Schema({
            vol.Optional(CONF_CHANNEL, default=self.config_entry.options.get(CONF_CHANNEL, DEFAULT_CHANNEL)): str,
        }))
