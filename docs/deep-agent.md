# The deep agent: Claude Code

The `claude-code` module runs the `claude` CLI (Claude Code, which works with a Claude subscription) as an agent provider. Use it for the slow, thorough agent: notes, mail, documents, research.

- **Tools.** For each run the server starts a small MCP endpoint on `127.0.0.1` with a secret URL and passes it with `--mcp-config --strict-mcp-config`. Claude Code sees exactly the Ten druhý tools the agent is allowed to use. Calls go through the engine, so the allow list, **confirmations** (sending, printing… wait for "yes") and the **trace** work as with any other agent.
- **Its own tools** (files, shell, web) are off by default. Allow some per setup, e.g. `allowedTools: ["Read", "Grep", "Glob", "Edit"]` with `cwd` set to your notes folder. `Bash`, `WebFetch`, `WebSearch` and `Task` are disallowed unless you change `disallowedTools`.
- **Memory.** Each Ten druhý session keeps its Claude Code session (`--resume`); a stale one is dropped automatically.
- **Async.** Give the agent `mode: "async"`: `/v1/turn` answers at once, and the result arrives through the channel (webhook, the HA integration, WhatsApp) when it's ready. A fast agent can hand over with its `handoff` tool.

```json
{ "id": "deep", "name": "Deep", "provider": "claude-code", "model": "sonnet", "tools": ["*"],
  "mode": "async", "memory": "session", "maxSteps": 1, "timeoutMs": 300000 }
```

Settings of the module: `bin` (default `claude`, env `TD_CLAUDE_BIN`), `cwd`, `allowedTools`, `disallowedTools`, `permissionMode`, `resume`, `env`.
