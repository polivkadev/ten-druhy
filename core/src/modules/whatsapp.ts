// WhatsApp as a channel, through Baileys (a linked device on a spare number: free, but unofficial,
// so the number could be banned). Install it next to the core:  bun add baileys
// Link it: enable the module, open the admin UI → WhatsApp → scan the QR code with WhatsApp on that phone.
// Only numbers in `allowed` are answered; late answers and confirmations come back in the same chat.
import type { App } from "../app.ts";
import type { Module } from "../types.ts";

let app: App | null = null;
let sock: any = null;
let qr: string | null = null;
let status = "off";

export interface WaSocket { sendMessage(jid: string, content: { text: string }): Promise<unknown> }
/** Downloads a message's media (voice note, photo, file); given by the Baileys glue, absent in tests */
export type MediaFetch = (msg: any) => Promise<Uint8Array>;

const digits = (jid: string) => jid.split("@")[0].split(":")[0].replace(/\D/g, "");

// ---------- questions from outside (e.g. a Claude Code session) and their answers ----------
// An agent asks a person something on WhatsApp; the person's reply (a reply to that message, or simply the
// next message while a question is open) is kept as the answer instead of starting a chat with the assistant.
export interface Question { id: string; number: string; text: string; from: string; msgId: string | null; created: string; answer?: string; answered?: string }
const QUESTION_TTL = 24 * 3600e3;
// open and answered questions live in the module's store (SQLite rows); old ones from settings move over once
const questions = (a: App) => {
  const st = a.store("whatsapp");
  const legacy = a.settings.get<Question[] | null>("whatsapp.questions", null);
  if (legacy) { for (const q of legacy) st.put("questions", q.id, q); a.settings.set("whatsapp.questions", null); }
  st.prune("questions", { olderThanDays: 7 });
  return st.values<Question>("questions", { oldestFirst: true });
};
const saveQuestions = (a: App, qs: Question[]) => { const st = a.store("whatsapp"); for (const q of qs.slice(-100)) st.put("questions", q.id, q); };
/** A user id (or a number) → the WhatsApp number, from the allowed list */
export function numberFor(config: Record<string, unknown>, to: string): string | null {
  const allowed = (config.allowed ?? {}) as Record<string, string | null>;
  const d = to.replace(/\D/g, "");
  if (d && d in allowed) return d;
  return Object.entries(allowed).find(([, u]) => u === to)?.[0] ?? null;
}
const checked = new Map<string, { exists: boolean; jid: string }>();
export async function sendTo(a: App, s: WaSocket, config: Record<string, unknown>, to: string, text: string) {
  const number = numberFor(config, to);
  if (!number) throw new Error(`${to} isn't in the WhatsApp allowed list`);
  // check the number is on WhatsApp (once per number) and use the address WhatsApp gives back
  let dest = `${number}@s.whatsapp.net`;
  const check = (s as any).onWhatsApp as undefined | ((...n: string[]) => Promise<{ exists: boolean; jid: string }[] | undefined>);
  if (check) {
    const known = checked.get(number) ?? await check(number).then((r) => r?.[0]).catch(() => undefined);
    if (known) { checked.set(number, known); if (!known.exists) throw new Error(`…${number.slice(-3)} isn't on WhatsApp`); dest = known.jid || dest; }
  }
  const sent = await s.sendMessage(dest, { text }) as { key?: { id?: string } } | undefined;
  return { number, msgId: sent?.key?.id ?? null };
}
/** Message a person from another module (alerts, packages): throws when WhatsApp isn't on or connected */
export async function messagePerson(to: string, text: string) {
  if (!app || !sock || status !== "connected") throw new Error("WhatsApp isn't connected");
  return sendTo(app, sock, app.registry.config(app.registry.get("whatsapp")!), to, text);
}
export const whatsappReady = () => !!(app && sock && status === "connected" && app.settings.enabledModules().includes("whatsapp"));
export async function askPerson(a: App, s: WaSocket, config: Record<string, unknown>, to: string, text: string, from = "Claude Code") {
  const id = crypto.randomUUID().slice(0, 8);
  const body = `❓ ${from}: ${text}\n\n(Odpověz na tuhle zprávu, předám to.)`;
  const { number, msgId } = await sendTo(a, s, config, to, body);
  saveQuestions(a, [...questions(a), { id, number, text, from, msgId, created: new Date().toISOString() }]);
  return { id };
}
export const questionById = (a: App, id: string) => questions(a).find((q) => q.id === id) ?? null;
/** If this message answers an open question, record it and return the question */
export function takeAnswer(a: App, number: string, text: string, quotedId: string | null): Question | null {
  const qs = questions(a);
  const open = qs.filter((q) => q.number === number && !q.answer && Date.now() - Date.parse(q.created) < QUESTION_TTL);
  const q = (quotedId && open.find((x) => x.msgId === quotedId)) || open.at(-1);
  if (!q) return null;
  q.answer = text; q.answered = new Date().toISOString();
  saveQuestions(a, qs);
  return q;
}

