"""OpenAI-compatible API, so Home Assistant Assist, n8n and scripts can talk to him without custom code.

  POST /v1/chat/completions   (stream or not)   model: "ten-druhy"
  GET  /v1/models
  POST /v1/audio/speech       -> WAV (Piper via Hlas, else local)

Auth: `Authorization: Bearer td_…` (keys created in the settings panel). The key decides the user.
Chat goes to the Claude agent (the same brain as the web chat and WhatsApp), one ongoing session per user
("api-<user>"): only the last user message is sent, the agent keeps its own context. System messages from the
client are passed along as context. Announcements stay on fast Gemini (a phone call can't wait for the agent).
Meant for the internal `portal` network (http://tendruhy:8000/v1) — it does not go through Authelia.
"""

import json
import re
import secrets
import threading
import time
import uuid
from typing import Literal
from concurrent.futures import Future, ThreadPoolExecutor

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

from app import apikeys, brain, calendar_ics, config, llm, tts, web
from app.prompt import now_line

router = APIRouter(prefix="/v1")
MODEL = "ten-druhy"


def _auth(authorization: str | None) -> str:
    token = (authorization or "").removeprefix("Bearer ").strip()
    user = apikeys.verify(token) if token else None
    if not user:
        raise HTTPException(401, {"error": {"message": "invalid API key", "type": "invalid_request_error"}})
    return user


def _text(content) -> str:
    """OpenAI content may be a string or a list of parts; we take the text parts."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return ""


class ChatReq(BaseModel):
    model: str = MODEL
    messages: list[dict]
    stream: bool = False
    user: str | None = None  # OpenAI field; used as the display name if given


@router.get("/models")
def models(authorization: str | None = Header(default=None)):
    _auth(authorization)
    return {"object": "list", "data": [{"id": MODEL, "object": "model", "created": 0, "owned_by": "ten-druhy"}]}


@router.post("/chat/completions")
def chat_completions(req: ChatReq, authorization: str | None = Header(default=None)):
    user = _auth(authorization)
    if not brain.enabled(user):
        raise HTTPException(403, {"error": {"message": "chat is only for the agent's users", "type": "invalid_request_error"}})
    system = "\n\n".join(_text(m.get("content")) for m in req.messages if m.get("role") in ("system", "developer"))
    turns = [m for m in req.messages if m.get("role") in ("user", "assistant") and _text(m.get("content"))]
    if not turns or turns[-1]["role"] != "user":
        raise HTTPException(400, {"error": {"message": "last message must be from the user", "type": "invalid_request_error"}})
    message = _text(turns[-1]["content"])
    if system:
        message = f"[Context from the app calling you: {system[:4000]}]\n\n{message}"
    chat = "api-" + re.sub(r"[^\w-]", "", user)[:40]
    rid, created = "chatcmpl-" + uuid.uuid4().hex[:24], int(time.time())

    def chunk(delta: dict, finish: str | None = None) -> str:
        return "data: " + json.dumps({"id": rid, "object": "chat.completion.chunk", "created": created, "model": MODEL,
                                      "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]},
                                     ensure_ascii=False) + "\n\n"

    def final() -> str:
        return next(v for k, v in brain.stream(chat, message, None, []) if k == "done")

    if req.stream:  # the agent's in-between text isn't the answer, so the final text goes out in one piece
        def events():
            yield chunk({"role": "assistant"})
            try:
                yield chunk({"content": final()})
            except Exception as e:
                yield chunk({"content": f"[{str(e)[:200]}]"})
            yield chunk({}, "stop")
            yield "data: [DONE]\n\n"

        return StreamingResponse(events(), media_type="text/event-stream")

    try:
        text = final()
    except Exception as e:
        raise HTTPException(503, {"error": {"message": str(e)[:200], "type": "server_error"}})
    return {"id": rid, "object": "chat.completion", "created": created, "model": MODEL,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}}


class SpeechReq(BaseModel):
    input: str
    model: str = "piper"
    voice: str | None = None
    response_format: str = "wav"


@router.post("/audio/speech")
def speech(req: SpeechReq, authorization: str | None = Header(default=None)):
    _auth(authorization)
    if req.response_format not in ("wav", "pcm"):
        raise HTTPException(400, {"error": {"message": "only wav is supported", "type": "invalid_request_error"}})
    audio, _ = tts.synthesize(req.input)
    return Response(audio, media_type="audio/wav")


# ---- Announcements (e.g. a phone call via Twilio: "garážové dveře otevřeny") ----
# Twilio's <Play> fetches audio with a plain GET and no auth, so clips get a random, unguessable URL that expires.

CLIP_TTL_S = 600
_clips: dict[str, tuple[float, "bytes | Future"]] = {}  # a Future = still being synthesized
_clips_lock = threading.Lock()

ANNOUNCE_SYSTEM = (
    "Jsi „Ten druhý“ – cynický vnitřní hlas uživatele z knih Jiřího Kulhánka. Oznamuješ mu nahlas (do telefonu) "
    "událost. PRVNÍ věta musí tu událost jasně a srozumitelně říct (např. „Garážové dveře jsou otevřené.“). Pak "
    "nanejvýš jedna krátká suchá poznámka k situaci (čas, počasí, co ho dnes čeká) – jen z podkladů, nic nevymýšlej. "
    "Celkem max 2 věty, česky, hovorově, bez emoji a zkratek (bude se to číst nahlas). Vrať jen ten text.")
ANNOUNCE_REMARK_SYSTEM = (
    "Jsi „Ten druhý“ – cynický vnitřní hlas uživatele z knih Jiřího Kulhánka. Uživatel právě do telefonu slyšel "
    "oznámení události (je v podkladech). Tu událost NEOPAKUJ ani nepřeformuluj. Řekni mu 2–3 krátké věty o tom, co "
    "je zajímavé: kdo je doma, co svítí nebo hraje, počasí (ráno dnešní, večer zítřejší, v noci vůbec), co ho dnes "
    "ještě čeká v kalendáři. Vyber jen to podstatné, prázdné věci nezmiňuj, nic nevymýšlej. Suše, po svém, česky, "
    "hovorově; čísla a časy slovy, bez emoji a zkratek (bude se to číst nahlas). Vrať jen ten text.")


class AnnounceReq(BaseModel):
    event: str
    context: str | None = None
    # full: event + his remark (plain event if he's slow) | plain: just the event, no LLM (~1.5 s)
    # remark: only his remark, the caller already heard the event; no audio if he's slow
    mode: Literal["full", "plain", "remark"] = "full"


ANNOUNCE_BUDGET_S = 5  # the Twilio leg waits 7.5 s after ~1 s for HA; TTS (Hlas) needs ~1.5 s on top
_announce_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="announce")


CONTEXT_TTL_S = 600
_context_cache: dict[str, tuple[float, Future, Future]] = {}  # user -> (fetched at, weather, calendar)


def _context(user: str) -> tuple[Future, Future]:
    """Weather and calendar, fetched in the background and reused for 10 min. A phone call's plain line warms this
    up, so the remark a few seconds later doesn't wait ~1.6 s for the calendar."""
    hit = _context_cache.get(user)
    if hit and time.time() - hit[0] < CONTEXT_TTL_S and not (hit[1].done() and hit[1].exception()):
        return hit[1], hit[2]
    weather = _announce_pool.submit(web.weather)
    cal = _announce_pool.submit(calendar_ics.prompt_block, user)
    _context_cache[user] = (time.time(), weather, cal)
    return weather, cal


