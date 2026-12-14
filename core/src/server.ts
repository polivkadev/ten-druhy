// HTTP API. Channel keys may only send turns (as their channel) and read their own turns;
// admin keys can do everything. See docs/api.md.
import type { App } from "./app.ts";
import { VERSION } from "./app.ts";
import { createKey, listKeys, revokeKey, verifyKey, type Key } from "./auth.ts";
import { route } from "./router.ts";
import type { AgentConfig, Persona, Rule } from "./types.ts";

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const json = (body: unknown, status = 200) => Response.json(body, { status });
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

async function body(req: Request): Promise<Record<string, unknown>> {
  try { const b = await req.json(); if (isObj(b)) return b; } catch { /* fall through */ }
  throw new HttpError(400, "expected a JSON object");
}

function validate(key: string, value: unknown, app: App) {
  const fail = (m: string) => { throw new HttpError(400, `${key}: ${m}`); };
  if (key === "agents") {
    if (!Array.isArray(value)) fail("must be a list");
    for (const a of value as AgentConfig[]) {
      if (!a.id || !a.provider || !a.model) fail("each agent needs id, provider and model");
      if (!["sync", "async"].includes(a.mode)) fail(`agent ${a.id}: mode must be sync or async`);
      if (!["none", "session"].includes(a.memory)) fail(`agent ${a.id}: memory must be none or session`);
      if (!Array.isArray(a.tools)) fail(`agent ${a.id}: tools must be a list`);
      if (!(a.maxSteps > 0) || !(a.timeoutMs > 0)) fail(`agent ${a.id}: maxSteps and timeoutMs must be positive`);
    }
  }
  if (key === "rules") {
    if (!Array.isArray(value)) fail("must be a list");
    const agents = new Set(app.settings.agents().map((a) => a.id));
    for (const r of value as Rule[]) {
      if (!r.id || !r.agent || !isObj(r.match)) fail("each rule needs id, agent and match");
      if (!agents.has(r.agent)) fail(`rule ${r.id}: no agent "${r.agent}"`);
      if (r.match.regex) try { new RegExp(r.match.regex); } catch { fail(`rule ${r.id}: invalid regex`); }
    }
  }
  if (key === "personas") {
    if (!Array.isArray(value)) fail("must be a list");
    for (const p of value as Persona[]) if (!p.id || typeof p.text !== "string" || !isObj(p.styles)) fail("each persona needs id, text and styles");
  }
  if (key === "modules.enabled") {
    if (!Array.isArray(value)) fail("must be a list");
    for (const id of value as string[]) if (!app.registry.get(id)) fail(`no module "${id}"`);
  }
}

function redacted(app: App) {
  const secrets = app.registry.secretKeys();
  const all = app.settings.all();
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith("modules.") || !isObj(v)) continue;
    all[k] = Object.fromEntries(Object.entries(v).map(([s, sv]) => [s, secrets.has(`${k}.${s}`) && sv ? "<secret>" : sv]));
  }
  return all;
}

