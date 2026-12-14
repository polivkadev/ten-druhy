# Design

Ten druhý is one API that every way of talking to your home goes through. Behind it, a router chooses an agent, the agent uses tools from a shared library, and the answer goes back through the channel the request came from. Everything except the small core is a module.

```
 voice satellite · WhatsApp · house map · phone call · automations
                         │  POST /v1/turn
              ┌──────────▼───────────┐
              │        core          │  users, keys, sessions, settings, traces
              │  router (rules)      │  channel · user · keywords · time · intent
              │  personas            │  character + per-channel style
              │  tool registry (MCP) │  read · write · needs-confirmation
              └────┬───────────┬─────┘
             fast agent    deep agent       … any number, any provider
             (~1 s)        (5–30 s, async)
```

## Core

The core is what must exist for anything else to run, and nothing more:

- **`POST /v1/turn`:** channel, user, session, text (or audio), and channel context (e.g. "spoken in the office"). It returns the answer, or `pending` plus a delivery promise for slow agents.
- **Users and API keys:** a key per channel adapter; users come from the adapter (phone number, login) or the key.
- **Sessions:** per channel and conversation, with an idle timeout.
- **Router:** ordered rules, first match wins. Rules can match on channel, user, keywords or regex, time, and an intent label. The default goes to a fast agent, which can escalate with a `handoff` tool. Voice doesn't wait for an extra classifier call.
- **Agents:** provider + model, prompt layers, allowed tools, latency budget, memory policy.
- **Tool registry:** tools from modules and plugins, exposed to agents over MCP or as function calls. Each tool declares whether it reads, writes, or needs confirmation.
- **Confirmations:** a needs-confirmation tool creates a pending action; only the next explicit "yes" in the same session runs it.
- **Traces:** every turn records the rule hit, agent, tool calls, timings, tokens and cost.
- **Settings:** stored in SQLite, edited in the admin UI, exported and imported as a profile file.

## Modules

| Kind | Examples |
|---|---|
| Channels | Home Assistant voice (a conversation integration installed from HACS), WhatsApp, web ask box, announce API (automations, phone calls), later phone apps, Telegram, Matrix |
| Providers | Gemini, Anthropic, OpenAI-compatible (incl. local models), Claude Code, other agent runtimes |
| Tools | Home Assistant, calendars (CalDAV, ICS, Google), weather, notes (Markdown folder; Obsidian extras optional), reminders, mail, documents, printing, any external MCP server |
| Personas | a neutral default; your own characters with per-channel style blocks |
| House map | floor plan + rooms mapped to Home Assistant areas, live state and controls, skins |
| Notifications | rules: event → message, LED colour, where to say it (room, watch, phone), quiet hours, what clears it; Home Assistant executes them |

A **plugin** is a module that isn't in this repo: a folder or package that adds tools, a channel, a provider, UI pages or data. Private things, like a persona or a knowledge base, are plugins in your own config.

## Rules for the code

- Nothing about one particular home lives in the code: entity ids, room names, languages, prompts, colours and phone numbers are all settings.
- Every module works without the others, and says clearly when what it needs isn't configured.
- The app runs in a demo mode with a sample house and fake sensors, so it can be tried without Home Assistant.
- UI and spoken text are translatable (Czech and English first).
- No secrets or personal data in git. A secret scan runs on every push.

## Tech

TypeScript on Bun, one container, SQLite. The admin UI is served by the same process. The Home Assistant side is a small custom integration that posts each conversation turn to `/v1/turn`, so HA keeps its own speech-to-text, text-to-speech and local commands.
