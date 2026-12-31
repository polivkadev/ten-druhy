# Ten druhý

**One brain for your home assistant.** Ten druhý ("the other one") is an open-source framework that sits between the ways you talk to your house (a voice speaker, WhatsApp, a web page, a phone call) and the AI models and tools that answer. Every request goes to one API; a router decides whether a fast model answers in a second or a slower, deeper agent takes over; and every part is a module you switch on, configure in a web UI, or replace with your own plugin.

> **Status: early.** The design is written and the first pieces are being built. What you can use today: the **"Hej Druhý" wake word** ([`wakeword/`](wakeword/)) and the **Echo Dot setup guide** ([`docs/echo-dot.md`](docs/echo-dot.md)). Website: **[druhy.polivka.dev](https://druhy.polivka.dev)**.

## Ideas

- **One brain, many ways in.** A voice satellite, WhatsApp, a house map, a phone call and home automations all call the same `/v1/turn` API, with sessions kept per channel.
- **Fast or deep, by rules.** A fast agent (e.g. Gemini Flash-Lite) answers house questions in about a second. A deep agent (e.g. Claude Code with your notes, mail and documents) takes over when needed, and its answer comes back through the same channel when it's ready. Routing rules are editable, and every decision is traced.
- **Any model, any runtime.** Agents can run on an API (Gemini, Anthropic, OpenAI-compatible, local models) or an agentic runtime (Claude Code, agent SDKs). Each agent has its own prompt layers, tools and latency budget.
- **A tool library.** Home Assistant, calendars, weather, notes (any Markdown folder; Obsidian as an option), reminders, mail, documents, printing. They're shared by all agents over MCP, each marked read, write or needs-confirmation.
- **Confirmations.** Anything that sends, prints or publishes waits for an explicit "yes".
- **Personas.** The character is configuration: a neutral default ships with the app, and you can write your own (ours is private).
- **A house map.** A live floor plan of your home with controls, presence and notifications, in more than one skin.
- **Nothing is required.** Only WhatsApp + Claude? Only Home Assistant voice + Gemini? Only the map? All of these are valid setups. Your own configuration lives outside this repo, as a profile you can export.

## Run it

```sh
cd core && bun install
TD_DEMO=1 bun src/cli.ts "turn on the kitchen light"     # ask in-process: demo house + offline demo model
TD_DEMO=1 bun src/index.ts                                # API on :8787; the first start prints an admin key
```

With `GEMINI_API_KEY` and/or `ANTHROPIC_API_KEY` set on the first start, the fast and deep agents use real models. Docker: `docker compose up -d` (see `docker-compose.yml`). Start with [`docs/getting-started.md`](docs/getting-started.md), or let Claude Code set it up for you through the built-in MCP server ([`docs/claude-code.md`](docs/claude-code.md)); the API is in [`docs/api.md`](docs/api.md), modules and plugins in [`docs/modules.md`](docs/modules.md).

## Roadmap

The next stage (phone and watch apps, routines, budgets, approvals, a new web app) is planned in [`docs/roadmap.md`](docs/roadmap.md).

1. Core: `/v1/turn`, users and keys, sessions, router, agents, traces, settings, demo mode.
2. Home Assistant: conversation integration (installable from HACS), house tools, notifications owned by the app and executed by HA.
3. Deep agent: Claude Code runner, async answers, confirmations.
4. Channels: WhatsApp, announcements (automations, phone calls).
5. Admin UI: agents, tools, rules (with a "which rule fires?" tester), personas, users, traces, notifications.
6. House map: upload a floor plan, draw rooms, place devices; skins; an ask box (text and microphone).
7. Phone apps for iOS (App Store) and Android (Google Play).
8. Wake word: try "Hej Druhý" in the browser before installing it; more training rounds with your recordings.

## Repository

| Path | What |
|---|---|
| [`core/`](core/) | the API server: router, agents, tools, sessions, traces, settings |
| [`docs/design.md`](docs/design.md) | the architecture |
| [`docs/echo-dot.md`](docs/echo-dot.md) | turning an Echo Dot 2nd gen into a local voice satellite |
| [`wakeword/`](wakeword/) | the "Hej Druhý" wake word model |
| [`site/`](site/) | the website (Cloudflare Worker) |

## Licence

Code: [AGPL-3.0](LICENSE). The wake word model: CC BY 4.0 (see [`wakeword/README.md`](wakeword/README.md)).

Made by [Pavel Polívka](https://polivka.dev) for his family's house. The name comes from a character in Jiří Kulhánek's novels. This project isn't affiliated with the author, and it ships no text from the books.
