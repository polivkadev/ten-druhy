// Health: notices when something the household relies on breaks (a model out of credit, an expired login, WhatsApp
// or Home Assistant gone) and tells the admin once, instead of every user getting "sorry, that failed". Tells them
// again when it's fixed.
import type { App } from "../app.ts";
import type { Module } from "../types.ts";

let app: App | null = null;
const cfg = () => app!.registry.config(app!.registry.get("health")!);
const store = () => app!.store("health");

export interface Problem { id: string; title: string; detail: string; since: string }

/** Known failure patterns in turn errors → a problem id and a human title */
const PATTERNS: { id: string; re: RegExp; title: string }[] = [
  { id: "credit", re: /\b402\b|credit|billing|quota|insufficient|payment required|resource.?exhausted/i, title: "A model ran out of credit or quota" },
  { id: "auth", re: /\b401\b|unauthori[sz]ed|oauth|expired|invalid.{0,20}(api )?key|authentication|permission denied/i, title: "A model's login or key stopped working" },
  { id: "timeout", re: /timed out/i, title: "An agent keeps timing out" },
];

/** Turn errors since `since`, grouped into problems (a pattern counts once it's seen `min` times) */
export function problemsFromErrors(rows: { agent: string | null; error: string }[], min = 2): Omit<Problem, "since">[] {
  const out = new Map<string, { title: string; detail: string; n: number }>();
  for (const r of rows) {
    const p = PATTERNS.find((x) => x.re.test(r.error));
    if (!p) continue;
    const id = `${p.id}:${r.agent ?? "?"}`;
    const cur = out.get(id) ?? { title: `${p.title} (${r.agent ?? "agent"})`, detail: r.error.slice(0, 200), n: 0 };
    cur.n++; out.set(id, cur);
  }
  return [...out].filter(([id, v]) => v.n >= min || /^(credit|auth):/.test(id)).map(([id, v]) => ({ id, title: v.title, detail: v.detail }));
}

async function check(): Promise<Omit<Problem, "since">[]> {
  const a = app!, c = cfg(), on = new Set(a.settings.enabledModules());
  const found: Omit<Problem, "since">[] = [];
  const since = new Date(Date.now() - Number(c.windowMinutes || 30) * 60_000).toISOString();
  const rows = a.db.query("SELECT agent, error FROM turns WHERE status = 'error' AND error IS NOT NULL AND created > ?").all(since) as { agent: string | null; error: string }[];
  found.push(...problemsFromErrors(rows));
  if (on.has("whatsapp")) {
    const { whatsappReady } = await import("./whatsapp.ts");
    if (!whatsappReady()) found.push({ id: "whatsapp", title: "WhatsApp isn't connected", detail: "Check the WhatsApp page in the admin (it may need the QR code scanned again)." });
  }
  if (on.has("home-assistant")) {
    try {
      const { haClient } = await import("./home-assistant.ts");
      await haClient(a.registry.config(a.registry.get("home-assistant")!)).state("sun.sun");
    } catch (e) { found.push({ id: "home-assistant", title: "Home Assistant isn't reachable", detail: (e as Error).message.slice(0, 200) }); }
  }
  return found;
}

async function tell(text: string) {
  const admin = String(cfg().admin || "");
  if (!admin) { console.warn("health:", text); return; }
  const { notifyPerson } = await import("./push.ts");
  await notifyPerson(admin, { title: "Ten druhý: stav", text }).catch((e) => console.warn("health: couldn't tell the admin", e.message));
  app!.events.emit({ user: admin, type: "alert", title: "Ten druhý: stav", text });
}

export async function runCheck() {
  const now = new Date().toISOString();
  const open = new Map((store().values<Problem>("open")).map((p) => [p.id, p]));
  const found = await check();
  const seen = new Set<string>();
  for (const f of found) {
    seen.add(f.id);
    if (open.has(f.id)) continue;
    store().put("open", f.id, { ...f, since: now });
    await tell(`⚠️ ${f.title}. ${f.detail}`);
  }
  // fixed: gone for a whole check (error-based problems clear when no new errors come in the window)
  for (const [id, p] of open) if (!seen.has(id)) { store().delete("open", id); await tell(`✅ Fixed: ${p.title}.`); }
  store().put("state", "last", { at: now, problems: found.length });
  return found;
}

const health: Module = {
  id: "health",
  name: "Health",
  description: "Watches models, WhatsApp and Home Assistant, and tells the admin once when something breaks and again when it's fixed.",
  category: "other",
  help: "Every few minutes it looks at failed requests (out of credit, expired login, timeouts), the WhatsApp connection and Home Assistant. A new problem is sent to the admin (push, or WhatsApp); nobody else is bothered.",
  settings: {
    admin: { label: "Who gets the alerts (user id)", type: "string", default: "" },
    everyMinutes: { label: "Check every (minutes)", type: "number", default: 5 },
    windowMinutes: { label: "Look at failures from the last (minutes)", type: "number", default: 30 },
  },
  init(a) {
    app = a;
    if (process.env.NODE_ENV === "test") return;
    const loop = () => { if (a.settings.enabledModules().includes("health")) runCheck().catch((e) => console.warn("health:", e.message)); };
    setTimeout(loop, 60_000);
    const h = setInterval(loop, Math.max(1, Number(cfg().everyMinutes || 5)) * 60_000); (h as any).unref?.();
  },
  routes: [
    { method: "GET", path: "/status", auth: "admin", handle: () => Response.json({ last: store().get("state", "last"), open: store().values("open") }) },
    { method: "POST", path: "/check", auth: "admin", handle: async () => Response.json({ problems: await runCheck() }) },
  ],
};

export default health;
