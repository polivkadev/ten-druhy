# Roadmap: apps, watches and a better core

This is the plan for the next stage: phone apps (Android, iOS), watch apps (Wear OS, watchOS), and a core and web apps that hold up when a whole household relies on them. Some ideas are borrowed from [Paperclip](https://github.com/paperclipai/paperclip), an open-source control plane for teams of AI agents: durable tasks and runs, a wakeup queue, budgets, approvals, an append-only activity log and pluggable agent harnesses. Ten druhý is a home assistant rather than a company of agents, so we take the mechanics and leave the org chart.

## Where we are

- **One process:** Bun, SQLite, `POST /v1/turn`, a rules router, fast and deep agents, modules and plugins, traces.
- **Two web apps:** the admin (plain JS) and the house map (an SVG floor plan with a live WebSocket feed and a "today" panel).
- **Ways in:** Home Assistant voice, WhatsApp, the map, phone-call announcements, webhooks.

What broke in real use, and what the plan fixes:

| Problem | Fix (phase) |
|---|---|
| A model provider ran out of prepaid credit and the fast agent stopped answering. Nobody knew until someone talked to it. | Budgets and provider fallback (1) |
| The deep agent's login expired. For four days, a scheduled task sent the user "sorry, that failed" instead of one alert to the admin. | Health checks and alerts (1) |
| Every timed feature has its own timer (reminders, the bell, the morning chores message, notifications), each with its own rules for restarts and missed runs. | One routines engine (2) |
| A family member who shouldn't reach the deep agent's notes and mail needed a hand-made agent copy and a routing rule. | Roles and scopes per user (1) |
| Confirmations exist only inside one chat session. | Approvals inbox, on any device (2) |
| The apps can't log in: access goes through the reverse proxy's login page or admin keys. | Device pairing and per-user tokens (1) |

## Decisions (2027-01-01)

- **Android first, iOS later.** The Apple Developer account waits until the Android app works. Until then, iPhones and iPads use the family web app (PWA). It installs to the home screen and gets web push (iOS 16.4+), so it works without the account.
- **Devices in the house:** an Android phone and a Wear OS watch (admin), an iPhone and an Apple Watch (the other adult), an iPad. So both watch apps are worth building; watchOS comes with iOS.
- **Access from outside:** the public URL with a revocable token per paired device. The web UIs stay behind the reverse-proxy login.
- **System messages:** push first, WhatsApp as the fallback when a person has no paired device. WhatsApp stays for conversation.

## Phase 1: foundations

**Status (2027-01-01):** roles and scopes, device pairing, the client API (`/v1/me…`, `/v1/events`), push (Expo and web push), health alerts and the family web app (`/app/`) are in. Still open: an OpenAPI spec with a generated client, speech in and out, budgets and provider fallback. The phone app (`app/`) has pairing, today, chat and push registration; it needs an Expo account and Firebase for its first build.

The goal is a core the apps can rely on.

- **Users, roles, scopes.** Roles (admin, adult, child, guest) and per-user tool scopes ("may use: house, chores, reminders; may not: notes, mail, packages"). An agent's tools are intersected with the user's scope at run time, so one fast agent serves everyone safely and handoff to the deep agent is a permission.
- **Device pairing.** The admin shows a QR code for a person; scanning it in the app gives that device a revocable token tied to the user. The `/v1/*` client endpoints accept device tokens directly, so the reverse-proxy login stays in front of the web UIs only. Tokens are listed and revocable in the admin.
- **A client API for apps,** written down as an OpenAPI spec, with a generated TypeScript client:
  - `POST /v1/turn` with streamed answers (SSE), audio in (server-side speech-to-text) and optional audio out;
  - `GET /v1/me/today`: the "today" facts the map shows (events, chores, notices, packages, lunch);
  - chores, reminders, notices: list, mark done, clear;
  - `GET /v1/events` (SSE): live house state and notices for the signed-in user.
- **Push notifications.** A `push` module that sends to registered devices (Expo push service, which wraps FCM and APNs). Notifications gain "where to send it": speaker, push, WhatsApp, watch. Push becomes the default for system messages; WhatsApp stays for conversation.
- **Health and alerts.** A periodic check of every provider and channel: auth valid, credit left, WhatsApp connected, Home Assistant reachable. A failure alerts the admin once (push or WhatsApp), shows on the admin dashboard, and clears when fixed. A scheduled task never sends a bare "that failed" to a user; it reports what broke to the admin.
- **Budgets and fallback.** Token and cost accounting per agent, user, channel and routine (traces already record usage). Soft warning at 80% of a monthly budget, hard stop at 100%. Each agent gets an ordered list of providers, so when one answers 402, 401 or 5xx the next one answers instead (e.g. Gemini → Anthropic Haiku).

## Phase 2: routines, tasks and the activity log (from Paperclip)

The goal is one engine for everything that happens later or on its own.

- **Tasks.** A durable record for work that outlives a turn: a deep-agent job, a reminder, a watcher, a chore instance, an approval. Fields: owner, assignee (an agent or a person), status, due, parent, comments, result. Today's async deep answers become tasks, and you can see them, cancel them and retry them.
- **Routines.** Triggers: cron, a one-off time, a Home Assistant state change ("when the washer finishes"), a webhook, a sheet change. Actions: say, push, run an agent, call a tool. Each run creates a task. This replaces reminders, the bell timers, the chores morning message and the notification rules' timing code, and makes "až se dopere pračka, řekni mi" possible.
- **Wakeup queue.** DB-backed, with coalescing, so two identical wakeups run once. Execution locks give one run per task at a time, which stops a deep agent from answering the same message twice. Missed runs after a restart follow a per-routine policy (run once, skip, or run if less than N minutes late).
- **Approvals inbox.** "Needs confirmation" tools create an approval. You can approve or deny it from the chat, the admin, the app (a push action) or the watch. Approvals expire.
- **Activity log.** Append-only: who changed which setting, which tool wrote what in the house, every approval and every routine run. It's shown in the admin and filterable by person, module and device.
- **Session resume.** The deep agent (Claude Code) resumes its own session per conversation instead of re-reading history each time. It's faster and cheaper.

## Phase 3: the web apps, redone

The goal is one modern front end for people and for the admin, shared with the phone apps where it makes sense.

- **Stack.** A TypeScript monorepo (`core/`, `web/`, `app/`, `packages/api-client`, `packages/ui`) with Vite and React for the web. The house map's SVG engine moves into a package used by the web app and embedded in the phone app.
- **Family web app (PWA):** Today, chat (text and microphone, streamed), map, chores with "done", reminders, approvals. It installs to a phone's home screen before the native apps exist.
- **Admin:**
  - dashboard: health, costs against budgets, recent runs, failing routines;
  - routines editor with a "run now" button and run history;
  - activity log;
  - agent and prompt studio: edit instructions, keep saved test inputs, compare answers between versions, restore an older version (like Paperclip's Skill Studio);
  - users with roles, scopes and devices (pairing QR);
  - settings with history and rollback.
- **Map editor:** draw rooms, place lights, screens and sensors by dragging; no JSON.

## Phase 4: phone apps (Android, iOS)

- **Stack.** Expo (React Native), one codebase for both platforms. Builds run in EAS, so no Mac is needed for building; the iOS app still needs an Apple Developer account.
- **Features:**
  - chat with voice (hold to talk) and streamed answers;
  - Today and chores, with tick-off;
  - push notifications with actions ("Přendáno" clears the washer notice; approve or deny);
  - the map (the shared SVG package in a WebView first, native later);
  - home-screen widgets (today, chores, one-tap scenes);
  - "share to Ten druhý" (send a photo, link or text to the deep agent);
  - Android quick-settings tile and assistant shortcut.
- **Distribution.** First privately: Android APK / internal testing, iOS TestFlight. Public store listings later, when the app works with the demo house so reviewers can try it.

## Phase 5: watches

- **Wear OS** (Kotlin, Compose for Wear OS). A tile with today's chores and notices, a complication, a push-to-talk "ask" button using the phone's connection, and notification actions (clear, approve).
- **watchOS** (SwiftUI, a companion target in the Expo project through a config plugin). The same three things: complication or Smart Stack widget, ask by voice, notification actions.
- Both talk to the same client API as the phones. Pairing goes through the phone app.

## Phase 6: harnesses and plugins (Paperclip's adapters)

- **Agent harness adapters.** Claude Code today. Codex, Gemini CLI and OpenCode follow the same interface: start, resume a session, stream events, report usage, stop. Each agent picks a model and a harness.
- **Skills.** A skill is a Markdown file plus optional tools, loaded into an agent at run time, so household know-how ("how we sort laundry", "where the spare keys are") is a skill instead of a giant prompt.
- **Out-of-process plugins** with declared capabilities (which tools, settings and data they may touch), so a third-party plugin can't read everything.
- **Recipes:** export and import a routine, tool or notification as JSON with its secrets stripped.

## Order and size

| Phase | Depends on | Rough size |
|---|---|---|
| 1 Foundations | — | 2–3 weeks |
| 2 Routines and tasks | 1 | 2–3 weeks |
| 3 Web apps | 1 (API), 2 (inbox, routines) | 3–4 weeks |
| 4 Phone apps | 1, the shared packages from 3 | 3–4 weeks |
| 5 Watches | 4 | 2 weeks |
| 6 Harnesses and plugins | 2 | ongoing |

Phases 3 and 4 can overlap once the API client package exists. The PWA from phase 3 is the stopgap phone app.
