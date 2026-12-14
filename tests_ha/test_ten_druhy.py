"""The integration against real Home Assistant code, with a fake Ten druhý server."""
from homeassistant.components import conversation
from homeassistant.core import HomeAssistant, Context
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.ten_druhy.const import DOMAIN

URL = "http://td.local"


async def test_turn_and_notify(hass: HomeAssistant, aioclient_mock):
    aioclient_mock.post(f"{URL}/v1/turn", json={"turnId": "t1", "sessionId": "voice:x", "status": "done",
                                                 "answer": "Mám poslat Samovi zprávu?", "confirmation": {"id": "p", "summary": "x"}})
    aioclient_mock.post(f"{URL}/v1/notifications", json={"active": [{"kind": "washer"}]})
    assert await async_setup_component(hass, "homeassistant", {})
    assert await async_setup_component(hass, "conversation", {})
    entry = MockConfigEntry(domain=DOMAIN, data={"url": URL, "api_key": "td_x"})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    agent_id = next(s.entity_id for s in hass.states.async_all("conversation") if "ten" in s.entity_id)
    result = await conversation.async_converse(hass, "pošli Samovi zprávu", None, Context(), language="cs", agent_id=agent_id)
    assert result.response.speech["plain"]["speech"] == "Mám poslat Samovi zprávu?"
    assert result.continue_conversation is True
    sent = aioclient_mock.mock_calls[0][2]
    assert sent["text"] == "pošli Samovi zprávu" and sent["channel"] == "voice" and sent["lang"] == "cs"

    res = await hass.services.async_call(DOMAIN, "notify", {"kind": "washer"}, blocking=True, return_response=True)
    assert res["active"][0]["kind"] == "washer"


async def test_unreachable_server_says_sorry(hass: HomeAssistant, aioclient_mock):
    import aiohttp
    aioclient_mock.post(f"{URL}/v1/turn", exc=aiohttp.ClientError("down"))
    assert await async_setup_component(hass, "homeassistant", {})
    assert await async_setup_component(hass, "conversation", {})
    entry = MockConfigEntry(domain=DOMAIN, data={"url": URL, "api_key": "td_x"})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    agent_id = next(s.entity_id for s in hass.states.async_all("conversation") if "ten" in s.entity_id)
    result = await conversation.async_converse(hass, "hello", None, Context(), language="en", agent_id=agent_id)
    assert "can't reach" in result.response.speech["plain"]["speech"]
