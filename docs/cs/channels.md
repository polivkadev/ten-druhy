# Kanály

Kanál je cesta, kudy dotaz k Tomu druhému přijde. Všechny kanály volají stejné `POST /v1/turn`, jen s jiným jménem kanálu. Podle kanálu se pak řídí pravidla v **Kdo odpovídá** (který agent odpoví) a styl odpovědí (mluvený, chat, psaný). Přehled všech kanálů a jejich stylů je v aplikaci v **Kanály**.

Klíč kanálu (aplikace → Lidé a klíče) pevně určí jméno kanálu a případně i člověka, takže se jeden kanál nemůže vydávat za jiný.

| Kanál | Jak se připojí |
|---|---|
| **Hlas v Home Assistantu** (`voice`) | integrace `ten_druhy` ([Home Assistant](home-assistant.md)) |
| **WhatsApp bez účtu u Mety** (`whatsapp`) | modul `whatsapp` (propojené zařízení, níže) |
| **Jakákoli služba s webhooky** (hovory a SMS přes Twilio, WhatsApp Cloud API, zkratky, n8n…) | modul Vlastní endpointy, stránka **Webhooky** (níže) |
| **Mapa domu** (`map`) | chat na mapě (text i mikrofon) |
| **Chat v aplikaci** (`chat`) | bublina vpravo dole na každé stránce |
| **Hlášení** | `POST /v1/announce` nebo služba `ten_druhy.announce` v Home Assistantu |
| **Vlastní kód** | `POST /v1/turn` s klíčem kanálu; `callback` pro pozdní odpovědi |

## Hlášení

`POST /v1/announce {"event": "Pračka doprala", "context": "…", "mode": "remark"}` → `{"text": "…"}`. `plain` vrátí událost tak, jak je (hned); `remark` ji nechá agenta `announcer` říct po svém, jednou dvěma větami. Hodí se do automatizací, skriptů a telefonátů, aby všechno mluvené mělo stejný hlas.

- **Styly** (nastavení `announce.styles`, upravují se na stránce Osobnost): pojmenované instrukce, např. `{"garaz": {"text": "Nejdřív řekni událost, pak jednu suchou poznámku.", "fallback": "event"}}`. Požadavek s `"mode": "garaz"` ho použije. `fallback` říká, co odpovědět, když hlasatel nestihne: samotnou událost, nebo nic (`"none"`).
- **Výchozí nastavení kanálu** (`channels.<název>.announce`): `audio` (odpověď navíc s `audio_url`, `audio_urls`, `expires_in`: krátkodobé veřejné WAV klipy z modulu Řeč, pro `<Play>` v Twiliu), `facts` (hlasatel dostane odpovědi HA info skriptů označených `"announce": true`), `budgetMs` (časový limit), `style` (výchozí styl). Telefonní linka, která hlásí garážová vrata, je jen `{"audio": true, "facts": true, "budgetMs": 5000, "style": "garaz"}` u jejího kanálu.

## Webhooky (Vlastní endpointy)

Připojí službu bez programování. Každý webhook je `POST /v1/hooks/<id>` (a `GET` pro ověřovací handshake) a nastavuje se v aplikaci v **Kanály → Webhooky**:

| Část | Co dělá |
|---|---|
| `auth` | `key` (API klíč Toho druhého), `secret` (sdílený token v hlavičce nebo `?token=`), `twilio` (podpis požadavku od Twilia), `hmac-sha256` (např. `X-Hub-Signature-256` od Mety) nebo `none` |
| `verify` | odpoví na GET handshake (`hub.verify_token` → `hub.challenge` u WhatsApp Cloud API) |
| `input` | kde je v požadavku text, volající a konverzace: cesty s tečkami do JSONu nebo formuláře, např. `entry.0.changes.0.value.messages.0.text.body` |
| `users` | povolení volající → id lidí; ostatní dostanou šablonu `rejected` |
| `action` | nástroj, který se spustí nejdřív (např. otevřít garáž); jeho výsledek je `{{action}}` |
| `response`, `empty`, `rejected` | šablony HTTP odpovědi (JSON, XML nebo text) |
| `reply`, `outbound` | `reply: "outbound"` odpoví samostatným HTTP voláním (WhatsApp Cloud API); `outbound` nese i **pozdní odpovědi** pomalých agentů |

Šablony používají `{{answer}}`, `{{text}}`, `{{from}}`, `{{user}}`, `{{action}}`, `{{input.<cesta>}}`, `{{query.<název>}}` a `{{secret.<NÁZEV>}}`, escapované podle typu výstupu; vynutit jde `|xml`, `|json`, `|url` nebo `|raw`. Tajné hodnoty jsou v nastavení modulu, nikdy ve webhooku ani v záloze.

**Předlohy** (Webhooky → Přidat webhook):

- **Telefonní hovory (Twilio Voice):** nastav hlasový webhook čísla na `<server>/v1/hooks/<id>`. Povolení volající dostanou mluvenou konverzaci (`<Gather input="speech">`); `action` může při každém hovoru přepnout garážová vrata. Číslo volajícího jde podvrhnout, takže volajícím nedávej nic, co bys nedal cizímu, kdo zná tvé číslo.
- **SMS nebo WhatsApp přes Twilio:** webhook pro zprávy; odpovědi jdou zpět jako TwiML, pozdní odpovědi přes REST API Twilia.
- **WhatsApp Cloud API (Meta):** oficiální API: ověřovací handshake, HMAC podpis, odpovědi přes Graph API.
- **Jednoduchý JSON:** dovnitř `{"text": "…"}`, ven `{"answer": "…"}`, s tokenem. Pro zkratky v telefonu, n8n, skripty.

## WhatsApp bez účtu u Mety (propojené zařízení)

Modul `whatsapp` propojí vedlejší číslo jako WhatsApp zařízení přes [Baileys](https://github.com/WhiskeySockets/Baileys). Je to zdarma a bez účtu u Mety, ale neoficiálně: WhatsApp by mohl číslo zablokovat.

1. `bun add baileys` vedle jádra (je to volitelná závislost), zapni modul `whatsapp` a restartuj server.
2. Otevři v aplikaci **Kanály → WhatsApp** a naskenuj QR kód telefonem s vedlejším číslem (*WhatsApp → Propojená zařízení → Propojit zařízení*).
3. Na stejné stránce přidej čísla, která smějí psát, a přiřaď je lidem. Ostatní čísla a skupiny se ignorují.

Pozdní odpovědi (důkladný agent) a otázky na potvrzení přijdou do stejného chatu; potvrdíš odpovědí „ano“. Hlasovky přepíše modul Řeč.
