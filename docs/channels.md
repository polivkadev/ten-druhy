# Channels

Every channel calls the same `POST /v1/turn`. A channel key (admin → People and keys) pins the channel name, and optionally the user, so a channel can't pretend to be another.

| Channel | How |
|---|---|
| **Home Assistant voice** | the `ten_druhy` integration ([home-assistant.md](home-assistant.md)) |
| **Any service with webhooks** (Twilio calls and messages, WhatsApp Cloud API, shortcuts, n8n…) | the `endpoints` module (below) |
| **WhatsApp without an API account** | the optional `whatsapp` module (Baileys, below) |
| **Announcements** | `POST /v1/announce` or the HA service `ten_druhy.announce` |
| **House map** | the ask box on the map (text and microphone) |
| **Your own code** | `POST /v1/turn` with a channel key; give `callback` for late answers |

## Announcements

`POST /v1/announce {"event": "The washer is done", "context": "…", "mode": "remark"}` → `{"text": "…"}`. `plain` returns the event as is (instant); `remark` lets the `announcer` agent say it in character, in one or two sentences. Use it from automations, scripts and phone calls, so every spoken line has the same voice.

- **Styles** (settings `announce.styles`, edited on Personality): named instructions, e.g. `{"garage": {"text": "Say the event first, then one dry remark.", "fallback": "event"}}`. A request with `"mode": "garage"` uses it. `fallback` says what to answer if the announcer is too slow: the event itself, or nothing (`"none"`).
- **Channel defaults** (settings `channels.<name>.announce`): `audio` (answer also with `audio_url`, `audio_urls`, `expires_in`: short-lived public WAV clips from the Speech module, for Twilio's `<Play>`), `facts` (give the announcer the answers of the Home Assistant info scripts marked `"announce": true`), `budgetMs` (time limit), `style` (the default style). A phone line that announces the garage door is just `{"audio": true, "facts": true, "budgetMs": 5000, "style": "garage"}` on its channel.

## Custom endpoints

Connect a service without writing code. Each endpoint is `POST /v1/hooks/<id>` (and `GET` for verification handshakes), defined in the admin → **Webhooks**:

| Part | What it does |
|---|---|
| `auth` | `key` (a Ten druhý API key), `secret` (a shared token in a header or `?token=`), `twilio` (Twilio's request signature), `hmac-sha256` (e.g. Meta's `X-Hub-Signature-256`), or `none` |
| `verify` | answers a GET handshake (`hub.verify_token` → `hub.challenge` for WhatsApp Cloud API) |
| `input` | where the text, the caller and the session are in the request: dotted paths into JSON or form fields, e.g. `entry.0.changes.0.value.messages.0.text.body` |
| `users` | allowed callers → user ids; anyone else gets the `rejected` template |
| `action` | a tool to run first (e.g. open the garage); its result is `{{action}}` |
| `response`, `empty`, `rejected` | templates for the HTTP answer (JSON, XML or text) |
| `reply`, `outbound` | `reply: "outbound"` answers with a separate HTTP call (WhatsApp Cloud API); `outbound` also carries **late answers** of slow agents |

Templates use `{{answer}}`, `{{text}}`, `{{from}}`, `{{user}}`, `{{action}}`, `{{input.<path>}}`, `{{query.<name>}}` and `{{secret.<NAME>}}`, escaped for the output type; force it with `|xml`, `|json`, `|url` or `|raw`. Secrets live in the module's `secrets` setting, never in the endpoint and never in profile exports.

**Presets** (admin → Webhooks → Add a webhook):

- **Phone calls (Twilio Voice):** set the number's voice webhook to `<server>/v1/hooks/<id>`. Allowed callers get a spoken conversation (`<Gather input="speech">`); an `action` can toggle the garage door on every call. Caller ID can be spoofed, so don't give phone callers anything you wouldn't give a stranger who knows your number.
- **SMS or WhatsApp through Twilio:** the messaging webhook; answers come back as TwiML, late answers through Twilio's REST API.
- **WhatsApp Cloud API (Meta):** the official API: verification handshake, HMAC signature, replies through the Graph API.
- **Simple JSON:** `{"text": "…"}` in, `{"answer": "…"}` out, with a bearer token. For phone shortcuts, n8n, scripts.

## WhatsApp without an API account (Baileys)

The optional `whatsapp` module links a spare number as a WhatsApp device through [Baileys](https://github.com/WhiskeySockets/Baileys). It's free and needs no Meta account, but it's unofficial: WhatsApp could ban the number.

1. `bun add baileys` next to the core (it's an optional dependency), enable the `whatsapp` module and set `allowed`: `{"420777123456": "pavel"}` (number in digits → user id, or `null`).
2. Restart, open the admin → **Channels → WhatsApp**, and scan the QR code on the spare phone (*WhatsApp → Linked devices → Link a device*).
3. Write to the spare number from an allowed phone. Other numbers and groups are ignored.

Late answers (the deep agent) and confirmation questions arrive in the same chat; reply "yes" to confirm. Voice notes get a polite "please write" for now.
