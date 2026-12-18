# Moduly a pluginy

Jádro Toho druhého jen směruje dotazy, spouští agenty a vede záznamy. Všechno ostatní je **modul**: poskytovatelé modelů, Home Assistant, kanály, nástroje, řeč, mapa domu. Moduly zapínáš a nastavuješ v aplikaci v **Moduly**. U každého je vidět, co dělá, co potřebuje a jestli je připravený.

## Vestavěné moduly

| Modul | K čemu je |
|---|---|
| Gemini, Anthropic, OpenAI-kompatibilní | Modely pro agenty. |
| Claude Code | Claude Code jako agent (funguje s předplatným Claude). Viz [Důkladný agent](deep-agent.md). |
| Home Assistant | Najde, přečte a ovládá zařízení; HA skripty, které vrací data. |
| Upozornění | Světelný kroužek, hlášení, notifikace, tiché hodiny; spouštěče z Home Assistantu. |
| Mapa domu | Živá mapa domu, úvodní stránka aplikace. S robotickým vysavačem v plánu (`ROBOT`) přidá nástroje `vacuum_clean` (místnosti tak, jak je člověk řekne, podle patra, jehož mapu má robot načtenou) a `vacuum_dock` (mytí mopů, pauza, návrat do doku). |
| Vlastní endpointy | Webhooky pro jakoukoli službu (Twilio, WhatsApp Cloud API, zkratky). Viz [Kanály](channels.md). |
| WhatsApp | WhatsApp přes propojené zařízení. |
| Vlastní nástroje | Nástroje bez programování a MCP servery. |
| Připomínky | Připomínky a opakované úkoly pro všechny kanály. |
| Řeč (Hlas) | Převod textu na řeč a zpět přes server Hlas. |
| Hledání na webu | `web_search` (odpověď z webu i se zdroji: Gemini s Google Search, Brave nebo SearXNG) a `web_fetch` (jedna stránka jako text; adresy z domácí sítě jen když to povolíš). |
| Homelab | Pevné kontroly jen pro čtení (web, porty, disk, Docker, stavy v Home Assistantu) každých pár minut; `homelab_status`; zpráva na WhatsApp, když se něco rozbije nebo vrátí. |
| Balíky | E-maily o zásilkách (přes jakýkoli poštovní nástroj) → seznam balíků (`packages_list`), očekávané doručení v kalendáři, zpráva na WhatsApp, když balík čeká na vyzvednutí. |
| Školní jídelna | Jídelníček ze Strava.cz (`school_lunch`): jídla po dnech, co je objednané, alergeny. |
| Škola OnLine | Škola OnLine rodiče (`school_online`): zprávy ze školy, úkoly, hodnocení, platby, rozvrh. Každých 30 min kontroluje novinky a pošle je na WhatsApp (zprávy ze školy shrne agent). Plní denní panel na mapě a přehled Škola. |
| Hodiny | Aktuální datum a čas. |
| Ukázkový dům, ukázkový model | Na vyzkoušení. |

## Pluginy: tvoje vlastní moduly

Plugin je složka s `index.ts` (nebo `index.js`), která jako výchozí export vrací modul. Dej ji do složky pluginů (`TD_PLUGINS_DIR`, v Dockeru `/plugins`) a restartuj server. Aplikace ho ukáže v **Tvoje pluginy** i se složkou, takže je vždycky jasné, co je tvůj kód a co je Ten druhý. Plugin, který se nenačte, se přeskočí a ukáže se tam i s chybou; server běží dál.

Pluginy se hodí na to, co je specifické pro tvůj dům: soukromá znalostní báze, staré API, které nějaké zařízení pořád volá, zvláštní integrace. Do repozitáře Toho druhého nepatří.

```ts
// plugins/greeter/index.ts
import type { Module } from "ten-druhy/core/src/types.ts";

export default {
  id: "greeter",
  name: "Pozdrav",
  description: "Pozdraví.",
  category: "tools",
  help: "Ukázkový plugin s jedním nástrojem.",
  settings: { name: { label: "Koho pozdravit", type: "string", default: "světe", help: "Objeví se v pozdravu." } },
  tools: (config) => [{
    name: "greet", description: "Pozdrav někoho.", kind: "read",
    parameters: { type: "object", properties: {} },
    run: async () => `Ahoj, ${config.name}!`,
  }],
} satisfies Module;
```

## Co může modul přidat

| Část | Co dělá |
|---|---|
| `settings` | Pole v aplikaci. `type` je string, number, boolean nebo json; `secret` hodnotu skryje a vynechá ze zálohy; `required` označí, co se musí vyplnit; `env` určí proměnnou prostředí, která ho vyplní; `help` ho vysvětlí. |
| `tools(config)` | Nástroje pro agenty: `read` (jen čte), `write` (mění věci) nebo `confirm` (nejdřív se zeptá). Nástroj `confirm` se spustí až po „ano“; dej mu `summarize()` s otázkou. |
| `providers` | Poskytovatelé modelů pro agenty. |
| `context()` | Řádek přidaný do zadání každého agenta (např. „kdo je doma“). |
| `routes` | HTTP adresy pod `/v1/m/<modul>/…` (nebo absolutní cesta začínající `//`) s přístupem `admin`, `channel` nebo `public`. |
| `webApp` | Celá webová aplikace s vlastní serverovou logikou a WebSocketem, pod cestou i na vlastních adresách. Takhle funguje mapa domu. |
| `init(app)` | Spustí se jednou při startu: uloží si odkaz na aplikaci, spustí časovače, poslouchá pozdní odpovědi (`app.engine.listeners`). |
| `category`, `help`, `docs` | Kde se v aplikaci ukáže, krátké vysvětlení a stránka v `docs/`. |

Zapnutí a vypnutí platí hned pro nástroje a poskytovatele; kanály a webové aplikace, které si v `init` otevírají spojení, potřebují restart.
