# API

Every request needs `Authorization: Bearer <key>` except `/health`, public webhooks and requests that come through the login proxy. Create keys in the admin under **People and keys**: a **channel key** can only send requests as its channel and read its own; an **admin key** can do everything.

## Talking to the assistant

| Endpoint | What it does |
|---|---|
| `POST /v1/turn` | `{channel, text, user?, session?, lang?, context?, callback?, wait?}` → `{turnId, status, answer, agent, rule, followUp?, confirmation?}`. `status` is `done`, `pending` (a slow agent answers later) or `error`. `wait` (ms) waits for a pending answer. `callback` gets the late answer as a POST. |
| `GET /v1/turns/:id` | One request with its answer (and, for admins, its trace). |
| `POST /v1/announce` | `{event, context?, mode: "plain" \| "remark"}` → `{text}`: an event said in the assistant's voice. |
| `POST /v1/notifications` | `{kind, action: show \| clear \| remind \| refresh, message?}` (Notifications module). |
| `POST /v1/hooks/:id` | Custom endpoints (see [Channels](channels.md)). |

## Admin

| Endpoint | What it does |
|---|---|
| `GET /v1/turns` | Recent requests (`?limit`, `?channel`). |
| `GET /v1/sessions/:id` | A conversation's messages. |
| `POST /v1/router/test` | `{text, channel, user?, hour?}` → which rule fires and why. |
| `GET /v1/modules`, `GET /v1/tools` | What's installed, enabled, missing setup; every tool. |
| `GET /v1/settings`, `PUT /v1/settings/:key` | All settings (secrets hidden); change one (`{value}`). Keys: `agents`, `rules`, `personas`, `modules.enabled`, `modules.<id>`, `channels.<name>`… |
| `GET /v1/profile`, `POST /v1/profile` | Export or import the whole setup. |
| `GET /v1/users`, `PUT /v1/users/:id` | People the assistant knows. |
| `GET /v1/keys`, `POST /v1/keys`, `DELETE /v1/keys/:id` | API keys (a new key is shown once). |
| `GET /v1/docs`, `GET /v1/docs/:file` | These docs. |
