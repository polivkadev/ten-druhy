# Návrh

Ten druhý je jedno API, přes které jde každý způsob, jak mluvit s domem. Za ním pravidla vyberou agenta, agent použije nástroje ze společné knihovny a odpověď se vrátí kanálem, kudy dotaz přišel. Kromě malého jádra je všechno modul.

```
 hlasový satelit · WhatsApp · mapa domu · telefonát · automatizace
                         │  POST /v1/turn
              ┌──────────▼───────────┐
              │        jádro         │  lidé, klíče, konverzace, nastavení, průběhy
              │  pravidla            │  kanál · člověk · slova · čas · záměr
              │  osobnost            │  povaha + styl podle kanálu
              │  nástroje (MCP)      │  čte · mění · ptá se
              └────┬───────────┬─────┘
          rychlý agent   důkladný agent     … kolik chceš, od kohokoli
             (~1 s)       (5–30 s, později)
```

## Jádro

Jádro je jen to, co musí existovat, aby mohlo běžet cokoli dalšího:

- **`POST /v1/turn`:** kanál, člověk, konverzace, text (nebo zvuk) a kontext kanálu (např. „řečeno v pracovně“). Vrátí odpověď, nebo `pending` a slib doručení u pomalých agentů.
- **Lidé a API klíče:** klíč pro každý kanál; člověk přijde z kanálu (telefonní číslo, přihlášení) nebo z klíče.
- **Konverzace:** podle kanálu a hovoru, s vypršením po nečinnosti.
- **Pravidla (Kdo odpovídá):** seřazená, vyhrává první, které sedí. Můžou se řídit kanálem, člověkem, slovy nebo regulárním výrazem, časem a záměrem. Výchozí je rychlý agent, který může dotaz předat nástrojem `handoff`. Hlas nečeká na další volání klasifikátoru.
- **Agenti:** poskytovatel + model, vrstvy zadání, povolené nástroje, časový limit, paměť.
- **Nástroje:** z modulů a pluginů, agentům dostupné přes MCP nebo jako funkce. Každý nástroj říká, jestli čte, mění, nebo potřebuje potvrzení.
- **Potvrzení:** nástroj, který potřebuje potvrzení, vytvoří čekající akci; spustí ji jen další výslovné „ano“ ve stejné konverzaci.
- **Průběhy:** každý dotaz si zapíše pravidlo, agenta, volání nástrojů, časy, tokeny a cenu.
- **Nastavení:** v SQLite, upravuje se v aplikaci, zálohuje a obnovuje jako soubor.

## Moduly

| Druh | Příklady |
|---|---|
| Kanály | hlas v Home Assistantu (konverzační integrace z HACS), WhatsApp, chat na mapě, API pro hlášení (automatizace, telefonáty), později mobilní aplikace, Telegram, Matrix |
| Poskytovatelé | Gemini, Anthropic, OpenAI-kompatibilní (i lokální modely), Claude Code, další běhová prostředí agentů |
| Nástroje | Home Assistant, kalendáře (CalDAV, ICS, Google), počasí, poznámky (složka s Markdownem, volitelně Obsidian), připomínky, pošta, dokumenty, tisk, jakýkoli MCP server |
| Osobnost | neutrální výchozí; vlastní povahy se stylem podle kanálu |
| Mapa domu | půdorys a místnosti propojené s oblastmi v Home Assistantu, živý stav a ovládání, vzhledy |
| Upozornění | událost → zpráva, barva kroužku, kde to říct (místnost, hodinky, telefon), tiché hodiny, co ho zruší; Home Assistant je provede |

**Plugin** je modul, který v tomhle repozitáři není: složka nebo balíček, který přidá nástroje, kanál, poskytovatele, stránky nebo data. Soukromé věci, třeba vlastní povaha nebo znalostní báze, jsou pluginy ve tvém nastavení.

## Pravidla pro kód

- Nic o jednom konkrétním domě není v kódu: id entit, názvy místností, jazyky, zadání, barvy i telefonní čísla jsou nastavení.
- Každý modul funguje bez ostatních a jasně řekne, když mu chybí, co potřebuje.
- Aplikace má ukázkový režim se smyšleným domem a senzory, takže jde vyzkoušet bez Home Assistantu.
- Texty v aplikaci i mluvené věty jdou přeložit (nejdřív čeština a angličtina).
- Žádná tajemství ani osobní údaje v gitu. Při každém pushi běží kontrola tajemství.

## Technika

TypeScript na Bunu, jeden kontejner, SQLite. Aplikaci obsluhuje stejný proces. Na straně Home Assistantu je malá integrace, která každý dotaz pošle na `/v1/turn`, takže si Home Assistant nechá vlastní převod řeči na text a zpět i lokální příkazy.