/** One incoming message: allowed? → turn → reply. Exported for tests. */
export async function handleIncoming(a: App, s: WaSocket, config: Record<string, unknown>, msg: { key: { remoteJid?: string | null; remoteJidAlt?: string | null; fromMe?: boolean | null; id?: string | null }; message?: any }, media?: MediaFetch) {
  const jid = msg.key.remoteJid ?? "";
  if (msg.key.fromMe || !jid || jid.endsWith("@g.us") || jid === "status@broadcast") return null;
  const allowed = (config.allowed ?? {}) as Record<string, string | null>;
  // WhatsApp may address a chat by phone number (@s.whatsapp.net) or by LID (@lid); the other form is in remoteJidAlt
  const jids = [jid, msg.key.remoteJidAlt].filter(Boolean) as string[];
  // a LID with no phone number next to it: ask the socket's LID ↔ number map
  if (jid.endsWith("@lid") && !msg.key.remoteJidAlt) {
    const pn = await (s as any).signalRepository?.lidMapping?.getPNForLID?.(jid).catch(() => null);
    if (pn) jids.push(pn);
  }
  const number = jids.map((j) => digits(j)).find((d) => d in allowed);
  if (!number) { console.warn(`whatsapp: message from a number that isn't allowed (${jids.map((j) => "…" + digits(j).slice(-3) + j.slice(j.indexOf("@"))).join(", ")})`); return null; }
  const m = msg.message ?? {};
  let text: string = m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.documentMessage?.caption ?? m.videoMessage?.caption ?? "";

  // "/new": forget this conversation and start fresh
  if (text.trim() === "/new") {
    a.db.query("DELETE FROM messages WHERE session_id = ?").run(`whatsapp:${number}`);
    const cc = a.settings.get("claude-code.sessions", {} as Record<string, string>);
    for (const k of Object.keys(cc)) if (k.endsWith(`|whatsapp:${number}`)) delete cc[k];
    a.settings.set("claude-code.sessions", cc);
    await s.sendMessage(jid, { text: String(config.newReply || "🧹 New conversation.") });
    return null;
  }

  // Voice notes → speech-to-text (Speech module); photos and files → saved where the agents can read them
  if (m.audioMessage && media) {
    const speech = a.settings.enabledModules().includes("speech-hlas") ? await import("./speech-hlas.ts") : null;
    if (!speech) { await s.sendMessage(jid, { text: String(config.voiceNotesReply || "I can't listen to voice notes yet, please write.") }); return null; }
    const heard = await speech.stt(await media(msg), "voice.ogg", String(config.voiceLang || "cs")).catch(() => "");
    if (!heard) { await s.sendMessage(jid, { text: "🎙️ ?" }); return null; }
    await s.sendMessage(jid, { text: `🎙️ ${heard}` });
    text = heard;
  } else if ((m.imageMessage || m.documentMessage || m.videoMessage) && media) {
    const kind = m.imageMessage ? "image" : m.videoMessage ? "video" : "document";
    const mime = String((m.imageMessage ?? m.videoMessage ?? m.documentMessage)?.mimetype ?? "");
    const ext = m.documentMessage?.fileName?.split(".").pop() ?? (mime.split("/")[1] ?? "bin").split(";")[0];
    const dir = String(config.mediaDir || "data/wa-media");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(dir, { recursive: true });
    const path = `${dir}/${new Date().toISOString().slice(0, 10)}-${(msg.key.id ?? crypto.randomUUID()).slice(0, 12)}.${ext}`;
    await Bun.write(path, await media(msg));
    text = `${text}\n[${kind} received, saved at ${path}${m.documentMessage?.fileName ? ` (${m.documentMessage.fileName})` : ""}]`.trim();
  }
  if (!text.trim()) return null;
  // an answer to a question someone (e.g. a Claude Code session) asked: keep it for them, don't start a chat
  const answered = takeAnswer(a, number, text.trim(), m.extendedTextMessage?.contextInfo?.stanzaId ?? null);
  if (answered) { await s.sendMessage(jid, { text: `✓ Předám (${answered.from}).` }); return null; }
  const res = await a.engine.turn({ channel: "whatsapp", text: text.trim(), user: allowed[number] ?? null, session: number, context: { jid } });
  if (res.answer) await s.sendMessage(jid, { text: res.answer });
  return res;
}

