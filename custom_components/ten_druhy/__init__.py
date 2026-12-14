"""Ten druhý: use a Ten druhý server as Home Assistant's conversation agent.

- A conversation entity sends every voice/text turn to the server's /v1/turn.
- Late answers (from slow agents) come back to a webhook and are spoken on the
  satellite that asked: announced, or as a new conversation when they ask a question.
- Services: ten_druhy.notify (the app's notifications) and ten_druhy.announce.
"""

from __future__ import annotations

import logging
from typing import Any

from aiohttp import web
import voluptuous as vol

from homeassistant.components import webhook
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import TenDruhyClient, TenDruhyError
from .const import CONF_API_KEY, CONF_URL, DOMAIN

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.CONVERSATION]

NOTIFY_SCHEMA = vol.Schema({
    vol.Required("kind"): cv.string,
    vol.Optional("action", default="show"): vol.In(["show", "clear", "remind", "refresh"]),
    vol.Optional("message"): cv.string,
    vol.Optional("announce", default=True): cv.boolean,
})
ANNOUNCE_SCHEMA = vol.Schema({
    vol.Required("event"): cv.string,
    vol.Optional("context"): cv.string,
    vol.Optional("mode", default="remark"): vol.In(["plain", "remark"]),
    vol.Optional("satellite"): cv.entity_ids,
    vol.Optional("language"): cv.string,
})


class TenDruhyData:
    """Per config entry: the API client and where late answers should be spoken."""

    def __init__(self, client: TenDruhyClient, webhook_id: str) -> None:
        self.client = client
        self.webhook_id = webhook_id


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    client = TenDruhyClient(async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_API_KEY])
    webhook_id = f"{DOMAIN}_{entry.entry_id}"
    entry.runtime_data = TenDruhyData(client, webhook_id)

    async def handle_late_answer(hass: HomeAssistant, _id: str, request: web.Request) -> web.Response:
        """The server POSTs {answer, context: {satellite_id}} when a slow agent is done."""
        try:
            payload: dict[str, Any] = await request.json()
        except ValueError:
            return web.Response(status=400)
        answer = (payload.get("answer") or "").strip()
        satellite = (payload.get("context") or {}).get("satellite_id")
        if not answer or not satellite:
            return web.Response(status=204)
        service = "start_conversation" if answer.endswith("?") else "announce"
        data = {"entity_id": satellite, "preannounce": False}
        data["start_message" if service == "start_conversation" else "message"] = answer
        hass.async_create_task(hass.services.async_call("assist_satellite", service, data, blocking=False))
        return web.Response(status=200)

    webhook.async_register(hass, DOMAIN, "Ten druhý late answers", webhook_id, handle_late_answer, local_only=False)
    entry.async_on_unload(lambda: webhook.async_unregister(hass, webhook_id))

    async def svc_notify(call: ServiceCall) -> ServiceResponse:
        try:
            return await client.notify(dict(call.data))
        except TenDruhyError as err:
            raise vol.Invalid(str(err)) from err

    async def svc_announce(call: ServiceCall) -> ServiceResponse:
        body = {"event": call.data["event"], "mode": call.data["mode"]}
        if "context" in call.data:
            body["context"] = call.data["context"]
        if "language" in call.data:
            body["lang"] = call.data["language"]
        result = await client.announce(body)
        satellites = call.data.get("satellite")
        if satellites:
            await hass.services.async_call(
                "assist_satellite", "announce",
                {"entity_id": satellites, "message": result.get("text", call.data["event"]), "preannounce": False},
                blocking=False,
            )
        return result

    if not hass.services.has_service(DOMAIN, "notify"):
        hass.services.async_register(DOMAIN, "notify", svc_notify, NOTIFY_SCHEMA, supports_response=SupportsResponse.OPTIONAL)
        hass.services.async_register(DOMAIN, "announce", svc_announce, ANNOUNCE_SCHEMA, supports_response=SupportsResponse.OPTIONAL)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
