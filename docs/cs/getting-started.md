# Začínáme

Ten druhý je jeden mozek pro domácího asistenta. Všechno, co s domem mluví (hlasový reproduktor, WhatsApp, telefonát, mapa domu), posílá dotazy na jeden server. Server vybere agenta, agent použije nástroje a odpověď se vrátí stejnou cestou, kudy dotaz přišel.

## Spuštění

```sh
cd core && bun install
TD_DEMO=1 bun src/index.ts
```

První start vypíše admin klíč. Otevři `http://localhost:8787/admin/`, vlož klíč a jsi uvnitř. Ukázkový režim má smyšlený dům a smyšlený model, který funguje offline, takže vyzkoušíš všechno bez Home Assistantu i bez API klíče. Napiš „turn on the kitchen light“ do bubliny s chatem vpravo dole.

S Dockerem: `docker compose up -d`, klíč pak najdeš v `docker compose logs`.

## Nebo to nech na Claude Code

Ten druhý je zároveň MCP server: připoj Claude Code a nech ho nastavit všechno s tebou. Viz [Nastavení přes Claude Code](claude-code.md).

## Jak si ho přizpůsobit

1. **Dej mu model.** Moduly → Modely: zapni Gemini, Anthropic, server kompatibilní s OpenAI nebo Claude Code a vlož klíč. Pak v **Agenti** nastav rychlému agentovi tohoto poskytovatele a model.
2. **Připoj dům.** Moduly → Domov: zapni Home Assistant s adresou a dlouhodobým přístupovým tokenem. Ukázkové moduly vypni.
3. **Mluv s ním.** Nainstaluj integraci do Home Assistantu (viz [Home Assistant](home-assistant.md)) a vyber Toho druhého jako konverzačního agenta hlasového asistenta. Nebo přidej další kanál: [Kanály](channels.md).
4. **Rozhodni, kdo na co odpovídá.** Agenti a Kdo odpovídá: rychlý agent na dům, pomalejší důkladný na poznámky a poštu. Tester nahoře ukáže, které pravidlo se pro danou větu použije.
5. **Dej mu povahu.** Osobnost: text, kterým mluví všichni agenti, a styl podle druhu kanálu (krátce a mluveně pro hlas, s formátováním pro chat).

## Slovníček

| Slovo | Význam |
|---|---|
| Kanál | Odkud dotaz přišel: `voice`, `whatsapp`, `map`, `phone`… Používají ho pravidla a styly odpovědí. |
| Agent | Model s vlastními instrukcemi, nástroji a časovým limitem. |
| Pravidlo (Kdo odpovídá) | „Dotazy tohohle druhu dostane tenhle agent.“ Prochází se shora, vyhrává první, které sedí. |
| Nástroj | Něco, co agent umí udělat: přečíst senzor, přepnout světlo, poslat e-mail. Jen čte, mění věci, nebo se nejdřív zeptá. |
| Modul | Část, kterou zapneš: poskytovatel modelu, Home Assistant, kanál, nástroje. |
| Plugin | Tvůj vlastní modul ze složky plugins. Viz [Moduly a pluginy](modules.md). |
| Průběh | Záznam jednoho dotazu: které pravidlo, který agent, které nástroje, jak dlouho to trvalo. Najdeš ho v Přehledu. |

## Za přihlášením

Dej server za reverzní proxy s přihlášením (Authelia, Authentik, oauth2-proxy). Na serveru nastav `TD_PROXY_SECRET` a ať ho proxy posílá v hlavičce `X-TD-Proxy` spolu s `Remote-User` a `Remote-Groups`. Členové skupiny `admins` pak dostanou celou aplikaci, členové `family` jen mapu domu, a to bez API klíčů. Cestu `/v1/*` pusť bez přihlášení: používají ji stroje (Home Assistant, webhooky) s API klíči.