async function start(config: Record<string, unknown>) {
  let baileys: any;
  try { baileys = await import("baileys" as string); } catch {
    status = "the baileys package isn't installed (bun add baileys)";
    console.warn(`whatsapp: ${status}`);
    return;
  }
  const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage, makeCacheableSignalKeyStore } = baileys;
  const { state, saveCreds } = await useMultiFileAuthState(String(config.authDir || "data/whatsapp-auth"));
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  // When a phone can't decrypt a message ("Waiting for this message"), it asks for it again: keep what we sent so
  // the retry can be answered (kept in the store, so it works after a restart too), and count retries per message.
  const st = app!.store("whatsapp");
  const retries = new Map<string, unknown>();
  const msgRetryCounterCache = { get: (k: string) => retries.get(k), set: (k: string, v: unknown) => { retries.set(k, v); if (retries.size > 500) retries.delete(retries.keys().next().value!); }, del: (k: string) => { retries.delete(k); }, flushAll: () => retries.clear() };
  sock = makeWASocket({
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore ? makeCacheableSignalKeyStore(state.keys) : state.keys },
    ...(version ? { version } : {}), markOnlineOnConnect: false, syncFullHistory: false,
    msgRetryCounterCache,
    getMessage: async (key: { id?: string }) => (key.id ? st.get("sent", key.id) : null) ?? undefined,
  });
  const rawSend = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid: string, content: unknown, opts?: unknown) => {
    const sent = await rawSend(jid, content, opts);
    if (sent?.key?.id && sent.message) { st.put("sent", sent.key.id, sent.message); st.prune("sent", { keep: 300 }); }
    return sent;
  };
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", (u: any) => {
    if (u.qr) { qr = u.qr; status = "waiting for the QR code to be scanned"; }
    if (u.connection === "open") { qr = null; status = "connected"; }
    if (u.connection === "close") {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      status = code === DisconnectReason.loggedOut ? "logged out: delete the auth folder and link again" : "reconnecting";
      if (code !== DisconnectReason.loggedOut) setTimeout(() => start(config), 3000);
    }
  });
  sock.ev.on("messages.upsert", async ({ messages, type }: any) => {
    if (type !== "notify") return;
    for (const m of messages) {
      // the settings as they are now (numbers added after the connection started count too)
      try { await handleIncoming(app!, sock, app!.registry.config(app!.registry.get("whatsapp")!), m, async (x) => new Uint8Array(await downloadMediaMessage(x, "buffer", {}))); } catch (e) { console.error("whatsapp:", e); }
    }
  });
}