def _announce_text(user: str, req: AnnounceReq) -> str:
    """His line: cached weather and calendar, then one fast LLM call. Runs under a deadline."""
    weather, cal = _context(user)
    ctx = [f"Událost: {req.event}", f"Teď je: {now_line()}"]
    if req.context:
        ctx.append(f"Kontext od volající aplikace: {req.context}")
    for label, fut in (("Počasí:\n", weather), ("", cal)):
        try:
            if block := fut.result(timeout=2):
                ctx.append(label + block)
        except Exception:
            pass  # slow or down: announce without it
    system = ANNOUNCE_REMARK_SYSTEM if req.mode == "remark" else ANNOUNCE_SYSTEM
    return llm.generate(system, "\n\n".join(ctx), model=config.ANNOUNCE_MODEL, temperature=0.8, patient=False, timeout_s=10).strip()  # Gemini minimum; ANNOUNCE_BUDGET_S cuts it off


def _store_clip(audio: "bytes | Future") -> str:
    cid = secrets.token_urlsafe(24)
    now = time.time()
    with _clips_lock:
        for k in [k for k, (exp, _) in _clips.items() if exp < now]:
            del _clips[k]
        _clips[cid] = (now + CLIP_TTL_S, audio)
    return cid


@router.post("/announce")
def announce(req: AnnounceReq, authorization: str | None = Header(default=None)):
    """Event → his line (text) + a short-lived public WAV URL for Twilio <Play> / speakers."""
    user = _auth(authorization)
    t0 = time.time()
    text = ""
    if req.mode == "plain":
        _context(user)  # warm up weather + calendar for the remark that usually follows
    else:
        # Phone calls can't wait: his line gets ANNOUNCE_BUDGET_S, after that the plain event (or nothing) instead.
        job = _announce_pool.submit(_announce_text, user, req)
        try:
            text = job.result(timeout=ANNOUNCE_BUDGET_S)
        except Exception as e:
            print(f"  [announce] {type(e).__name__}: no remark", flush=True)
    if req.mode == "remark" and not text:
        return {"text": "", "audio_url": None, "expires_in": 0}  # don't repeat what the caller already heard
    text = text or (req.event[:1].upper() + req.event[1:] + ".")  # never fail the announcement itself
    t1 = time.time()
    # First sentence now, the rest in the background: the caller hears the first clip while the rest renders
    # (Hlas on the phone takes ~1 s per sentence). GET /clip waits for a clip that isn't ready yet.
    first, rest = (re.split(r"(?<=[.!?…])\s+", text, maxsplit=1) + [""])[:2]
    audio, engine = tts.synthesize(first)
    urls = [f"{config.PUBLIC_URL}/v1/clip/{_store_clip(audio)}.wav"]
    if rest.strip():
        later = _announce_pool.submit(lambda: tts.synthesize(rest)[0])
        urls.append(f"{config.PUBLIC_URL}/v1/clip/{_store_clip(later)}.wav")
    print(f"  [announce] {req.mode}: text {t1 - t0:.1f}s, first clip ({engine}) {time.time() - t1:.1f}s, "
          f"{len(urls)} clip(s)", flush=True)
    return {"text": text, "audio_url": urls[0], "audio_urls": urls, "expires_in": CLIP_TTL_S}


@router.get("/clip/{name}")
def clip(name: str):
    """Public on purpose (Twilio can't send our key); the random name is the secret and it expires."""
    with _clips_lock:
        hit = _clips.get(name.removesuffix(".wav"))
    if not hit or hit[0] < time.time():
        raise HTTPException(404)
    audio = hit[1]
    if isinstance(audio, Future):
        try:
            audio = audio.result(timeout=20)
        except Exception:
            raise HTTPException(503)
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})
