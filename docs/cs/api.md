# API

Každý požadavek potřebuje `Authorization: Bearer <klíč>`, kromě `/health`, veřejných webhooků a požadavků přes přihlašovací proxy. Klíče vytvoříš v aplikaci v **Lidé a klíče**: **klíč kanálu** umí jen posílat dotazy za svůj kanál a číst své vlastní; **admin klíč** umí všechno.

## Mluvení s asistentem

| Adresa | Co dělá |
|---|---|
| `POST /v1/turn` | `{channel, text, user?, session?, lang?, context?, callback?, wait?}` → `{turnId, status, answer, agent, rule, followUp?, confirmation?}`. `status` je `done`, `pending` (pomalý agent odpoví později) nebo `error`. `wait` (ms) na pozdní odpověď počká. `callback` dostane pozdní odpověď jako POST. |
| `GET /v1/turns/:id` | Jeden dotaz s odpovědí (a pro adminy s průběhem). |
| `POST /v1/announce` | `{event, context?, mode: "plain" \| "remark"}` → `{text}`: událost řečená hlasem asistenta. |
| `POST /v1/notifications` | `{kind, action: show \| clear \| remind \| refresh, message?}` (modul Upozornění). |
| `POST /v1/hooks/:id` | Webhooky (viz [Kanály](channels.md)). |

## Správa

| Adresa | Co dělá |
|---|---|
| `GET /v1/turns` | Poslední dotazy (`?limit`, `?channel`). |
| `GET /v1/channels` | Kanály: styl, počet dotazů, pravidla a webhooky, které je používají. |
| `GET /v1/sessions/:id` | Zprávy jedné konverzace. |
| `POST /v1/router/test` | `{text, channel, user?, hour?}` → které pravidlo platí a proč. |
| `GET /v1/modules`, `GET /v1/tools` | Co je nainstalované, zapnuté, co chybí nastavit; všechny nástroje. |
| `GET /v1/settings`, `PUT /v1/settings/:key` | Všechna nastavení (tajné hodnoty skryté); změna jednoho (`{value}`). Klíče: `agents`, `rules`, `personas`, `modules.enabled`, `modules.<id>`, `channels.<název>`… |
| `GET /v1/profile`, `POST /v1/profile` | Záloha a obnovení celého nastavení. |
| `GET /v1/users`, `PUT /v1/users/:id` | Lidé, které asistent zná. |
| `GET /v1/keys`, `POST /v1/keys`, `DELETE /v1/keys/:id` | API klíče (nový klíč se ukáže jednou). |
| `GET /v1/prefs`, `PUT /v1/prefs` | Osobní nastavení aplikace: jazyk, vzhled, chat. |
| `GET /v1/docs`, `GET /v1/docs/:soubor` | Tahle dokumentace (`?lang=cs` česky). |
