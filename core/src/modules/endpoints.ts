// Custom API endpoints: connect any service that can call a webhook (Twilio, WhatsApp Cloud API,
// Slack, an automation tool, a shortcut on your phone…) without writing a module.
// Each endpoint is  /v1/hooks/<id>  and says: how callers are checked, where the text / user / session
// are in the request, who is allowed, an optional action to run first, what to answer (a template),
// and how to send late answers (an outbound HTTP call).
import type { App } from "../app.ts";
import type { Module, RouteContext } from "../types.ts";
import { timingSafeEqual } from "node:crypto";
import { verifyKey } from "../auth.ts";

let app: App | null = null;

export interface Endpoint {
  id: string;
  name?: string;
  enabled?: boolean;
  /** channel name for routing rules and persona style */
  channel: string;
  auth: { type: "none" | "key" | "secret" | "twilio" | "hmac-sha256"; header?: string; secret?: string; publicUrl?: string };
  /** GET verification handshake (WhatsApp Cloud API): if query[param] == token, answer query[echo] */
  verify?: { param: string; token: string; echo: string };
  input: { text: string; user?: string; session?: string };
  /** allowed values of input.user, mapped to Ten druhý user ids (null = guest); empty = everyone */
  users?: Record<string, string | null>;
  /** run a tool before the turn (e.g. open the garage); its result is in {{action}} */
  action?: { tool: string; args?: Record<string, unknown> };
  /** max ms to wait for a slow agent before answering */
  wait?: number;
  /** "response": answer in the HTTP response · "outbound": answer with the outbound call (e.g. WhatsApp Cloud API) */
  reply?: "response" | "outbound";
  response?: { type: "json" | "text" | "xml"; template: string; status?: number };
  /** when there's no text (first ring of a call, delivery receipts…) */
  empty?: { type: "json" | "text" | "xml"; template: string; status?: number };
  /** when the caller isn't allowed */
  rejected?: { type: "json" | "text" | "xml"; template: string; status?: number };
  outbound?: { url: string; method?: string; type?: "json" | "form"; headers?: Record<string, string>; body: string | Record<string, string>; basicAuth?: [string, string] };
}

// ---------- templates ----------

const esc = {
  xml: (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!)),
  json: (s: string) => JSON.stringify(s),
  url: (s: string) => encodeURIComponent(s),
  raw: (s: string) => s,
};

/** Dotted path into an object: "entry.0.changes.0.value.messages.0.text.body" */
export function pick(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const part of path.split(".").filter(Boolean)) { if (cur == null) return undefined; cur = cur[part]; }
  return cur;
}

/** {{answer}}, {{answer|xml}}, {{input.From|json}}, {{secret.TOKEN}} … default escaping follows the output type */
export function render(tpl: string, vars: Record<string, unknown>, type: "json" | "text" | "xml" | "form" = "text"): string {
  return tpl.replace(/\{\{\s*([\w.]+)\s*(?:\|\s*(\w+))?\s*\}\}/g, (_, path: string, filter?: string) => {
    const v = pick(vars, path);
    const str = v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
    const f = (filter ?? (type === "xml" ? "xml" : type === "json" ? "json" : "raw")) as keyof typeof esc;
    return (esc[f] ?? esc.raw)(str);
  });
}

function respond(r: NonNullable<Endpoint["response"]>, vars: Record<string, unknown>) {
  const body = render(r.template, vars, r.type);
  const ct = { json: "application/json", xml: "text/xml", text: "text/plain; charset=utf-8" }[r.type];
  return new Response(body, { status: r.status ?? 200, headers: { "content-type": ct } });
}

// ---------- checking callers ----------

async function hmac(alg: "SHA-1" | "SHA-256", secret: string, data: string | Uint8Array) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: alg }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, typeof data === "string" ? new TextEncoder().encode(data) : data));
}
const timingSafe = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Twilio's request signature: base64(HMAC-SHA1(authToken, url + sorted key+value pairs)) */
export async function twilioSignature(authToken: string, url: string, params: Record<string, string>) {
  return Buffer.from(await hmac("SHA-1", authToken, url + Object.keys(params).sort().map((k) => k + params[k]).join(""))).toString("base64");
}

