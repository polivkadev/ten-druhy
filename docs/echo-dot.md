# Echo Dot 2nd gen as a local voice satellite

A used Amazon Echo Dot (2nd generation, 2016, model RS03QR) has a good far-field microphone array, a speaker, a light ring and buttons, and it's cheap second-hand. With an unlocked bootloader and [EchoLocal](https://github.com/ygelfand/echolocal), it becomes a Home Assistant voice satellite: no Alexa, no Amazon account, and the wake word runs on the device.

This is how we set ours up. **Unlocking can brick the device**; follow the linked guides, not just this summary.

## What you need

- An Echo Dot **2nd gen** (the flat puck with four buttons on top). It's the only Echo all the community projects support, and it needs no opening of the case. Check that it powers on, then factory-reset it. Don't connect it to Wi-Fi or the Alexa app, so it can't update.
- A micro-USB data cable and a Linux computer.
- Home Assistant with a voice pipeline (speech-to-text, conversation agent, text-to-speech).

## 1. Unlock and install TWRP

Use the **amonet** exploit for the Echo Dot 2nd gen ("biscuit"): the package and instructions are in the first post of the XDA thread *"Unlock/Root/TWRP/Unbrick Amazon Echo Dot 2nd gen 2016 (biscuit)"*; the scripts are also on GitHub (`R0rt1z2/amonet`, branch `mt8163-biscuit`). Pick the payload that matches your device's bootloader build.

- Fastboot mode: unplug, hold the action button (•) while plugging the cable in. The ring turns green.
- Run `fastbrick.sh`. A timeout on the first try is normal; the Dot then boots into TWRP.

**On an ARM Linux computer** (e.g. an Apple Silicon Mac running Asahi): the package's `fastboot` is x86-64, and current `fastboot` builds refuse the oversized payload, which is the exploit itself. Run the package's own old `fastboot` under `qemu-x86_64-static` with an x86-64 glibc sysroot; USB works fine through qemu-user.

## 2. Install EchoLocal

Download the `echolocal` binary for your computer from the [EchoLocal releases](https://github.com/ygelfand/echolocal/releases), then:

```sh
echolocal install --flash-only      # writes the EchoLocal boot image (from TWRP)
echolocal install --name echo --ssid <wifi> --password <password> --reboot
```

After the reboot the Dot speaks the ESPHome API on port 6053, and Home Assistant discovers it. Accept it, and put its devices in the right area.

## 3. Home Assistant

- Optional: the [EchoLocal integration](https://github.com/ygelfand/echolocal-ha) (HACS) adds a dashboard, a wake word library, custom tones and turn history.
- Pick the voice pipeline for the Echo's assistant.
- In the Echo's ESPHome device options, enable **Allow the device to perform Home Assistant actions** (EchoLocal's voice triggers and broadcasts need it).
- Useful settings: microphone mixing **Beamformer** (better from across the room), a second wake word slot set to "none" if you don't need it (fewer false wakes).

## 4. The "Hej Druhý" wake word

Copy [`wakeword/hej_druhy.json` and `hej_druhy.tflite`](../wakeword/) to `/config/custom_wake_words/` and select "Hej Druhý" for the assistant. To make the Echo load a new version, select a different wake word and then "Hej Druhý" again.

## What we use it for

- Voice control and questions through the assistant.
- The **light ring as a notification light**: a colour per kind (WhatsApp red, dishwasher blue, washer yellow, dryer purple, green while listening), cleared by a double press of the action button or by voice.
- **Announcements** (`assist_satellite.announce`): who wrote on WhatsApp, chores, a morning summary.
- A **Bluetooth proxy** for room presence (with [Bermuda](https://github.com/agittins/bermuda)).

## Lessons

- **Speech-to-text can invent commands** from noise or mumbling (ours once turned the lights off). If you use an LLM for transcription, transcribe twice and use the text only when both runs agree, and ask for an explicit "no speech" token instead of an empty answer.
- Some TTS models return a whole WAV file with a trailing metadata chunk; played as raw audio, it's a loud scrape at the end of every reply. Keep only the `data` chunk.
- A custom wake word needs real recordings of the people who'll use it, including from across the room. Synthetic voices alone weren't enough.