export function makeHandler(app: App, opts: { adminKey?: string } = {}) {
  const { db, settings, registry, engine } = app;

  function auth(req: Request): Key {
    const header = req.headers.get("authorization");
    if (opts.adminKey && header === `Bearer ${opts.adminKey}`) return { id: 0, name: "env", role: "admin", channel: null, user_id: null };
    const k = verifyKey(db, header);
    if (!k) throw new HttpError(401, "missing or invalid API key");
    return k;
  }
  const admin = (k: Key) => { if (k.role !== "admin") throw new HttpError(403, "needs an admin key"); };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    const m = req.method;

    if (p === "/health") return json({ ok: true, version: VERSION, modules: registry.enabled().map((x) => x.id) });
    if (!p.startsWith("/v1/")) throw new HttpError(404, "not found");
    const key = auth(req);

    // --- turns (channels and admins) ---
    if (p === "/v1/turn" && m === "POST") {
      const b = await body(req);
      const channel = key.role === "channel" ? key.channel ?? String(b.channel ?? "") : String(b.channel ?? "");
      if (!channel) throw new HttpError(400, "channel is required");
      if (typeof b.text !== "string" || !b.text.trim()) throw new HttpError(400, "text is required");
      const user = key.user_id ?? (typeof b.user === "string" ? b.user : null);
      let res = await engine.turn({
        channel, text: b.text.trim(), user, session: typeof b.session === "string" ? b.session : undefined,
        lang: typeof b.lang === "string" ? b.lang : undefined, context: isObj(b.context) ? b.context : undefined,
      });
      // optional: wait for a pending answer (up to `wait` ms)
      const wait = Math.min(Number(b.wait) || 0, 120_000);
      const pendingId = res.status === "pending" ? res.turnId : null;
      if (pendingId && wait > 0) {
        const end = Date.now() + wait;
        while (Date.now() < end) {
          const t = engine.getTurn(pendingId) as { status: string; answer: string | null } | null;
          if (t && t.status !== "pending") { res = { ...res, status: t.status as "done", answer: t.answer }; break; }
          await Bun.sleep(200);
        }
      }
      return json(res);
    }
    const turnMatch = p.match(/^\/v1\/turns\/([\w-]+)$/);
    if (turnMatch && m === "GET") {
      const t = engine.getTurn(turnMatch[1]) as Record<string, unknown> | null;
      if (!t) throw new HttpError(404, "no such turn");
      if (key.role === "channel") {
        if (key.channel && t.channel !== key.channel) throw new HttpError(404, "no such turn");
        const { trace: _t, ...rest } = t; return json(rest);
      }
      return json(t);
    }

    admin(key);

    // --- traces and sessions ---
    if (p === "/v1/turns" && m === "GET") return json(engine.listTurns(Math.min(Number(url.searchParams.get("limit")) || 50, 500), url.searchParams.get("channel") ?? undefined));
    const sess = p.match(/^\/v1\/sessions\/(.+)$/);
    if (sess && m === "GET") { const s = engine.getSession(decodeURIComponent(sess[1])); if (!s) throw new HttpError(404, "no such session"); return json(s); }

    // --- router tester ---
    if (p === "/v1/router/test" && m === "POST") {
      const b = await body(req);
      return json(route(settings.rules(), settings.defaultAgent(), {
        channel: String(b.channel ?? "chat"), user: typeof b.user === "string" ? b.user : null,
        text: String(b.text ?? ""), hour: typeof b.hour === "number" ? b.hour : new Date().getHours(),
      }));
    }

    // --- modules and tools ---
    if (p === "/v1/modules" && m === "GET") {
      const on = new Set(settings.enabledModules());
      return json(registry.list().map((x) => ({
        id: x.id, name: x.name, description: x.description, source: x.source, enabled: on.has(x.id),
        settings: Object.fromEntries(Object.entries(x.settings ?? {}).map(([k, s]) => [k, { ...s, env: s.env }])),
        tools: x.tools ? x.tools(registry.config(x)).map((t) => ({ name: t.name, kind: t.kind })) : [],
        providers: (x.providers ?? []).map((pr) => ({ id: pr.id, name: pr.name })),
      })));
    }
    if (p === "/v1/tools" && m === "GET") return json(registry.tools().map(({ tool, module }) => ({ name: tool.name, module, kind: tool.kind, description: tool.description, parameters: tool.parameters })));

    // --- settings ---
    if (p === "/v1/settings" && m === "GET") return json(redacted(app));
    const set = p.match(/^\/v1\/settings\/(.+)$/);
    if (set && (m === "PUT" || m === "DELETE")) {
      const k = decodeURIComponent(set[1]);
      if (m === "DELETE") { settings.set(k, null); return json({ ok: true }); }
      const b = await body(req);
      if (!("value" in b)) throw new HttpError(400, "send {\"value\": …}");
      validate(k, b.value, app);
      let value = b.value;
      if (k.startsWith("modules.") && k !== "modules.enabled" && isObj(value)) {
        // "<secret>" means: keep the stored secret
        const current = settings.get(k, {} as Record<string, unknown>);
        value = Object.fromEntries(Object.entries(value).map(([s, v]) => [s, v === "<secret>" ? current[s] : v]));
      }
      settings.set(k, value);
      return json({ ok: true });
    }

    // --- profile ---
    if (p === "/v1/profile" && m === "GET") return json(settings.exportProfile(registry.secretKeys(), url.searchParams.get("secrets") === "1"));
    if (p === "/v1/profile" && m === "POST") {
      const b = await body(req);
      try { settings.importProfile(b as never); } catch (e) { throw new HttpError(400, (e as Error).message); }
      return json({ ok: true });
    }

    // --- users ---
    if (p === "/v1/users" && m === "GET") return json(settings.users());
    const usr = p.match(/^\/v1\/users\/([\w.-]+)$/);
    if (usr && m === "PUT") {
      const b = await body(req);
      if (typeof b.name !== "string") throw new HttpError(400, "name is required");
      settings.upsertUser({ id: usr[1], name: b.name, lang: typeof b.lang === "string" ? b.lang : undefined });
      return json({ ok: true });
    }

    // --- API keys ---
    if (p === "/v1/keys" && m === "GET") return json(listKeys(db));
    if (p === "/v1/keys" && m === "POST") {
      const b = await body(req);
      const role = b.role === "admin" ? "admin" : "channel";
      if (role === "channel" && typeof b.channel !== "string") throw new HttpError(400, "a channel key needs a channel");
      const token = createKey(db, String(b.name ?? "key"), role, { channel: b.channel as string | undefined, user: b.user as string | undefined });
      return json({ key: token, note: "shown once" }, 201);
    }
    const kd = p.match(/^\/v1\/keys\/(\d+)$/);
    if (kd && m === "DELETE") return json({ ok: revokeKey(db, Number(kd[1])) });

    throw new HttpError(404, "not found");
  }

  return async (req: Request): Promise<Response> => {
    try { return await handle(req); }
    catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "internal error" }, 500);
    }
  };
}