async function authorized(ep: Endpoint, req: Request, raw: Uint8Array, form: Record<string, string> | null, secrets: Record<string, string>): Promise<boolean> {
  const secret = ep.auth.secret ? render(ep.auth.secret, { secret: secrets }) : "";
  switch (ep.auth.type) {
    case "none": return true;
    case "key": return !!verifyKey(app!.db, req.headers.get("authorization"));
    case "secret": {
      const got = ep.auth.header ? req.headers.get(ep.auth.header) : new URL(req.url).searchParams.get("token");
      return !!secret && !!got && timingSafe(got.replace(/^Bearer\s+/i, ""), secret);
    }
    case "twilio": {
      const u = new URL(req.url);
      const url = `${String(ep.auth.publicUrl || u.origin).replace(/\/$/, "")}${u.pathname}${u.search}`;
      const expected = await twilioSignature(secret, url, form ?? {});
      return !!secret && timingSafe(req.headers.get("x-twilio-signature") ?? "", expected);
    }
    case "hmac-sha256": {
      const expected = "sha256=" + Buffer.from(await hmac("SHA-256", secret, raw)).toString("hex");
      return !!secret && timingSafe(req.headers.get(ep.auth.header ?? "x-hub-signature-256") ?? "", expected);
    }
  }
}

// ---------- outbound ----------

