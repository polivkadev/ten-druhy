# Channels

Every channel calls the same `POST /v1/turn`. A channel key (admin UI → Keys) pins the channel name, and optionally the user, so a channel can't pretend to be another.

| Channel | How |
|---|---|
| **Home Assistant voice** | the `ten_druhy` integration ([home-assistant.md](home-assistant.md)) |
| **WhatsApp** | the `whatsapp` module (below) |
| **Phone calls** | the `twilio` module (below) |
| **Announcements** | `POST /v1/announce` or the HA service `ten_druhy.announce` |
| **House map** | the ask box on the map (text and microphone) |
| **Anything else** | `POST /v1/turn` with a channel key; give `callback` for late answers |

## Announcements

`POST /v1/announce {"event": "The washer is done", "context": "…", "mode": "remark"}` → `{"text": "…"}`. `plain` returns the event as is (instant); `remark` lets the `announcer` agent say it in character, in one or two sentences. Use it from automations, scripts and phone calls, so every spoken line has the same voice.

## WhatsApp

A linked device on a spare number through [Baileys](https://github.com/WhiskeySockets/Baileys). It's free and needs no Meta account, but it's unofficial: WhatsApp could ban the number.

1. Enable the `whatsapp` module and set `allowed`: `{"420777123456": "pavel"}` (number in digits → user id, or `null`).
2. Restart, open the admin UI → **WhatsApp**, and scan the QR code on the spare phone (*WhatsApp → Linked devices → Link a device*).
3. Write to the spare number from an allowed phone. Other numbers and groups are ignored.

Late answers (the deep agent) and confirmation questions arrive in the same chat; reply "yes" to confirm. Voice notes get a polite "please write" for now.

## Custom endpoints (any service that calls a webhook)

See the table below.
