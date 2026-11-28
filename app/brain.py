"""Web chat → the Claude agent (the WhatsApp bridge on the host) for BRAIN_USERS.

The bridge streams NDJSON: {"t": text delta}, {"status": "tool name"}, then {"done": true, "text": final reply}
or {"error": "..."}. Deltas include text written between tool calls; the final text replaces them.
"""

import base64
import json
import urllib.request

from app import config

# Tool name fragments → what the UI shows while he works.
STATUS = [("Proton", "kouká do pošty"), ("Gmail", "kouká do pošty"), ("Calendar", "kouká do kalendáře"),
          ("Home_Assistant", "šahá na barák"), ("Drive", "hrabe se v Drivu"), ("Sheets", "hrabe se v Drivu"),
          ("Docs", "hrabe se v Drivu"), ("Notion", "kouká do Notionu"), ("lore", "vzpomíná"), ("memory", "lovi v paměti"),
          ("reminder", "nastavuje připomínku"), ("print", "chystá tisk"), ("email", "píše mail"),
          ("newsletter", "dělá newsletter"), ("Web", "hledá na webu"), ("Read", "listuje ve vaultu"),
          ("Grep", "listuje ve vaultu"), ("Glob", "listuje ve vaultu"), ("Edit", "píše do vaultu"), ("Write", "píše do vaultu")]


def enabled(user: str) -> bool:
    return bool(config.AGENT_URL and config.AGENT_TOKEN and user in config.BRAIN_USERS)


def status_text(tool: str) -> str:
    return next((s for k, s in STATUS if k.lower() in tool.lower()), "maká")


def stream(cid: str, message: str, img: bytes | None, history: list[dict]):
    """Yields ("t", delta) | ("status", text) | ("done", final text). Raises on connection/agent errors."""
    body = {"chat": cid, "text": message, "history": [{"role": m["role"], "content": m["content"]} for m in history[-20:]]}
    if img:
        body["image"] = base64.b64encode(img).decode()
    req = urllib.request.Request(f"{config.AGENT_URL}/web", data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {config.AGENT_TOKEN}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=11 * 60) as r:
        for line in r:
            if not line.strip():
                continue
            ev = json.loads(line)
            if "t" in ev:
                yield "t", ev["t"]
            elif "status" in ev:
                yield "status", status_text(ev["status"])
            elif ev.get("error"):
                raise RuntimeError(ev["error"])
            elif ev.get("done"):
                yield "done", ev.get("text") or ""
                return
    raise RuntimeError("agent stream ended without a reply")
