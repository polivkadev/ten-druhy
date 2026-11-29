# Ten, druhý — the face of Pavel's Claude agent

Private Czech web app that talks as "Ten druhý" from Jiří Kulhánek's books. Since 2026-11-29 it is a thin client over
the Claude agent in [vault-agent](https://github.com/polivkadev/vault-agent) (the WhatsApp bridge on `lab`): the
same brain, voice and tools on WhatsApp and here (vault, mail, calendar, Drive, home, printing). The agent's memory is
the Obsidian vault; this app's own memory, nightly dreams, Gemini router and rituals were removed.

How the pieces fit:
- **Web chat** (`/api/chat`) → the bridge's `POST /web` (`AGENT_URL`, bearer `AGENT_TOKEN`), streamed back as SSE
  (text, tool status, final text). Only `BRAIN_USERS` may chat. Conversations are kept here for the UI history.
- **The agent calls back** with an ordinary API key: `GET /v1/agent/persona` (persona + dialogue samples, its character)
  and `POST /v1/agent/lore` (hybrid RAG over the books + lore bible paragraphs) — on `127.0.0.1:8096` on the host.
- **Still on Gemini**: `/v1/announce` (phone calls need ~1 s), conversation titles, the homelab watchdog text.
- Book data: Gemini dense embeddings + Czech-normalized sparse/BM25 in Qdrant, RRF fusion (ingest below).

`.env` for the agent: `AGENT_URL=http://host.docker.internal:8790`, `AGENT_TOKEN=…` (= `web.token` in the bridge's
config.json), `BRAIN_USERS=pavel`.

## Ingest (run on the Mac; books in `data/raw/`, never committed)
```sh
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env   # fill GEMINI_API_KEY
.venv/bin/python -m ingest.convert            # .doc/.docx/.txt -> data/text/<slug>.txt (uses macOS textutil)
.venv/bin/python -m ingest.chunk              # -> sections.jsonl (LLM) + chunks.jsonl (RAG)
.venv/bin/python -m ingest.embed              # Gemini embeddings -> data/derived/vectors.jsonl + local Qdrant
.venv/bin/python -m ingest.search_cli "Kdo je Ten druhý?"
.venv/bin/python -m ingest.extract_dialogue   # -> data/derived/dialogue.jsonl
.venv/bin/python -m ingest.lore_bible         # -> data/derived/lore_bible.md
```
All LLM steps are resumable (cache in `data/derived/cache/`) — rerun after hitting free-tier daily limits.

Run locally: `.venv/bin/uvicorn app.main:app --reload` → http://localhost:8000

## Deploy (homelab, /opt/tendruhy)
Code and data travel separately:

- **Code** → GitHub Actions builds `ghcr.io/polivkadev/ten-druhy` on every push to `main`
  (`latest` + `sha-xxxxxxx`). The image contains no book data and no secrets.
- **Data** → `data/derived/` is copyrighted-derived (`vectors.jsonl` contains full chunk text) and is
  **never committed or baked into the image**. It is copied to the server and bind-mounted read-only.

The server needs only `docker-compose.yml`, `.env` and `data/`:
```sh
# code update
docker compose pull && docker compose up -d
# roll back
TAG=sha-abc1234 docker compose up -d
# data update (from the Mac)
scripts/push-data.sh
```
First-time setup: `mkdir -p data/derived data/state && chown -R 1000 data`, copy `.env`, `docker compose up -d`,
then `scripts/push-data.sh`.

Routing: Caddy `:9096 { import authelia; reverse_proxy tendruhy:8000 }`, Authelia rule for
`druhy.ppolivka.com` (group `family`), Cloudflare tunnel public hostname → `http://caddy:9096`.

Backups: `/opt/tendruhy/data` and `/opt/tendruhy/.env` are in the nightly restic job. Qdrant is not backed up —
it is rebuilt from `vectors.jsonl` with `python -m ingest.embed --load`.

## OpenAI-compatible API (Home Assistant, n8n, scripts)
Create a key in the app: **⚙ → API**. The key decides the user.
Base URL: `https://druhy.ppolivka.com/v1` from anywhere (Authelia bypasses `/v1`, the API key is the auth), or
`http://tendruhy:8000/v1` inside the `portal` Docker network. Keys: settings panel, or on the server
`docker compose exec tendruhy python -m app.apikeys list | create <user> <name> | revoke <id>`.
Everything else requires Caddy's `X-TD-Proxy` secret (`TD_PROXY_SECRET` in .env), i.e. a real Authelia login.

```sh
curl http://tendruhy:8000/v1/chat/completions -H "Authorization: Bearer td_…" -H "Content-Type: application/json" \
  -d '{"model":"ten-druhy","messages":[{"role":"user","content":"co mám zítra v kalendáři?"}]}'
curl http://tendruhy:8000/v1/audio/speech -H "Authorization: Bearer td_…" -H "Content-Type: application/json" \
  -d '{"model":"piper","input":"Tak co, přežili jsme to?"}' -o out.wav
```
- `POST /v1/chat/completions` – goes to the Claude agent (one ongoing session per user, `api-<user>`; only the last
  user message is sent). `system` messages are passed as context. Takes 8–30 s, so it doesn't suit voice assistants.
- `GET /v1/models` → `ten-druhy`; `POST /v1/audio/speech` → WAV (Piper voice via [Hlas](https://github.com/polivkadev/hlas) on the Redmi when `HLAS_URL` is set, else the local Piper).
- Home Assistant: any integration that accepts a custom OpenAI base URL (e.g. "Extended OpenAI Conversation") works.
- n8n: "OpenAI" credentials with base URL `http://tendruhy:8000/v1`.

### Announcements (phone calls / speakers)
`POST /v1/announce` with `{"event": "garážové dveře otevřeny", "context": "…optional…"}` returns his line plus a
public WAV link that expires in 10 minutes (Twilio's `<Play>` can't send our API key; the random URL is the secret):
```json
{"text": "Garážové dveře jsou otevřené. …", "audio_url": "https://druhy.ppolivka.com/v1/clip/<random>.wav", "expires_in": 600}
```
The answer also has `audio_urls`: the first sentence and the rest as separate clips (play them in order; the second one may still be rendering and its GET waits for it). `"mode"`: `full` (default), `plain` (just the event, no LLM, ~1.5 s) or `remark` (only his remark, for when the caller already heard the event; `audio_url` is `null` if he is too slow).
Twilio: answer the call with `<Response><Play>{audio_url}</Play></Response>`. The first sentence always states the
event plainly; the rest is a short remark from time, weather and today's calendar. Takes ~2–4 s.
