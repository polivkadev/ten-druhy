"""FastAPI app: the Ten druhý chat page and API over the Claude agent ("the brain", ~/Projects/vault-agent).

The web chat streams from the agent, the same one that answers on WhatsApp, with Pavel's vault, mail, calendar,
Drive and home. Its memory is the vault. This app keeps: the conversations for the UI, photos, read-aloud (Hlas/Piper),
web push for the homelab watchdog, API keys, and the fast Gemini announcements for phone calls (/v1/announce).
Auth is handled upstream (Caddy + Authelia); only BRAIN_USERS may chat.
"""

import base64
import binascii
import hmac
import json
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app import apikeys, brain, calendar_ics, config, llm, push, sessions, tts, watchdog

STATIC = Path(__file__).parent / "static"
app = FastAPI(title="Ten druhý", on_startup=[watchdog.start])
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.middleware("http")
async def require_proxy(request: Request, call_next):
    """Everything except /v1 (own API keys) and /healthz must come through Caddy, which sets X-TD-Proxy after
    Authelia. Without this, any container on the `portal` network could send `Remote-User: pavel` itself."""
    path = request.url.path
    if config.PROXY_SECRET and not (path.startswith("/v1/") or path == "/healthz"):
        if not hmac.compare_digest(request.headers.get("x-td-proxy", ""), config.PROXY_SECRET):
            return Response("forbidden", status_code=403)
    return await call_next(request)

from app.openai_api import router as openai_router  # noqa: E402  (/v1/*, bearer-key auth)

app.include_router(openai_router)

from app.agent_api import router as agent_router  # noqa: E402  (/v1/agent/*, for the Claude agent)

app.include_router(agent_router)


def _header(request: Request, name: str) -> str:
    """Authelia identity headers (via Caddy copy_headers). Starlette decodes headers as latin-1."""
    raw = request.headers.get(name, "")
    try:
        return raw.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return raw


def _user(request: Request) -> str:
    # Without Authelia (local dev) everyone is "local".
    return _header(request, "remote-user").strip() or "local"


def _first_name(request: Request) -> str:
    name = _header(request, "remote-name") or _header(request, "remote-user")
    return name.split()[0] if name.strip() else ""


def _sse(obj: dict) -> str:
    return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n"


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


# The service worker must be served from the root to control the whole app (scope "/").
@app.get("/sw.js")
def service_worker():
    return FileResponse(STATIC / "sw.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(STATIC / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/api/state")
def state(request: Request, conversation_id: str | None = None):
    """The conversation to show: the requested one if it is the user's, otherwise their latest."""
    user = _user(request)
    cid = conversation_id if sessions.owns(user, conversation_id) else sessions.latest(user)
    return {"name": _first_name(request), "conversation_id": cid, "messages": sessions.messages(cid) if cid else []}


TITLE_SYSTEM = ("Vymysli krátký český název (2–5 slov, bez uvozovek a tečky) pro konverzaci podle první výměny. "
                "Výstižně podle tématu, klidně s lehkou ironií.")


def _make_title(cid: str, message: str, reply: str):
    """Runs in a thread after the reply, so titling never delays the chat. Falls back to the first words."""
    t = ""
    try:
        t = llm.generate(TITLE_SYSTEM, f"Uživatel: {message}\nOdpověď: {reply[:1500]}", temperature=0.5, patient=False)
        t = t.strip().strip('"„“.').splitlines()[0][:60] if t.strip() else ""
    except Exception as e:
        print(f"  [title] {str(e)[:80]}", flush=True)
    sessions.set_title(cid, t or (message[:40] + ("…" if len(message) > 40 else "")))


@app.get("/api/conversations")
def list_conversations(request: Request):
    return sessions.conversations(_user(request))


@app.delete("/api/conversations/{cid}")
def delete_conversation(cid: str, request: Request):
    return {"ok": sessions.delete(_user(request), cid)}


@app.get("/api/settings")
def get_settings(request: Request):
    return {"calendar": calendar_ics.status(_user(request))}


class SettingsIn(BaseModel):
    ical_url: str | None = Field(default=None, max_length=2000)  # "" disconnects


@app.post("/api/settings")
def settings(body: SettingsIn, request: Request):
    """The iCal URL feeds the phone-call announcements (the agent has the real Google Calendar)."""
    user = _user(request)
    if body.ical_url is not None:
        try:
            calendar_ics.set_url(user, body.ical_url.strip())
        except ValueError as e:
            raise HTTPException(400, str(e))
    return {"ok": True, "calendar": calendar_ics.status(user)}


