import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "gemini")
LLM_MODEL = os.getenv("LLM_MODEL", "gemini-flash-latest")
EXTRACT_MODEL = os.getenv("EXTRACT_MODEL", "gemini-flash-lite-latest")
# Each model has its own free-tier quota, so a long chain multiplies free capacity.
# Ordered by how well the model holds the persona voice (Flash-Lite beats 3.5-flash there), not by size.
FALLBACK_MODELS = [m for m in os.getenv("FALLBACK_MODELS", "gemini-3.6-flash,gemini-flash-lite-latest,gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3-flash-preview,gemini-3.7-flash,gemini-3.1-flash-lite").split(",") if m]
# Phone-call announcements need ~1 s answers (timed 2026-11-27: 3.5-flash-lite 0.7–1.2 s, 3.8-flash 3–4 s).
ANNOUNCE_MODEL = os.getenv("ANNOUNCE_MODEL", "gemini-3.5-flash-lite")
EMBED_MODEL = os.getenv("EMBED_MODEL", "gemini-embedding-001")
EMBED_DIM = int(os.getenv("EMBED_DIM", "768"))

# Gemini TTS (free tier: ~3 requests/min per model). No style prompt by default: any instruction prefix either gets
# read aloud (2.5) or pushes the model into an English accent ("rvat" instead of "řvát"); plain text is fluent Czech.
# Off by default (10 requests/day isn't worth it): read-aloud uses the local Piper voice only.
# Set e.g. TTS_MODELS=gemini-3.8-flash-tts to put Gemini back in front of Piper.
TTS_MODELS = [m for m in os.getenv("TTS_MODELS", "").split(",") if m]
TTS_VOICE = os.getenv("TTS_VOICE", "Charon")
TTS_STYLE = os.getenv("TTS_STYLE", "")

# Hlas (Piper on the Redmi, ~1.7 s for two sentences) is tried before the local Piper; empty HLAS_URL skips it.
HLAS_URL = os.getenv("HLAS_URL", "").rstrip("/")  # e.g. http://192.168.0.123:8900
HLAS_TOKEN = os.getenv("HLAS_TOKEN", "")
HLAS_TIMEOUT = float(os.getenv("HLAS_TIMEOUT", "6"))

# Local Czech voice (Piper, CC0 dataset) after Gemini TTS runs out; empty PIPER_VOICE disables it.
PIPER_VOICE = os.getenv("PIPER_VOICE", "cs_CZ-jirka-medium")
PIPER_LENGTH_SCALE = float(os.getenv("PIPER_LENGTH_SCALE", "0.9"))  # <1 = faster

# Web Push (homelab watchdog alerts). VAPID "sub" claim must be mailto: or https URL.
PUSH_CONTACT = os.getenv("PUSH_CONTACT", "https://druhy.ppolivka.com")


# Shared secret Caddy adds as X-TD-Proxy; when set, only /v1 and /healthz work without it. Empty = off.
PROXY_SECRET = os.getenv("TD_PROXY_SECRET", "")

# Admins (Authelia usernames): homelab watchdog alerts + server tools.
ADMIN_USERS = [u for u in os.getenv("ADMIN_USERS", "pavel").split(",") if u]


# Public base URL (links in announcements / audio clips for Twilio).
PUBLIC_URL = os.getenv("PUBLIC_URL", "https://druhy.ppolivka.com").rstrip("/")

# Home for the weather in announcements.
HOME_PLACE = os.getenv("HOME_PLACE", "Buštěhrad")

QDRANT_URL = os.getenv("QDRANT_URL", "")  # empty -> embedded local Qdrant at data/qdrant
QDRANT_PATH = ROOT / "data" / "qdrant"
COLLECTION = os.getenv("COLLECTION", "kulhanek")

DERIVED_DIR = Path(os.getenv("DERIVED_DIR", ROOT / "data" / "derived"))
PROMPTS_DIR = ROOT / "prompts"
SESSIONS_DB = Path(os.getenv("SESSIONS_DB", ROOT / "data" / "sessions.sqlite"))
PIPER_DIR = Path(os.getenv("PIPER_DIR", SESSIONS_DB.parent / "piper"))
HOST_JSON = Path(os.getenv("HOST_JSON", SESSIONS_DB.parent / "host.json"))  # written by host/tendruhy-hoststatus.py

TOP_K = int(os.getenv("TOP_K", "6"))
HISTORY_TOKENS = int(os.getenv("HISTORY_TOKENS", "8000"))

# The Claude agent ("the brain", the WhatsApp bridge in ~/Projects/vault-agent on the host). Web chats of
# BRAIN_USERS go to it instead of Gemini; everyone else stays on Gemini (the agent has Pavel's mail, Drive and home).
# Empty AGENT_URL or BRAIN_USERS = off. The agent calls back into /v1/agent/* with an ordinary API key.
AGENT_URL = os.getenv("AGENT_URL", "").rstrip("/")  # e.g. http://host.docker.internal:8790
AGENT_TOKEN = os.getenv("AGENT_TOKEN", "")
BRAIN_USERS = [u for u in os.getenv("BRAIN_USERS", "").split(",") if u]
