# Home Assistant

Two parts, use either or both:

1. **The `home-assistant` module** (in the server): the agents can find devices (`ha_find`), read states (`ha_state`) and call services (`ha_call`) in the domains you allow. Settings: `url`, `token` (a long-lived access token), `domains`, `allowEntities`, `denyEntities`. The `notifications` module uses it too.
2. **The `ten_druhy` integration** (in Home Assistant): Ten druhý becomes a conversation agent you can pick in any Assist pipeline. HA keeps its own speech-to-text, text-to-speech, wake word and local sentences; only the conversation goes to the server.

## Install the integration

HACS → ⋮ → *Custom repositories* → `https://github.com/polivkadev/ten-druhy`, type *Integration* → install *Ten druhý* → restart HA → *Settings → Devices & services → Add integration → Ten druhý*. Enter the server URL and a **channel key** for the `voice` channel (admin → People and keys, or `POST /v1/keys {"name": "home assistant", "channel": "voice"}`). Then pick *Ten druhý* as the conversation agent of your pipeline.

What it sends with each turn: the text, the language, a session (the conversation id), and context: the satellite, the device and **the room** it's in, so "turn on the light" can mean this room.

**Late answers.** When the router sends a request to a slow agent, the server answers at once ("One moment") and later POSTs the real answer to the integration's webhook. The integration speaks it on the satellite that asked: `assist_satellite.announce`, or `assist_satellite.start_conversation` when it's a question (then you can answer without the wake word). This needs HA to know its own URL (*Settings → System → Network*).

**Confirmations.** When an action needs a "yes" (sending a message, printing…), the answer is a question and the satellite keeps listening.

## Notifications

The app owns them; HA carries them out. Settings of the `notifications` module:

| Setting | Example |
|---|---|
| `kinds` | `[{"id": "dishwasher", "name": "Dishwasher", "color": [40, 90, 255], "message": "The dishwasher is done.", "chore": true}]` |
| `ring` | `light.echo_ring_led_ring`: shows the colour of the newest active kind |
| `satellite` | `assist_satellite.echo`: where messages are spoken |
| `presence` | `{"entity": "binary_sensor.someone_in_office", "state": "on"}`: speak only when someone is there… |
| `away` | `{"notify": "notify.mobile_app_watch", "title": "Home"}`: …otherwise push it |
| `quietHours` | `[22, 7]`: ring only |

From an automation:

```yaml
action: ten_druhy.notify
data: { kind: dishwasher }            # show (ring + spoken or pushed)
# data: { kind: dishwasher, action: clear }   when it's emptied
# data: { kind: all, action: clear }          e.g. on a double press
# data: { kind: chores, action: remind }      when someone walks in
```

And a line in the assistant's voice for any event:

```yaml
action: ten_druhy.announce
data: { event: "The garage door is opening", satellite: assist_satellite.echo, mode: remark }
```

## Tests

`tests_ha/` runs the integration against real Home Assistant code with `pytest-homeassistant-custom-component` (see `.github/workflows/test.yml`).
