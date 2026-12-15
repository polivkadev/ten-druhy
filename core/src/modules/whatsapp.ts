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

/** One incoming message: allowed? → turn → reply. Exported for tests. */
export async function handleIncoming(a: App, s: WaSocket, config: Record<string, unknown>, msg: { key: { remoteJid?: string | null; remoteJidAlt?: string | null; fromMe?: boolean | null; id?: string | null }; message?: any }, media?: MediaFetch) {
  const jid = msg.key.remoteJid ?? "";
  if (msg.key.fromMe || !jid || jid.endsWith("@g.us") || jid === "status@broadcast") return null;
  const allowed = (config.allowed ?? {}) as Record<string, string | null>;
  // WhatsApp may address a chat by phone number (@s.whatsapp.net) or by LID (@lid); the other form is in remoteJidAlt
  const number = [jid, msg.key.remoteJidAlt].filter(Boolean).map((j) => digits(j!)).find((d) => d in allowed);
  if (!number) return null;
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
  const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } = baileys;
  const { state, saveCreds } = await useMultiFileAuthState(String(config.authDir || "data/whatsapp-auth"));
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  sock = makeWASocket({ auth: state, ...(version ? { version } : {}), markOnlineOnConnect: false, syncFullHistory: false });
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
      try { await handleIncoming(app!, sock, config, m, async (x) => new Uint8Array(await downloadMediaMessage(x, "buffer", {}))); } catch (e) { console.error("whatsapp:", e); }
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
  ],
};

export default whatsapp;