const whatsapp: Module = {
  id: "whatsapp",
  name: "WhatsApp",
  description: "Chat with the assistant on WhatsApp through a linked device (Baileys). Only allowed numbers; late answers arrive in the same chat.",
  category: "channels",
  help: 'WhatsApp through a linked device on a spare number (Baileys): free and no Meta account, but unofficial. Only the numbers you allow get answers. Link it by scanning the QR code on the WhatsApp page after a restart. For the official API, use an endpoint with the WhatsApp Cloud API preset instead.',
  docs: "channels.md",
  settings: {
    allowed: { label: "Allowed numbers → user id: {\"420777123456\": \"pavel\"}", type: "json", default: {} },
    authDir: { label: "Where the WhatsApp login is kept", type: "string", default: "data/whatsapp-auth" },
    voiceNotesReply: { label: "Reply to voice notes when speech isn't set up", type: "string", default: "I can't listen to voice notes yet, please write." },
    voiceLang: { label: "Language of voice notes", type: "string", default: "cs" },
    mediaDir: { label: "Where received photos and files are saved", type: "string", default: "data/wa-media" },
    newReply: { label: "Reply to /new", type: "string", default: "🧹 New conversation." },
  },
  async init(a) {
    app = a;
    // Late answers (deep agent, hand-offs) for WhatsApp turns
    a.engine.listeners.add(async (p) => {
      const jid = (p.context as { jid?: string } | null)?.jid;
      if (p.channel === "whatsapp" && jid && sock && p.answer) await sock.sendMessage(jid, { text: String(p.answer) });
    });
    if (a.settings.enabledModules().includes("whatsapp") && process.env.TD_NO_CHANNELS !== "1") {
      await start(a.registry.config(a.registry.get("whatsapp")!));
    }
  },
  routes: [
    { method: "GET", path: "/status", auth: "admin", handle: () => Response.json({ status, qr, connected: status === "connected", number: sock?.user?.id ? String(sock.user.id).split(/[:@]/)[0] : null, name: sock?.user?.name ?? null }) },
    // message a person, or ask them something and collect the answer (used by the MCP tools)
    { method: "POST", path: "/send", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => ({})) as { to?: string; text?: string };
      if (!sock || status !== "connected") return Response.json({ error: "WhatsApp isn't connected" }, { status: 503 });
      if (!b.to || !b.text?.trim()) return Response.json({ error: "to and text are required" }, { status: 400 });
      try { await sendTo(app!, sock, app!.registry.config(app!.registry.get("whatsapp")!), b.to, b.text); return Response.json({ sent: true }); }
      catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
    } },
    { method: "POST", path: "/ask", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => ({})) as { to?: string; text?: string; from?: string };
      if (!sock || status !== "connected") return Response.json({ error: "WhatsApp isn't connected" }, { status: 503 });
      if (!b.to || !b.text?.trim()) return Response.json({ error: "to and text are required" }, { status: 400 });
      try { return Response.json(await askPerson(app!, sock, app!.registry.config(app!.registry.get("whatsapp")!), b.to, b.text, b.from || "Claude Code")); }
      catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
    } },
    { method: "GET", path: "/answer/:id", auth: "admin", async handle(req, ctx) {
      const wait = Math.min(Number(new URL(req.url).searchParams.get("wait")) || 0, 90) * 1000; // proxies (Cloudflare) cut requests at 100 s
      const end = Date.now() + wait;
      for (;;) {
        const q = questionById(app!, ctx.params.id);
        if (!q) return Response.json({ error: "no such question" }, { status: 404 });
        if (q.answer || Date.now() >= end) return Response.json({ id: q.id, question: q.text, answered: !!q.answer, answer: q.answer ?? null, at: q.answered ?? null });
        await Bun.sleep(2000);
      }
    } },
  ],
};

export default whatsapp;
