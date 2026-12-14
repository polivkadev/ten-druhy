# "Hej Druhý" wake word

A [microWakeWord](https://github.com/kahrendt/microWakeWord) model for the Czech wake phrase **"Hej Druhý"** ("Hey, Other One"). It runs on the device itself (an Echo Dot with EchoLocal, or any ESPHome voice satellite with `micro_wake_word`), so no audio leaves the room until it hears the phrase.

| File | What it is |
|---|---|
| `hej_druhy.tflite` | the model (v6, 62 KB) |
| `hej_druhy.json` | the manifest that EchoLocal and ESPHome read |

## Install

**EchoLocal (Echo Dot 2nd gen):** copy both files to `/config/custom_wake_words/` in Home Assistant (or upload them in EchoLocal's *Wake words* tab). Then pick "Hej Druhý" as the wake word of the assistant in the Echo's device page. If the Echo keeps an old model, choose another wake word first and then "Hej Druhý" again: it downloads the model when the selection changes.

**ESPHome (`micro_wake_word`):**

```yaml
micro_wake_word:
  models:
    - model: https://raw.githubusercontent.com/polivkadev/ten-druhy/main/wakeword/hej_druhy.json
```

## How it was trained

- Synthetic speech: Czech and multilingual text-to-speech voices (Gemini TTS, Piper, Edge TTS) at different speeds and pitches, child-like pitch-shifted variants, and takes with a pause between "Hej" and "Druhý".
- Real speech: about 120 recordings from two speakers (an adult and a child), including takes from across a room recorded through the Echo Dot's own microphones, plus room-noise, reverb and volume variations.
- Negatives: microWakeWord's standard negative sets plus Czech phrases that sound similar ("Hej Dušane", "druhý den", …).

## How good it is

On recordings it never saw during training, it woke on all of them (29 of 29, from both speakers and from across the room). On a set of similar-sounding Czech phrases, it wrongly accepts about 11 % at the default cutoff (0.97). In a deliberately noisy test (TV, music, people talking) that's about two false wakes an hour. It knows only two real voices so far, so it is weakest for voices unlike them.

**Help it get better:** record yourself saying "Hej Druhý" at [tendruhy.polivka.dev](https://tendruhy.polivka.dev/#record). The recordings are used only to train the next versions of this model; they are not published.

## Licence

The model is released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): use it anywhere, credit "Hej Druhý wake word by Pavel Polívka".