export async function sendOutbound(ep: Endpoint, vars: Record<string, unknown>) {
  const o = ep.outbound;
  if (!o) return;
  const type = o.type ?? "json";
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(o.headers ?? {})) headers[k] = render(v, vars);
  if (o.basicAuth) headers.authorization = "Basic " + Buffer.from(`${render(o.basicAuth[0], vars)}:${render(o.basicAuth[1], vars)}`).toString("base64");
  let body: string;
  if (type === "form") {
    const fields = typeof o.body === "string" ? JSON.parse(o.body) as Record<string, string> : o.body;
    body = new URLSearchParams(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, render(v, vars)]))).toString();
    headers["content-type"] = "application/x-www-form-urlencoded";
  } else {
    body = render(typeof o.body === "string" ? o.body : JSON.stringify(o.body), vars, "json");
    headers["content-type"] = "application/json";
  }
  const r = await fetch(render(o.url, vars, "text").trim(), { method: o.method ?? "POST", headers, body, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`outbound ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ---------- the hook ----------

const cfg = () => app!.registry.config(app!.registry.get("endpoints")!);
const endpoints = (): Endpoint[] => (cfg().endpoints as Endpoint[] | undefined) ?? [];
const secrets = (): Record<string, string> => (cfg().secrets as Record<string, string> | undefined) ?? {};

async function waitFor(id: string, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const t = app!.engine.getTurn(id) as { status: string; answer: string | null } | null;
    if (t && t.status !== "pending" && t.status !== "running") return t.answer;
    await Bun.sleep(200);
  }
  return null;
}

async function hook(req: Request, ctx: RouteContext): Promise<Response> {
  const ep = endpoints().find((e) => e.id === ctx.params.id && e.enabled !== false);
  if (!ep) return Response.json({ error: "no such endpoint" }, { status: 404 });
  const url = new URL(req.url);
  const query = Object.fromEntries(url.searchParams);

  if (req.method === "GET") {
    if (ep.verify && query[ep.verify.param] === render(ep.verify.token, { secret: secrets() })) return new Response(query[ep.verify.echo] ?? "", { headers: { "content-type": "text/plain" } });
    return new Response("forbidden", { status: 403 });
  }

  const raw = new Uint8Array(await req.arrayBuffer());
  const ct = req.headers.get("content-type") ?? "";
  let input: Record<string, unknown> = {};
  let form: Record<string, string> | null = null;
  const text = new TextDecoder().decode(raw);
  if (ct.includes("application/x-www-form-urlencoded")) { form = Object.fromEntries(new URLSearchParams(text)); input = form; }
  else if (ct.includes("json")) { try { input = JSON.parse(text); } catch { return Response.json({ error: "invalid JSON" }, { status: 400 }); } }
  else input = { body: text };
  const s = secrets();
  if (!(await authorized(ep, req, raw, form, s))) return new Response("forbidden", { status: 403 });

  const from = ep.input.user ? String(pick(input, ep.input.user) ?? "") : "";
  const vars: Record<string, unknown> = { input, query, secret: s, from, endpoint: ep.id };
  if (ep.users && Object.keys(ep.users).length && !(from in ep.users)) {
    return ep.rejected ? respond(ep.rejected, vars) : new Response("", { status: 200 });
  }
  const user = ep.users?.[from] ?? null;
  vars.user = user;

  if (ep.action) {
    try { vars.action = await app!.registry.runTool(ep.action.tool, ep.action.args ?? {}, { user: app!.settings.user(user), channel: ep.channel, sessionId: `${ep.channel}:${from || "x"}`, lang: app!.settings.lang() }); }
    catch (e) { vars.action = `error: ${(e as Error).message}`; }
  }

  const said = String(pick(input, ep.input.text) ?? "").trim();
  vars.text = said;
  if (!said) return ep.empty ? respond(ep.empty, vars) : new Response("", { status: 200 });

  const session = ep.input.session ? String(pick(input, ep.input.session) ?? from) : from || undefined;
  const res = await app!.engine.turn({ channel: ep.channel, text: said, user, session, context: { endpoint: ep.id, from, vars: { input, query, from, user } } });
  let answer = res.answer ?? "";
  let late = false;
  if (res.status === "pending") { const a = await waitFor(res.turnId, ep.wait ?? 0); if (a !== null) answer = a; else late = true; }
  if (res.followUp && !late) { const a = await waitFor(res.followUp, ep.wait ?? 0); if (a !== null) answer = `${answer} ${a}`.trim(); }
  Object.assign(vars, { answer, status: late ? "pending" : res.status, turnId: res.turnId });

  if ((ep.reply ?? "response") === "outbound") {
    if (!late && answer) sendOutbound(ep, vars).catch((e) => console.error(`endpoint ${ep.id}:`, e.message));
    return ep.empty ? respond(ep.empty, vars) : new Response("", { status: 200 });
  }
  if (late && ep.empty) return respond(ep.empty, vars); // the answer goes out later through the outbound call
  return ep.response ? respond(ep.response, vars) : Response.json({ answer, status: vars.status, turnId: res.turnId });
}

// ---------- presets ----------

export const PRESETS: Record<string, Omit<Endpoint, "id">> = {
  "twilio-voice": {
    name: "Phone calls (Twilio Voice)", channel: "phone", auth: { type: "twilio", secret: "{{secret.TWILIO_AUTH_TOKEN}}", publicUrl: "https://your.server" },
    input: { text: "SpeechResult", user: "From", session: "CallSid" }, users: { "+420777000000": "pavel" }, wait: 20000,
    empty: { type: "xml", template: `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" language="cs-CZ" speechTimeout="auto" action="/v1/hooks/{{endpoint}}"><Say language="cs-CZ">{{action|xml}} Co pro tebe můžu udělat?</Say></Gather></Response>` },
    response: { type: "xml", template: `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" language="cs-CZ" speechTimeout="auto" action="/v1/hooks/{{endpoint}}"><Say language="cs-CZ">{{answer}}</Say></Gather></Response>` },
    rejected: { type: "xml", template: `<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>` },
  },
  "twilio-messages": {
    name: "SMS or WhatsApp through Twilio", channel: "sms", auth: { type: "twilio", secret: "{{secret.TWILIO_AUTH_TOKEN}}", publicUrl: "https://your.server" },
    input: { text: "Body", user: "From" }, users: { "whatsapp:+420777000000": "pavel" }, wait: 10000,
    empty: { type: "xml", template: `<?xml version="1.0" encoding="UTF-8"?><Response/>` },
    response: { type: "xml", template: `<?xml version="1.0" encoding="UTF-8"?><Response><Message>{{answer}}</Message></Response>` },
    outbound: { url: "https://api.twilio.com/2010-04-01/Accounts/{{secret.TWILIO_SID}}/Messages.json", type: "form", basicAuth: ["{{secret.TWILIO_SID}}", "{{secret.TWILIO_AUTH_TOKEN}}"],
      body: { From: "{{input.To}}", To: "{{input.From}}", Body: "{{answer}}" } },
  },
  "whatsapp-cloud": {
    name: "WhatsApp Cloud API (Meta)", channel: "whatsapp", auth: { type: "hmac-sha256", secret: "{{secret.WA_APP_SECRET}}", header: "x-hub-signature-256" },
    verify: { param: "hub.verify_token", token: "{{secret.WA_VERIFY_TOKEN}}", echo: "hub.challenge" },
    input: { text: "entry.0.changes.0.value.messages.0.text.body", user: "entry.0.changes.0.value.messages.0.from" }, users: { "420777000000": "pavel" },
    reply: "outbound", wait: 0, empty: { type: "text", template: "ok" },
    outbound: { url: "https://graph.facebook.com/v21.0/{{secret.WA_PHONE_NUMBER_ID}}/messages", headers: { authorization: "Bearer {{secret.WA_TOKEN}}" },
      body: `{"messaging_product":"whatsapp","to":{{from|json}},"type":"text","text":{"body":{{answer|json}}}}` },
  },
  "simple-json": {
    name: "Simple JSON (shortcuts, scripts, automation tools)", channel: "api", auth: { type: "secret", header: "authorization", secret: "{{secret.HOOK_TOKEN}}" },
    input: { text: "text", user: "user", session: "session" }, wait: 60000,
    response: { type: "json", template: `{"answer":{{answer|json}},"status":{{status|json}}}` },
  },
};

