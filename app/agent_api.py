"""API for the Claude agent (the WhatsApp bridge, ~/Projects/vault-agent), so it talks as Ten druhý.

  GET  /v1/agent/persona    persona + dialogue samples (the agent's system prompt; lore is searched, not loaded)
  POST /v1/agent/lore       book excerpts + lore bible paragraphs for a query

The agent's memory is Pavel's Obsidian vault, not this app's memory (that stays for the Gemini paths: family
accounts, Home Assistant, announcements).

Auth: the same bearer API keys as /v1 (settings panel → API klíče); the key decides the user.
"""

import re
from functools import cache

from fastapi import APIRouter, Header
from pydantic import BaseModel, Field

from app import config, retrieval
from app.openai_api import _auth
from app.prompt import persona_prefix
from app.textnorm import tokens

router = APIRouter(prefix="/v1/agent")


@router.get("/persona")
def persona(authorization: str | None = Header(default=None)):
    _auth(authorization)
    return {"text": persona_prefix()}


class QueryIn(BaseModel):
    query: str = Field(min_length=1, max_length=500)


@cache
def _lore_paragraphs() -> list[tuple[str, set[str]]]:
    path = config.DERIVED_DIR / "lore_bible.md"
    if not path.exists():
        return []
    paras, heading = [], ""
    for block in re.split(r"\n\s*\n", path.read_text()):
        block = block.strip()
        if block.startswith("#"):
            heading = block.splitlines()[0].lstrip("# ").strip()
            block = "\n".join(block.splitlines()[1:]).strip()
        if len(block) > 40:
            text = f"[{heading}] {block}" if heading else block
            paras.append((text, set(tokens(text))))
    return paras


@router.post("/lore")
def lore(body: QueryIn, authorization: str | None = Header(default=None)):
    _auth(authorization)
    try:
        chunks = retrieval.search(body.query)
    except Exception as e:  # Qdrant down: the lore bible alone
        print(f"  [agent lore] search failed: {str(e)[:100]}", flush=True)
        chunks = []
    qt = set(tokens(body.query))
    scored = sorted(((len(qt & t), p) for p, t in _lore_paragraphs()), key=lambda x: -x[0])
    return {"excerpts": [{"book": c["book_title"], "text": c["text"]} for c in chunks[:5]],
            "lore_bible": [p[:1500] for n, p in scored[:4] if n]}
