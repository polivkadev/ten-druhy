# Důkladný agent: Claude Code

Modul `claude-code` spouští příkaz `claude` (Claude Code, funguje s předplatným Claude) jako poskytovatele agenta. Hodí se na pomalého, důkladného agenta: poznámky, poštu, dokumenty, hledání.

- **Nástroje.** Pro každý běh server spustí malý MCP endpoint na `127.0.0.1` s tajnou adresou a předá ho přes `--mcp-config --strict-mcp-config`. Claude Code vidí přesně ty nástroje Toho druhého, které agent smí používat. Volání jdou přes jádro, takže seznam povolených nástrojů, **potvrzení** (odeslání, tisk… čekají na „ano“) a **průběh** fungují jako u každého jiného agenta.
- **Jeho vlastní nástroje** (soubory, shell, web) jsou ve výchozím stavu vypnuté. Povol jen některé, např. `allowedTools: ["Read", "Grep", "Glob", "Edit"]` s `cwd` nastaveným na složku s poznámkami. `Bash`, `WebFetch`, `WebSearch` a `Task` jsou zakázané, dokud nezměníš `disallowedTools`.
- **Paměť.** Každá konverzace Toho druhého si drží svou relaci Claude Code (`--resume`); zastaralá se zahodí sama.
- **Později.** Nastav agentovi „Odpovídá: později“ (`mode: "async"`): `/v1/turn` odpoví hned a výsledek přijde kanálem (webhook, integrace Home Assistantu, WhatsApp), až bude hotový. Rychlý agent mu může dotaz předat nástrojem `handoff`.

```json
{ "id": "deep", "name": "Deep", "provider": "claude-code", "model": "sonnet", "tools": ["*"],
  "mode": "async", "memory": "session", "maxSteps": 1, "timeoutMs": 300000 }
```

Nastavení modulu: `bin` (výchozí `claude`, proměnná `TD_CLAUDE_BIN`), `cwd`, `allowedTools`, `disallowedTools`, `permissionMode`, `resume`, `env`.
