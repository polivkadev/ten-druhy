# Getting started

Ten druhý is one brain for your home assistant. Everything that talks to your house (a voice speaker, WhatsApp, a phone call, the house map) sends its requests to one server. The server picks an agent, the agent uses tools, and the answer goes back the way the request came.

## Run it

```sh
cd core && bun install
TD_DEMO=1 bun src/index.ts
```

The first start prints an admin key. Open `http://localhost:8787/admin/`, paste the key, and you're in. Demo mode has a pretend house and an offline pretend model, so you can try everything without Home Assistant or an API key. Ask it "turn on the kitchen light" in the chat bubble (bottom right).

With Docker: `docker compose up -d`, then read the key with `docker compose logs`.

## Or let Claude Code do it

Ten druhý is an MCP server too: connect Claude Code and ask it to set things up with you. See [Set it up with Claude Code](claude-code.md).

## Make it yours

1. **Give it a model.** Modules → Models: turn on Gemini, Anthropic, an OpenAI-compatible server or Claude Code and add its key. Then on **Agents** set the fast agent to that provider and model.
2. **Connect your house.** Modules → Home: turn on Home Assistant with its URL and a long-lived access token. Turn the demo modules off.
3. **Talk to it.** Install the Home Assistant integration (see [Home Assistant](home-assistant.md)) and pick Ten druhý as the conversation agent of your voice pipeline. Or add a channel: [Channels](channels.md).
4. **Decide who answers what.** Agents and Who answers: a fast agent for the house, a slower deep agent for notes and mail. The rule tester shows which rule fires for a sentence.
5. **Give it a character.** Personality: the text every agent speaks with, plus a style per channel (short and spoken for voice, formatted for chat).

## The words used here

| Word | Meaning |
|---|---|
| Channel | Where a request comes from: `voice`, `whatsapp`, `map`, `phone`… Rules and persona styles use it. |
| Agent | A model with its own instructions, tools and time budget. |
| Rule (Who answers) | "Requests like this go to that agent." Checked from the top; the first match wins. |
| Tool | Something an agent can do: read a sensor, switch a light, send a mail. `read`, `write` or `confirm` (waits for "yes"). |
| Module | A piece you switch on: a model provider, Home Assistant, a channel, tools. |
| Plugin | Your own module, loaded from the plugins folder. See [Modules and plugins](modules.md). |
| Trace | The record of one request: which rule, which agent, which tools, how long. |

## Behind a login

Put the server behind a reverse proxy with a login (Authelia, Authentik, oauth2-proxy). Set `TD_PROXY_SECRET` on the server and have the proxy send it as the `X-TD-Proxy` header together with `Remote-User` and `Remote-Groups`. Members of `admins` then get the admin, members of `family` the house map, without API keys. Let `/v1/*` through without the login: machines (Home Assistant, webhooks) use API keys there.
