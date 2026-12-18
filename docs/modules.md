# Modules and plugins

The core of Ten druhý only routes requests, runs agents and keeps records. Everything else is a **module**: model providers, Home Assistant, channels, tools, speech, the house map. You switch modules on and set them up in the admin under **Modules**. Each one says what it does, what it needs, and whether it's ready.

## Built-in modules

| Module | What it's for |
|---|---|
| Gemini, Anthropic, OpenAI-compatible | Models for the agents. |
| Claude Code | Claude Code as an agent (works with a Claude subscription). See [The deep agent](deep-agent.md). |
| Home Assistant | Find, read and control devices; HA scripts that return data; `calendar_add` (events in the calendar you set, only there). |
| Notifications | Light ring, announcements, pushes, quiet hours; triggered from HA. |
| House map | The live map of your home, the front page of the app. With a robot vacuum in the plan (`ROBOT`) it adds `vacuum_clean` (rooms as people name them, matched on the floor whose map is loaded) and `vacuum_dock` (wash mops, pause, go home). |
| Custom endpoints | Webhooks for any service (Twilio, WhatsApp Cloud API, shortcuts). See [Channels](channels.md). |
| WhatsApp | WhatsApp through a linked device. |
| Custom tools | Tools you build without code, and MCP servers. |
| Reminders | Reminders and repeating tasks for every channel. |
| Speech (Hlas) | Text-to-speech and speech-to-text through a Hlas server. |
| Web search | `web_search` (an answer from the web with sources: Gemini with Google Search, Brave or SearXNG) and `web_fetch` (one page as text; addresses inside your network refused unless allowed). |
| Homelab | Fixed read-only checks (web, ports, disk, Docker, Home Assistant states) every few minutes; `homelab_status`; WhatsApp alerts when something breaks or comes back. |
| Packages | Shipping e-mails (through any mail tool) → a list of packages (`packages_list`), expected deliveries in a calendar, a WhatsApp message when one is ready for pickup. |
| School lunch | The Strava.cz canteen menu (`school_lunch`): meals by day, what's ordered, allergens. |
| Škola OnLine | A parent's Škola OnLine (`school_online`): messages from school, homework, marks, payments, timetable. Checks every 30 min and tells a person on WhatsApp about anything new (school messages summed up by the agent). Feeds the map's day panel and the School dashboard. |
| Clock | The current date and time. |
| Demo house, Demo model | For trying the app. |

## Plugins: your own modules

A plugin is a folder with an `index.ts` (or `index.js`) that default-exports a module. Put it in the plugins folder (`TD_PLUGINS_DIR`, `/plugins` in Docker) and restart. The admin lists it under **Your plugins**, with its folder, so you can always tell your own code from Ten druhý's. A plugin that fails to load is skipped and shown there with its error; the server keeps running.

Use plugins for what's specific to your home: a private knowledge base, an old API a device still calls, a special integration. Keep them out of the Ten druhý repository.

```ts
// plugins/greeter/index.ts
import type { Module } from "ten-druhy/core/src/types.ts";

export default {
  id: "greeter",
  name: "Greeter",
  description: "Says hello.",
  category: "tools",
  help: "An example plugin with one tool.",
  settings: { name: { label: "Who to greet", type: "string", default: "world", help: "Shown in the greeting." } },
  tools: (config) => [{
    name: "greet", description: "Say hello to someone.", kind: "read",
    parameters: { type: "object", properties: {} },
    run: async () => `Hello, ${config.name}!`,
  }],
} satisfies Module;
```

## What a module can add

| Part | What it does |
|---|---|
| `settings` | Fields shown in the admin. `type` is string, number, boolean or json; `secret` hides the value and leaves it out of exports; `required` marks what must be filled in; `env` names an environment variable that fills it; `help` explains it. |
| `tools(config)` | Tools for the agents, each `read`, `write` or `confirm`. A `confirm` tool runs only after the user says "yes"; give it `summarize()` for the question. |
| `providers` | Model providers that agents can use. |
| `context()` | A line added to every agent's prompt (e.g. "who is home"). |
| `routes` | HTTP endpoints under `/v1/m/<module>/…` (or an absolute path starting with `//`), with `admin`, `channel` or `public` access. |
| `webApp` | A whole web app with its own server logic and WebSocket, mounted under a path and on its own hostnames. The house map is one. |
| `init(app)` | Runs once at start: keep a reference to the app, start timers, listen for late answers (`app.engine.listeners`). |
| `category`, `help`, `docs` | Where it's listed in the admin, a short explanation, and a page in `docs/`. |

Changes to `enabled` take effect at once for tools and providers; channels and web apps that start connections in `init` need a restart.
