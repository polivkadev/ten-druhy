# Set it up with Claude Code

Ten druhý is an MCP server too. Connect Claude Code (or any agent that speaks MCP) to it and let it do the setup with you: switch modules on, connect models and Home Assistant, write the routing rules, test them, talk to the assistant and read what happened behind each answer.

## Connect

1. In the app, open **People and keys** → **Set it up with Claude Code** → **Create a key**. It's an admin key, shown once.
2. Run the command it shows:

```sh
claude mcp add --transport http ten-druhy https://your.server/v1/mcp --header "Authorization: Bearer td_…"
```

3. Start Claude Code and ask it, for example: *"Set up Ten druhý for my house: Gemini for the fast agent, Home Assistant at http://homeassistant.local:8123, and route anything about notes to Claude Code."*

Behind a login proxy, `/v1/*` must be reachable without the login (machines use keys there); the MCP server is `/v1/mcp`.

## What it can do

| Tool | What it does |
|---|---|
| `ten_druhy_status` | The state of the setup: modules (on, off, needs setup, failed plugins), agents, rules, channels, today's requests and failures. |
| `docs_list`, `docs_read` | These docs. |
| `modules_list`, `module_enable`, `module_configure` | Every module with its settings explained; switch on and off; set settings while keeping the others and the stored secrets. |
| `settings_get`, `settings_set` | Any setting: agents, rules, personality, channels, announcement styles. |
| `router_test` | Which agent would answer a sentence, and why. |
| `ask`, `turns_recent`, `turn_trace` | Send a real request; read recent requests; see every step of one (rule, model calls, tool calls). |
| `tools_list`, `custom_tool_test` | Every tool the agents can use; try a custom tool before saving it. |
| `channels_list`, `notifications_status`, `house_plan_get`, `house_plan_set` | Channels, notifications, the house plan. |
| `users_list`, `user_set`, `channel_key_create` | People, and keys for one channel (e.g. Home Assistant voice). |
| `message_person`, `ask_person`, `get_answer` | Reach a person on WhatsApp: a message, or a question whose answer comes back to the agent (they reply to it, or just write back). For when the agent is blocked on your decision and you're away. |
| `profile_export` | The whole setup as JSON, without secrets. |

Every tool goes through the same API as the app, with the key you connected with. Secrets come back hidden as `"<secret>"`. When it connects, the server tells the agent how to approach a setup (models first, then the house, then rules checked with `router_test`) and to ask before anything that acts on the house.

## Good to know

- `ask` runs for real: "open the garage" opens the garage. Claude Code will ask you first; let it.
- Channel modules (WhatsApp, webhooks) start at server start: restart the server after enabling them.
- Revoke the key in **People and keys** when you're done, or keep it for the next change.
