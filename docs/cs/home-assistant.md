# Home Assistant

Dvě části, použij jednu nebo obě:

1. **Modul `home-assistant`** (na serveru): agenti hledají zařízení (`ha_find`), čtou stavy (`ha_state`) a volají služby (`ha_call`) v doménách, které povolíš. Nastavení: `url`, `token` (dlouhodobý přístupový token), `domains`, `allowEntities`, `denyEntities`. Používají ho i Upozornění a mapa domu.
2. **Integrace `ten_druhy`** (v Home Assistantu): Ten druhý se stane konverzačním agentem, kterého vybereš v libovolném hlasovém asistentovi (Assist). Home Assistant si nechá vlastní převod řeči na text a zpět, probouzecí slovo i lokální věty; na server jde jen samotná konverzace.

## Instalace integrace

HACS → ⋮ → *Vlastní repozitáře* → `https://github.com/polivkadev/ten-druhy`, typ *Integrace* → nainstaluj *Ten druhý* → restartuj HA → *Nastavení → Zařízení a služby → Přidat integraci → Ten druhý*. Zadej adresu serveru a **klíč kanálu** pro kanál `voice` (aplikace → Lidé a klíče, nebo `POST /v1/keys {"name": "home assistant", "channel": "voice"}`). Pak vyber *Ten druhý* jako konverzačního agenta svého asistenta.

S každým dotazem posílá: text, jazyk, konverzaci a kontext: satelit, zařízení a **místnost**, ve které je, takže „rozsviť“ může znamenat tuhle místnost.

**Pozdní odpovědi.** Když pravidla pošlou dotaz pomalému agentovi, server hned odpoví („Moment“) a skutečnou odpověď později pošle na webhook integrace. Integrace ji řekne na satelitu, který se ptal: `assist_satellite.announce`, nebo `assist_satellite.start_conversation`, když je to otázka (pak odpovíš bez probouzecího slova). Home Assistant k tomu musí znát svou adresu (*Nastavení → Systém → Síť*).

**Potvrzení.** Když akce potřebuje „ano“ (odeslání zprávy, tisk…), odpověď je otázka a satelit dál poslouchá.

## Upozornění

Patří aplikaci, Home Assistant je jen provádí. Druhy upozornění, jejich barvy, věty a **spouštěče** (kdy se zobrazí a kdy zmizí) nastavíš v aplikaci na stránce **Upozornění**: Ten druhý sám hlídá stavy v Home Assistantu, např. „`sensor.susicka_stav_prace` se změní na `finished`“. Kde se zobrazují, je v nastavení modulu Upozornění:

| Nastavení | Příklad |
|---|---|
| `ring` | `light.echo_ring_led_ring`: ukazuje barvu nejnovějšího aktivního upozornění |
| `satellite` | `assist_satellite.echo`: kde se zprávy říkají nahlas |
| `presence` | `{"entity": "binary_sensor.someone_in_office", "state": "on"}`: mluvit jen, když tam někdo je… |
| `away` | `{"notify": "notify.mobile_app_watch", "title": "Domov"}`: …jinak poslat notifikaci |
| `quietHours` | `[22, 7]`: jen svítit |

Druh bez spouštěče spustí automatizace v Home Assistantu:

```yaml
action: ten_druhy.notify
data: { kind: mycka }                 # zobrazit (kroužek + hlas nebo notifikace)
# data: { kind: mycka, action: clear }   když se vyndá
# data: { kind: all, action: clear }     např. dvojitým stiskem
# data: { kind: chores, action: remind } když někdo přijde
```

A věta hlasem asistenta pro jakoukoli událost:

```yaml
action: ten_druhy.announce
data: { event: "Otevírají se garážová vrata", satellite: assist_satellite.echo, mode: remark }
```

## Testy

`tests_ha/` spouští integraci proti skutečnému kódu Home Assistantu přes `pytest-homeassistant-custom-component` (viz `.github/workflows/test.yml`).