const endpointsModule: Module = {
  id: "endpoints",
  name: "Custom endpoints",
  description: "Your own webhooks at /v1/hooks/<id> for any service: where the text and caller are, who's allowed, an action to run, what to answer (a template), how to send late answers. Presets for Twilio calls and messages, WhatsApp Cloud API and simple JSON.",
  category: "channels",
  help: 'Your own webhooks at `/v1/hooks/<id>` for any service: phone calls and SMS through Twilio, the WhatsApp Cloud API, phone shortcuts, n8n. You describe where the text is, who may call, what to answer and how to send late answers; presets fill most of it in. Edit them on the Endpoints page.',
  docs: "channels.md",
  settings: {
    endpoints: { label: "Endpoints (edit them in the admin UI → Endpoints)", type: "json", default: [] },
    secrets: { label: "Secrets the templates use as {{secret.NAME}}", type: "json", secret: true, default: {} },
  },
  init(a) {
    app = a;
    // Late answers go out through the endpoint's outbound call
    a.engine.listeners.add(async (p) => {
      const c = p.context as { endpoint?: string; vars?: Record<string, unknown> } | null;
      if (!c?.endpoint || !p.answer) return;
      const ep = endpoints().find((e) => e.id === c.endpoint);
      if (ep?.outbound) await sendOutbound(ep, { ...(c.vars ?? {}), answer: p.answer, status: p.status, secret: secrets(), endpoint: ep.id });
    });
  },
  routes: [
    { method: "POST", path: "//v1/hooks/:id", auth: "public", handle: hook },
    { method: "GET", path: "//v1/hooks/:id", auth: "public", handle: hook },
    { method: "GET", path: "/presets", auth: "admin", handle: () => Response.json(PRESETS) },
  ],
};

export default endpointsModule;
