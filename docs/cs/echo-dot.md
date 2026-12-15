# Echo Dot 2. generace jako lokální hlasový satelit

Použitý Amazon Echo Dot (2. generace, 2016, model RS03QR) má dobré mikrofony na dálku, reproduktor, světelný kroužek a tlačítka a z druhé ruky je levný. S odemčeným zavaděčem a [EchoLocal](https://github.com/ygelfand/echolocal) se z něj stane hlasový satelit pro Home Assistant: bez Alexy, bez účtu u Amazonu a probouzecí slovo běží přímo v zařízení.

Takhle jsme ten náš nastavili. **Odemčení může zařízení zničit**; řiď se odkazovanými návody, ne jen tímhle shrnutím.

## Co potřebuješ

- Echo Dot **2. generace** (plochý puk se čtyřmi tlačítky nahoře). Je to jediné Echo, které podporují všechny komunitní projekty, a nemusí se otevírat. Ověř, že se zapne, a vrať ho do továrního nastavení. Nepřipojuj ho k Wi-Fi ani k aplikaci Alexa, ať se nemůže aktualizovat.
- Datový micro-USB kabel a počítač s Linuxem.
- Home Assistant s hlasovým asistentem (převod řeči na text, konverzační agent, převod textu na řeč).

## 1. Odemčení a TWRP

Použij exploit **amonet** pro Echo Dot 2. generace („biscuit“): balíček a návod jsou v prvním příspěvku vlákna na XDA *„Unlock/Root/TWRP/Unbrick Amazon Echo Dot 2nd gen 2016 (biscuit)“*; skripty jsou i na GitHubu (`R0rt1z2/amonet`, větev `mt8163-biscuit`). Vyber payload, který odpovídá verzi zavaděče tvého zařízení.

- Režim fastboot: odpoj napájení, drž akční tlačítko (•) a zapoj kabel. Kroužek se rozsvítí zeleně.
- Spusť `fastbrick.sh`. Vypršení času při prvním pokusu je normální; Dot pak naběhne do TWRP.

**Na počítači s ARM a Linuxem** (např. Mac s Apple Silicon a Asahi): `fastboot` z balíčku je pro x86-64 a současné verze `fastboot` odmítnou příliš velký payload, který je samotným exploitem. Spusť starý `fastboot` z balíčku přes `qemu-x86_64-static` se sysrootem glibc pro x86-64; USB přes qemu-user funguje.

## 2. Instalace EchoLocal

Stáhni binárku `echolocal` pro svůj počítač z [vydání EchoLocal](https://github.com/ygelfand/echolocal/releases) a pak:

```sh
echolocal install --flash-only      # zapíše bootovací obraz EchoLocal (z TWRP)
echolocal install --name echo --ssid <wifi> --password <heslo> --reboot
```

Po restartu Dot mluví ESPHome API na portu 6053 a Home Assistant ho najde. Přijmi ho a dej jeho zařízení do správné oblasti.

## 3. Home Assistant

- Volitelně: [integrace EchoLocal](https://github.com/ygelfand/echolocal-ha) (HACS) přidá přehled, knihovnu probouzecích slov, vlastní tóny a historii.
- Vyber hlasového asistenta pro Echo.
- V nastavení zařízení ESPHome pro Echo zapni **Povolit zařízení provádět akce Home Assistantu** (potřebují to hlasové spouštěče a hlášení EchoLocal).
- Užitečná nastavení: míchání mikrofonů **Beamformer** (lepší přes celou místnost), druhé probouzecí slovo na „žádné“, pokud ho nepotřebuješ (méně falešných probuzení).

## 4. Probouzecí slovo „Hej Druhý“

Zkopíruj [`wakeword/hej_druhy.json` a `hej_druhy.tflite`](../wakeword/) do `/config/custom_wake_words/` a vyber pro asistenta „Hej Druhý“. Aby Echo načetlo novou verzi, vyber jiné probouzecí slovo a pak znovu „Hej Druhý“.

## K čemu ho používáme

- Hlasové ovládání a otázky přes asistenta.
- **Světelný kroužek jako kontrolka upozornění**: barva podle druhu (WhatsApp červená, myčka modrá, pračka žlutá, sušička fialová, zelená při poslechu), zhasne dvojitým stiskem akčního tlačítka nebo hlasem.
- **Hlášení** (`assist_satellite.announce`): kdo napsal na WhatsApp, úkoly, ranní shrnutí.
- **Bluetooth proxy** pro přítomnost v místnosti (s [Bermudou](https://github.com/agittins/bermuda)).

## Co jsme se naučili

- **Převod řeči na text si umí vymyslet příkazy** z šumu nebo mumlání (nám jednou zhasl světla). Pokud přepisuješ jazykovým modelem, přepiš dvakrát a použij text jen tehdy, když se oba přepisy shodnou, a chtěj výslovný token „žádná řeč“ místo prázdné odpovědi.
- Některé TTS modely vrací celý WAV soubor s metadaty na konci; přehraný jako surový zvuk je to na konci každé odpovědi hlasité skřípnutí. Nech si jen blok `data`.
- Vlastní probouzecí slovo potřebuje skutečné nahrávky lidí, kteří ho budou používat, i z druhého konce místnosti. Samotné syntetické hlasy nestačily.
