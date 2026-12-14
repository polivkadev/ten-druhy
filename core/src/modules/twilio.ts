// Phone calls through Twilio. Point a Twilio number's voice webhook at  POST <publicUrl>/v1/twilio/voice.
// Only allowed callers get through. On a call it can run one action (e.g. toggle the garage door through
// a tool), say a line, and then hold a spoken conversation: Twilio's speech recognition → /v1/turn → <Say>.
import type { App } from "../app.ts";
import type { Module } from "../types.ts";
import { announce } from "../announce.ts";

let app: App | null = null;

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!));
const twiml = (body: string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { headers: { "content-type": "text/xml" } });

/** Twilio's request signature: base64(HMAC-SHA1(authToken, url + sorted key+value pairs)) */
export async function twilioSignature(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  return Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))).toString("base64");
}

interface Caller { user?: string; name?: string; action?: { tool: string; args?: Record<string, unknown>; event?: string } }

async function verified(req: Request, config: Record<string, unknown>): Promise<Record<string, string> | null> {
  const params = Object.fromEntries(new URLSearchParams(await req.text())) as Record<string, string>;
  const token = String(config.authToken ?? "");
  if (!token) return config.allowUnsigned === true ? params : null;
  const u = new URL(req.url);
  const url = `${String(config.publicUrl || u.origin).replace(/\/$/, "")}${u.pathname}${u.search}`;
  const expected = await twilioSignature(token, url, params);
  return req.headers.get("x-twilio-signature") === expected ? params : null;
}

function gather(config: Record<string, unknown>, say: string) {
  const lang = String(config.language || "en-US");
  const voice = config.voice ? ` voice="${xml(String(config.voice))}"` : "";
  return `<Gather input="speech" language="${xml(lang)}" speechTimeout="auto" action="/v1/twilio/gather" method="POST"><Say language="${xml(lang)}"${voice}>${xml(say)}</Say></Gather><Say language="${xml(lang)}"${voice}>${xml(String(config.goodbye || "Bye."))}</Say>`;
}

async function waitFor(turnId: string, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const t = app!.engine.getTurn(turnId) as { status: string; answer: string | null } | null;
    if (t && t.status !== "pending") return t.answer;
    await Bun.sleep(250);
  }
  return null;
}

const twilio: Module = {
  id: "twilio",
  name: "Phone calls (Twilio)",
  description: "Call a Twilio number to talk to the assistant. Allowed callers only; optionally run an action on each call (e.g. open the garage) and announce it.",
  settings: {
    authToken: { label: "Twilio auth token (checks request signatures)", type: "string", secret: true, env: "TWILIO_AUTH_TOKEN" },
    publicUrl: { label: "Public base URL Twilio calls (e.g. https://td.example.com)", type: "string", default: "" },
    callers: { label: "Allowed callers: {\"+420…\": {user, name, action: {tool, args, event}}}", type: "json", default: {} },
    language: { label: "Speech language (Twilio code)", type: "string", default: "en-US" },
    voice: { label: "Twilio voice (optional, e.g. Google.cs-CZ-Standard-A)", type: "string", default: "" },
    greeting: { label: "What it says when there's no action", type: "string", default: "Hello, what can I do?" },
    goodbye: { label: "What it says when the caller is silent", type: "string", default: "Bye." },
    conversation: { label: "Keep listening after the first line", type: "boolean", default: true },
    allowUnsigned: { label: "Accept unsigned requests (testing only)", type: "boolean", default: false },
  },
  init(a) { app = a; },
  routes: [
    {
      method: "POST", path: "//v1/twilio/voice", auth: "public",
      async handle(req, ctx) {
        const p = await verified(req, ctx.config);
        if (!p) return new Response("bad signature", { status: 403 });
        const caller = (ctx.config.callers as Record<string, Caller> | undefined)?.[p.From ?? ""];
        if (!caller) return twiml(`<Reject reason="rejected"/>`);
        let line = String(ctx.config.greeting);
        if (caller.action) {
          let result = "";
          try {
            result = String(await app!.registry.runTool(caller.action.tool, caller.action.args ?? {}, { user: app!.settings.user(caller.user), channel: "phone", sessionId: `phone:${p.CallSid}`, lang: String(ctx.config.language).slice(0, 2) }));
          } catch (e) { result = `error: ${(e as Error).message}`; }
          const event = caller.action.event ?? `${caller.action.tool} done`;
          line = (await announce(app!, { event: result.startsWith("error") ? `${event} failed: ${result}` : event, mode: "remark", channel: "phone", lang: String(ctx.config.language).slice(0, 2) })).text;
        }
        if (ctx.config.conversation === false) return twiml(`<Say language="${xml(String(ctx.config.language))}">${xml(line)}</Say>`);
        return twiml(gather(ctx.config, line));
      },
    },
    {
      method: "POST", path: "//v1/twilio/gather", auth: "public",
      async handle(req, ctx) {
        const p = await verified(req, ctx.config);
        if (!p) return new Response("bad signature", { status: 403 });
        const caller = (ctx.config.callers as Record<string, Caller> | undefined)?.[p.From ?? ""];
        if (!caller) return twiml(`<Reject/>`);
        const text = (p.SpeechResult ?? "").trim();
        if (!text) return twiml(`<Say language="${xml(String(ctx.config.language))}">${xml(String(ctx.config.goodbye))}</Say>`);
        const res = await app!.engine.turn({ channel: "phone", text, user: caller.user ?? null, session: p.CallSid, lang: String(ctx.config.language).slice(0, 2), context: { caller: caller.name ?? p.From } });
        let answer = res.answer ?? "";
        if (res.status === "pending") answer = (await waitFor(res.turnId, 25_000)) ?? (String(ctx.config.language).startsWith("cs") ? "Ještě na tom pracuju, pošlu ti to." : "Still working on it; I'll send it to you.");
        else if (res.followUp) answer = `${answer} ${(await waitFor(res.followUp, 25_000)) ?? ""}`.trim();
        return twiml(gather(ctx.config, answer || "…"));
      },
    },
  ],
};

export default twilio;