@app.get("/api/keys")
def list_keys(request: Request):
    return apikeys.list_(_user(request))


class KeyIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@app.post("/api/keys")
def create_key(body: KeyIn, request: Request):
    return {"token": apikeys.create(_user(request), body.name)}  # shown once


@app.delete("/api/keys/{key_id}")
def revoke_key(key_id: int, request: Request):
    return {"ok": apikeys.revoke(_user(request), key_id)}


@app.get("/api/push/key")
def push_key(request: Request):
    return {"key": push.public_key(), "subscribed": push.has_subscription(_user(request))}


class PushSubIn(BaseModel):
    subscription: dict


@app.post("/api/push/subscribe")
def push_subscribe(body: PushSubIn, request: Request):
    if not str(body.subscription.get("endpoint", "")).startswith("https://"):
        raise HTTPException(400, "bad subscription")
    push.subscribe(_user(request), body.subscription)
    return {"ok": True}


class PushUnsubIn(BaseModel):
    endpoint: str


@app.post("/api/push/unsubscribe")
def push_unsubscribe(body: PushUnsubIn, request: Request):
    push.unsubscribe(_user(request), body.endpoint)
    return {"ok": True}


@app.post("/api/push/test")
def push_test(request: Request):
    user, text = _user(request), "Tak co, funguje to? Jestli jo, ozvu se, až server začne hořet."
    cid = sessions.create(user)
    sessions.add(cid, "assistant", text)
    sessions.set_title(cid, "Zkouška upozornění")
    return {"sent": push.send(user, "Ten druhý", text, f"/?c={cid}"), "conversation_id": cid}


class TtsIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@app.post("/api/tts")
def speak(body: TtsIn):
    try:
        audio, engine = tts.synthesize(body.text)
        return Response(audio, media_type="audio/wav", headers={"X-TTS-Engine": engine})
    except Exception:
        raise HTTPException(503, "tts unavailable")  # the browser falls back to its own voice


@app.get("/api/images/{name}")
def image(name: str, request: Request):
    path = sessions.image_path(_user(request), name) if name.replace(".jpg", "").isalnum() else None
    if not path:
        raise HTTPException(404)
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000"})


class ChatIn(BaseModel):
    conversation_id: str | None = Field(default=None, max_length=64)
    message: str = Field(default="", max_length=8000)
    image: str | None = Field(default=None, max_length=3_000_000)  # base64 JPEG, resized client-side


def _decode_image(b64: str | None) -> bytes | None:
    if not b64:
        return None
    try:
        data = base64.b64decode(b64.split(",", 1)[-1], validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "bad image")
    if not data.startswith(b"\xff\xd8"):  # the client always re-encodes to JPEG
        raise HTTPException(400, "image must be JPEG")
    return data


@app.post("/api/chat")
def chat(body: ChatIn, request: Request):
    img = _decode_image(body.image)
    if not body.message.strip() and not img:
        raise HTTPException(400, "empty message")
    user = _user(request)
    if not brain.enabled(user):
        def nope():
            yield _sse({"error": "Tady mluvím jen s Pavlem. Sorry."})
        return StreamingResponse(nope(), media_type="text/event-stream")
    cid = body.conversation_id if sessions.owns(user, body.conversation_id) else sessions.create(user)
    prev = sessions.history(cid)

    def events():
        yield _sse({"conversation_id": cid})
        try:
            text = ""
            for kind, val in brain.stream(cid, body.message, img, prev):
                if kind == "t":
                    yield _sse({"t": val})
                elif kind == "status":
                    yield _sse({"status": val})
                else:
                    text = val
                    yield _sse({"replace": val})
            mid = None
            if text:
                text_in = body.message.strip() or "(fotka)"
                sessions.add(cid, "user", body.message.strip(), sessions.save_image(img) if img else None)
                mid = sessions.add(cid, "assistant", text)
                if not prev and not sessions.title(cid):
                    threading.Thread(target=_make_title, args=(cid, text_in, text), daemon=True).start()
            yield _sse({"done": True, "message_id": mid})
        except Exception as e:  # agent down / timed out: say so instead of a dead stream
            print(f"  [brain] {type(e).__name__}: {str(e)[:200]}", flush=True)
            yield _sse({"error": f"Mozek neodpovídá: {str(e)[:200]}"})

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
