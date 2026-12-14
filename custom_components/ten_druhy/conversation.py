"""The conversation agent: every Assist turn goes to the Ten druhý server."""

from __future__ import annotations

import logging
from typing import Literal

from homeassistant.components import conversation
from homeassistant.components.webhook import async_generate_url
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import MATCH_ALL
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar, device_registry as dr, entity_registry as er, intent
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .api import TenDruhyError
from .const import CONF_CHANNEL, DEFAULT_CHANNEL, DOMAIN

_LOGGER = logging.getLogger(__name__)

SORRY = {"cs": "Promiň, teď se nemůžu spojit se svým mozkem.", "en": "Sorry, I can't reach my brain right now."}


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([TenDruhyAgent(entry)])


class TenDruhyAgent(conversation.ConversationEntity, conversation.AbstractConversationAgent):
    """Sends the text of each turn to Ten druhý and speaks its answer."""

    _attr_has_entity_name = True
    _attr_name = None
    _attr_supported_features = conversation.ConversationEntityFeature.CONTROL

    def __init__(self, entry: ConfigEntry) -> None:
        self.entry = entry
        self._attr_unique_id = entry.entry_id
        self._attr_device_info = dr.DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name="Ten druhý", manufacturer="Ten druhý")

    @property
    def supported_languages(self) -> list[str] | Literal["*"]:
        return MATCH_ALL

    def _area_of(self, user_input: conversation.ConversationInput) -> str | None:
        """The room the satellite (or device) is in, so 'turn on the light' can mean this room."""
        ent_reg, dev_reg, area_reg = er.async_get(self.hass), dr.async_get(self.hass), ar.async_get(self.hass)
        area_id = None
        satellite = getattr(user_input, "satellite_id", None)
        if satellite and (ent := ent_reg.async_get(satellite)):
            area_id = ent.area_id or (dev_reg.async_get(ent.device_id).area_id if ent.device_id and dev_reg.async_get(ent.device_id) else None)
        if not area_id and user_input.device_id and (dev := dev_reg.async_get(user_input.device_id)):
            area_id = dev.area_id
        area = area_reg.async_get_area(area_id) if area_id else None
        return area.name if area else None

    async def async_process(self, user_input: conversation.ConversationInput) -> conversation.ConversationResult:
        data = self.entry.runtime_data
        lang = (user_input.language or "en").split("-")[0]
        satellite = getattr(user_input, "satellite_id", None)
        conversation_id = user_input.conversation_id or satellite or user_input.device_id or "default"
        context = {k: v for k, v in {
            "satellite_id": satellite, "device_id": user_input.device_id, "room": self._area_of(user_input),
        }.items() if v}
        body = {
            "channel": self.entry.options.get(CONF_CHANNEL, DEFAULT_CHANNEL),
            "text": user_input.text,
            "session": conversation_id,
            "lang": lang,
            "context": context,
        }
        try:
            body["callback"] = async_generate_url(self.hass, data.webhook_id, allow_internal=True, allow_ip=True, prefer_external=False)
        except Exception:  # noqa: BLE001 - no URL configured; late answers then stay on the server
            pass

        response = intent.IntentResponse(language=user_input.language)
        continue_conversation = False
        try:
            result = await data.client.turn(body)
            answer = result.get("answer") or ""
            if result.get("status") == "pending" and not answer:
                answer = "Moment." if lang == "cs" else "One moment."
            response.async_set_speech(answer)
            continue_conversation = bool(result.get("confirmation")) or answer.rstrip().endswith("?")
        except TenDruhyError as err:
            _LOGGER.warning("Ten druhý turn failed: %s", err)
            response.async_set_error(intent.IntentResponseErrorCode.UNKNOWN, SORRY.get(lang, SORRY["en"]))

        try:
            return conversation.ConversationResult(response=response, conversation_id=conversation_id, continue_conversation=continue_conversation)
        except TypeError:  # Home Assistant before 2025.4 has no continue_conversation
            return conversation.ConversationResult(response=response, conversation_id=conversation_id)
