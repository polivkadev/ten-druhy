# Nastavení přes Claude Code

Ten druhý je zároveň MCP server. Připoj k němu Claude Code (nebo jiného agenta, který umí MCP) a nech ho nastavit všechno s tebou: zapnout moduly, připojit modely a Home Assistant, napsat pravidla, vyzkoušet je, mluvit s asistentem a číst, co se dělo za každou odpovědí.

## Připojení

1. V aplikaci otevři **Lidé a klíče** → **Nastavit přes Claude Code** → **Vytvořit klíč**. Je to admin klíč a ukáže se jen jednou.
2. Spusť příkaz, který se ukáže:

```sh
claude mcp add --transport http ten-druhy https://tvuj.server/v1/mcp --header "Authorization: Bearer td_…"
```

3. Spusť Claude Code a požádej ho třeba: *„Nastav Toho druhého pro můj dům: Gemini jako rychlého agenta, Home Assistant na http://homeassistant.local:8123 a všechno o poznámkách ať jde na Claude Code.“*

Za přihlašovací proxy musí být `/v1/*` dostupné bez přihlášení (stroje tam používají klíče); MCP server je `/v1/mcp`.

## Co umí

| Nástroj | Co dělá |
|---|---|
| `ten_druhy_status` | Stav nastavení: moduly (zapnuté, vypnuté, chtějí nastavit, nenačtené pluginy), agenti, pravidla, kanály, dnešní dotazy a chyby. |
| `docs_list`, `docs_read` | Tahle dokumentace. |
| `modules_list`, `module_enable`, `module_configure` | Všechny moduly s vysvětleným nastavením; zapnout a vypnout; nastavit hodnoty a ostatní i uložená tajemství nechat. |
| `settings_get`, `settings_set` | Jakékoli nastavení: agenti, pravidla, osobnost, kanály, styly hlášení. |
| `router_test` | Který agent by odpověděl na větu a proč. |
| `ask`, `turns_recent`, `turn_trace` | Poslat skutečný dotaz; poslední dotazy; každý krok jednoho z nich (pravidlo, volání modelu, nástroje). |
| `tools_list`, `custom_tool_test` | Všechny nástroje agentů; vyzkoušet vlastní nástroj před uložením. |
| `channels_list`, `notifications_status`, `house_plan_get`, `house_plan_set` | Kanály, upozornění, plán domu. |
| `users_list`, `user_set`, `channel_key_create` | Lidé a klíče pro jeden kanál (např. hlas z Home Assistantu). |
| `message_person`, `ask_person`, `get_answer` | Napsat člověku na WhatsApp: zprávu, nebo otázku, jejíž odpověď se vrátí agentovi (odpoví na ni, nebo prostě napíše zpátky). Na chvíle, kdy agent čeká na tvoje rozhodnutí a ty nejsi u počítače. |
| `profile_export` | Celé nastavení jako JSON, bez tajných hodnot. |

Každý nástroj jde přes stejné API jako aplikace, s klíčem, kterým ses připojil. Tajné hodnoty se vrací skryté jako `"<secret>"`. Při připojení server agentovi řekne, jak na nastavení (nejdřív modely, pak dům, pak pravidla ověřená přes `router_test`) a že se má zeptat před vším, co něco v domě udělá.

## Dobré vědět

- `ask` běží doopravdy: „otevři garáž“ garáž otevře. Claude Code se nejdřív zeptá; nech ho.
- Moduly kanálů (WhatsApp, webhooky) se spouští se serverem: po zapnutí server restartuj.
- Až budeš hotový, klíč zruš v **Lidé a klíče**, nebo si ho nech na další změny.
