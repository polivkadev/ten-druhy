import { handleMcp } from "./mcp.ts";
import { BUILD } from "./build.ts";
// HTTP API. Channel keys may only send turns (as their channel) and read their own turns;
// admin keys can do everything. See docs/api.md.
import type { App } from "./app.ts";
import { VERSION } from "./app.ts";
import { createKey, listKeys, revokeKey, verifyKey, type Key } from "./auth.ts";
import { route } from "./router.ts";
import { announce } from "./announce.ts";
import { createPairCode, listDevices, redeemPairCode, setDevicePush, PAIR_MINUTES } from "./devices.ts";
import type { AgentConfig, Persona, Route, Rule } from "./types.ts";

/** "/notifications/:kind" → regex + param names */
function compile(path: string) {
  const names: string[] = [];
  const re = new RegExp("^" + path.replace(/\/:(\w+)/g, (_, n) => { names.push(n); return "/([^/]+)"; }) + "$");
  return { re, names };
}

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
    // Signed in through a reverse proxy (e.g. Authelia via Caddy): trusted only with the proxy's shared secret
    const proxy = proxyUser(req);
    if (proxy && !header) return proxy;
    const k = verifyKey(db, header);
    if (!k) throw new HttpError(401, "missing or invalid API key");
    return k;
  }
  /** TD_PROXY_SECRET + TD_PROXY_ADMIN_GROUPS (default "admins") + TD_PROXY_USER_GROUPS (default "family") */
  function proxyUser(req: Request): Key | null {
    const secret = process.env.TD_PROXY_SECRET;
    if (!secret || req.headers.get("x-td-proxy") !== secret) return null;
    const user = req.headers.get("remote-user");
    if (!user) return null;
    const groups = (req.headers.get("remote-groups") ?? "").split(",").map((g) => g.trim());
    const list = (v: string | undefined, d: string) => (v ?? d).split(",").map((x) => x.trim()).filter(Boolean);
    const known = settings.user(user) ? user : null;
    if (groups.some((g) => list(process.env.TD_PROXY_ADMIN_GROUPS, "admins").includes(g))) return { id: 0, name: `proxy:${user}`, role: "admin", channel: null, user_id: known };
    if (groups.some((g) => list(process.env.TD_PROXY_USER_GROUPS, "family").includes(g))) return { id: 0, name: `proxy:${user}`, role: "channel", channel: "map", user_id: known };
    return null;
  }

  const admin = (k: Key) => { if (k.role !== "admin") throw new HttpError(403, "needs an admin key"); };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    let p = url.pathname.replace(/\/+$/, "") || "/";
    // The web apps call the API under their own path (/admin/api/…, /map/api/…), so a reverse proxy that
    // protects /admin and /map with a login (and lets /v1 through for machines) passes the user along.
    const viaApp = p.match(/^\/(admin|map|app)\/api(\/.*)$/);
    if (viaApp) p = `/v1${viaApp[2]}`;
    const m = req.method;

    if (p === "/health") return json({ ok: true, version: VERSION, modules: registry.enabled().map((x) => x.id) });

    // module routes: /v1/m/<module>/… or the module's own absolute path ("//…")
    for (const mod of registry.enabled()) {
      for (const r of mod.routes ?? [] as Route[]) {
        if (r.method !== m) continue;
        const full = r.path.startsWith("//") ? r.path.slice(1) : `/v1/m/${mod.id}${r.path}`;
        const { re, names } = compile(full);
        const hit = p.match(re);
        if (!hit) continue;
        let k: Key | null = null;
        if (r.auth !== "public") { k = auth(req); if (r.auth === "admin") admin(k); }
        const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1])]));
        return await r.handle(req, { params, config: registry.config(mod), key: k, app });
      }
    }

    // web apps (admin UI and house map): static files from core/web/<app>/
    if (p === "/") {
      // admins get the app (which opens on the map); family members just the map
      const who = proxyUser(req);
      const to = who?.role === "channel" && app.settings.enabledModules().includes("house-map") ? "/map/" : "/admin/";
      return Response.redirect(new URL(to, req.url).toString(), 302);
    }
    const web = p.match(/^\/(admin|app)(\/.*)?$/);
    if (web && m === "GET") {
      const rest = web[2] ?? "/";
      if (rest.includes("..")) throw new HttpError(404, "not found");
      const isPage = !/\.[a-z0-9]+$/i.test(rest);
      const file = Bun.file(new URL(`../web/${web[1]}${isPage ? "/index.html" : rest}`, import.meta.url));
      if (!(await file.exists())) throw new HttpError(404, "not found");
      // every start of the server gets new file links, so browsers and caches can't keep running old code
      if (isPage) return new Response((await file.text()).replace(/(\/(?:admin|app)\/(?!sw\.js)[\w.-]+\.(?:js|css))"/g, `$1?v=${BUILD}"`), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      if (rest.endsWith(".js")) return new Response((await file.text()).replace(/from "(\/(?:admin|app)\/[\w.-]+\.js)"/g, `from "$1?v=${BUILD}"`), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
      if (rest.endsWith(".webmanifest")) return new Response(file, { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } });
      return new Response(file, { headers: { "cache-control": "no-cache" } });
      throw new HttpError(404, "not found");
    }
    if (!p.startsWith("/v1/")) throw new HttpError(404, "not found");

    // --- pairing an app: a code from the admin → this device's own key (no key needed to call it) ---
    if (p === "/v1/pair" && m === "POST") {
      const b = await body(req);
      if (typeof b.code !== "string") throw new HttpError(400, "code is required");
      const info = { platform: typeof b.platform === "string" ? b.platform.slice(0, 20) : undefined, model: typeof b.model === "string" ? b.model.slice(0, 60) : undefined };
      const got = redeemPairCode(db, b.code, typeof b.name === "string" ? b.name : info.model ?? "app", info);
      if (!got) { await Bun.sleep(1000); throw new HttpError(403, "that code is wrong or has expired"); }
      const u = settings.user(got.user);
      return json({ key: got.key, user: { id: got.user, name: u?.name ?? got.user, role: u?.role ?? null } }, 201);
    }

    const key = auth(req);

    // --- Ten druhý as an MCP server, for setting it up from Claude Code and other agents (admin keys only) ---
    if (p === "/v1/mcp") {
      if (key.role !== "admin") throw new HttpError(403, "the MCP server needs an admin key");
      return handleMcp(req, self, VERSION);
    }

    if (p === "/v1/whoami" && m === "GET") return json({ role: key.role, channel: key.channel, user: key.user_id, name: key.name });

    // --- the apps' own API: who am I, today, push registration, live events ---
    if (p.startsWith("/v1/me")) {
      const uid = key.user_id;
      const u = settings.user(uid);
      if (p === "/v1/me" && m === "GET") return json({ user: u ? { id: u.id, name: u.name, lang: u.lang ?? null, role: u.role ?? (key.role === "admin" ? "admin" : null) } : null, admin: key.role === "admin", device: key.name.startsWith("device:") ? key.name.slice(7) : null });
      if (p === "/v1/me/today" && m === "GET") {
        if (!settings.enabledModules().includes("house-map")) return json({});
        const { todayFacts } = await import("./modules/house-map.ts");
        return json(await todayFacts(key.role === "admin" || u?.role === "admin"));
      }
      if (p === "/v1/me/push" && (m === "PUT" || m === "DELETE")) {
        if (!key.id) throw new HttpError(400, "push needs a paired device");
        if (m === "DELETE") return json({ ok: setDevicePush(db, key.id, null) });
        const b = await body(req);
        const kind = b.kind === "web" ? "web" : "expo";
        if (kind === "expo" && (typeof b.token !== "string" || !/^(Exponent|Expo)PushToken\[.+\]$/.test(b.token))) throw new HttpError(400, "expected an Expo push token");
        if (kind === "web" && !isObj(b.token)) throw new HttpError(400, "expected a web push subscription");
        return json({ ok: setDevicePush(db, key.id, { kind, token: b.token as string }) });
      }
      if (p === "/v1/me/devices" && m === "GET") return json(uid ? listDevices(db, uid) : []);
      // the app's chat history (its own session)
      if (p === "/v1/me/history" && m === "GET") {
        const s = engine.getSession(`app:${url.searchParams.get("session") || uid || "default"}`) as { messages?: unknown[] } | null;
        return json(s?.messages?.slice(-50) ?? []);
      }
    }
    if (p === "/v1/events" && m === "GET") {
      const uid = key.user_id;
      let off = () => {};
      const stream = new ReadableStream({
        start(ctrl) {
          const enc = new TextEncoder();
          const send = (ev: string, data: unknown) => { try { ctrl.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { off(); } };
          send("hello", { user: uid });
          const unsub = app.events.on((e) => { if (e.user === uid || (e.user === null && key.role === "admin")) send(e.type, e); });
          const ping = setInterval(() => send("ping", {}), 25_000);
          off = () => { unsub(); clearInterval(ping); };
          req.signal.addEventListener("abort", () => { off(); try { ctrl.close(); } catch { /* closed */ } });
        },
        cancel() { off(); },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", "x-accel-buffering": "no" } });
    }

    // --- personal preferences of the web apps (UI language…), stored per user ---
    if (p === "/v1/prefs") {
      const who = key.user_id ?? key.name.replace(/^proxy:/, "");
      const k = `prefs.${who}`;
      if (m === "GET") return json(settings.get(k, {}));
      if (m === "PUT") {
        const b = await body(req);
        const next = { ...settings.get(k, {} as Record<string, unknown>) };
        if (typeof b.lang === "string" && ["cs", "en"].includes(b.lang)) next.lang = b.lang;
        if (typeof b.theme === "string" && ["auto", "light", "dark"].includes(b.theme)) next.theme = b.theme;
        if (typeof b.chat === "boolean") next.chat = b.chat;
        settings.set(k, next);
        return json(next);
      }
    }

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
        callback: typeof b.callback === "string" && /^https?:\/\//.test(b.callback) ? b.callback : undefined,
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

    // --- announcements: one spoken line for an event (automations, phone calls) ---
    if (p === "/v1/announce" && m === "POST") {
      const b = await body(req);
      if (typeof b.event !== "string" || !b.event.trim()) throw new HttpError(400, "event is required");
      return json(await announce(app, { event: b.event.trim(), context: typeof b.context === "string" ? b.context : undefined,
        mode: typeof b.mode === "string" ? b.mode : undefined, lang: typeof b.lang === "string" ? b.lang : undefined, channel: key.channel ?? String(b.channel ?? "voice") }));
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
        id: x.id, name: x.name, description: x.description, category: x.category ?? (x.source === "plugin" ? "other" : "other"),
        help: x.help ?? null, docs: x.docs ?? null, source: x.source, path: x.source === "plugin" ? x.path : undefined,
        enabled: on.has(x.id), missing: registry.missing(x),
        envSet: Object.fromEntries(Object.entries(x.settings ?? {}).filter(([, s]) => s.env).map(([k, s]) => [k, !!process.env[s.env!]])),
        settings: Object.fromEntries(Object.entries(x.settings ?? {}).map(([k, s]) => [k, { ...s, env: s.env }])),
        tools: x.tools ? x.tools(registry.config(x)).map((t) => ({ name: t.name, kind: t.kind })) : [],
        providers: (x.providers ?? []).map((pr) => ({ id: pr.id, name: pr.name })),
      })).concat(registry.pluginErrors.map((e) => ({
        id: e.name, name: e.name, description: e.error, category: "other", help: null, docs: null, source: "plugin" as const, path: e.folder,
        enabled: false, missing: [], envSet: {}, settings: {}, tools: [], providers: [], error: e.error,
      } as any))));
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

    // --- docs (the repo's docs/ folder) ---
    if (p === "/v1/docs" && m === "GET") {
      const { readdirSync, existsSync } = await import("node:fs");
      const dir = new URL("../../docs/", import.meta.url).pathname;
      if (!existsSync(dir)) return json([]);
      const lang = url.searchParams.get("lang") === "cs" ? "cs" : "en";
      const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
      // docs/cs/<same name>.md is the Czech version where it exists
      const pick = (f: string) => (lang === "cs" && existsSync(`${dir}cs/${f}`) ? `${dir}cs/${f}` : dir + f);
      return json(await Promise.all(files.map(async (f) => ({ name: f, translated: pick(f) !== dir + f, title: ((await Bun.file(pick(f)).text()).match(/^# (.+)$/m)?.[1] ?? f) }))));
    }
    const doc = p.match(/^\/v1\/docs\/([\w.-]+\.md)$/);
    if (doc && m === "GET") {
      const cs = Bun.file(new URL(`../../docs/cs/${doc[1]}`, import.meta.url));
      const f = url.searchParams.get("lang") === "cs" && (await cs.exists()) ? cs : Bun.file(new URL(`../../docs/${doc[1]}`, import.meta.url));
      if (!(await f.exists())) throw new HttpError(404, "no such doc");
      return new Response(await f.text(), { headers: { "content-type": "text/markdown; charset=utf-8" } });
    }

    // --- channels: every way requests come in, with its answer style and how much it's used ---
    if (p === "/v1/channels" && m === "GET") {
      admin(key);
      const names = new Set<string>(["voice", "chat"]);
      for (const k of Object.keys(redacted(app))) if (k.startsWith("channels.")) names.add(k.slice(9));
      const used = app.db.query("SELECT channel, COUNT(*) AS n, MAX(created) AS last FROM turns GROUP BY channel").all() as { channel: string; n: number; last: string }[];
      for (const u of used) names.add(u.channel);
      const endpoints = ((settings.get("modules.endpoints", {}) as { endpoints?: { id: string; name?: string; channel: string }[] }).endpoints ?? []);
      for (const e of endpoints) names.add(e.channel);
      const rules = settings.rules();
      const keys = listKeys(db) as { id: number; name: string; channel: string | null; last_used: string | null }[];
      return json([...names].sort().map((name) => {
        const u = used.find((x) => x.channel === name);
        return { name, style: settings.channel(name).style, announce: settings.channel(name).announce ?? null, requests: u?.n ?? 0, last: u?.last ?? null,
          endpoints: endpoints.filter((e) => e.channel === name).map((e) => ({ id: e.id, name: e.name ?? e.id })),
          keys: keys.filter((k) => k.channel === name).map((k) => ({ name: k.name, lastUsed: k.last_used })),
          rules: rules.filter((r) => r.match?.channels?.includes(name)).map((r) => ({ id: r.id, name: r.name, agent: r.agent })) };
      }));
    }

    // --- users ---
    if (p === "/v1/users" && m === "GET") return json(settings.users());
    const usr = p.match(/^\/v1\/users\/([\w.-]+)$/);
    if (usr && m === "PUT") {
      const b = await body(req);
      if (typeof b.name !== "string") throw new HttpError(400, "name is required");
      if (b.role !== undefined && !["admin", "adult", "child", "guest"].includes(String(b.role))) throw new HttpError(400, "role must be admin, adult, child or guest");
      if (b.scope !== undefined && b.scope !== null && !isObj(b.scope)) throw new HttpError(400, "scope must be an object: {tools, deny, handoff}");
      settings.upsertUser({ id: usr[1], name: b.name, lang: typeof b.lang === "string" ? b.lang : undefined,
        role: b.role as never, scope: b.scope === null ? {} : b.scope as never, about: typeof b.about === "string" ? b.about : undefined });
      return json({ ok: true });
    }

    // --- devices: pairing codes for the apps, the list, revoking ---
    if (p === "/v1/devices" && m === "GET") return json(listDevices(db));
    if (p === "/v1/devices/pair" && m === "POST") {
      const b = await body(req);
      if (typeof b.user !== "string" || !settings.user(b.user)) throw new HttpError(400, "user must be an existing user id");
      const { code, expires } = createPairCode(db, b.user);
      const base = String(settings.get("publicUrl", "") || req.headers.get("x-forwarded-proto") && req.headers.get("x-forwarded-host") && `${req.headers.get("x-forwarded-proto")}://${req.headers.get("x-forwarded-host")}` || url.origin).replace(/\/$/, "");
      // the QR code carries the server and the code; the app (or the web app's /app/pair page) reads both
      return json({ code, expires, minutes: PAIR_MINUTES, server: base, link: `${base}/app/#pair=${code}`, qr: `tendruhy://pair?server=${encodeURIComponent(base)}&code=${code}` }, 201);
    }
    const dev = p.match(/^\/v1\/devices\/(\d+)$/);
    if (dev && m === "DELETE") {
      const ok = listDevices(db).some((d) => d.id === Number(dev[1])) && revokeKey(db, Number(dev[1]));
      return json({ ok });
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

  const self = async (req: Request): Promise<Response> => {
    try { return await handle(req); }
    catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "internal error" }, 500);
    }
  };
  return self;
}
