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

const digits = (jid: string) => jid.split("@")[0].split(":")[0].replace(/\D/g, "");

/** One incoming message: allowed? → turn → reply. Exported for tests. */
export async function handleIncoming(a: App, s: WaSocket, config: Record<string, unknown>, msg: { key: { remoteJid?: string | null; remoteJidAlt?: string | null; fromMe?: boolean | null }; message?: any }) {
  const jid = msg.key.remoteJid ?? "";
  if (msg.key.fromMe || !jid || jid.endsWith("@g.us") || jid === "status@broadcast") return null;
  const allowed = (config.allowed ?? {}) as Record<string, string | null>;
  // WhatsApp may address a chat by phone number (@s.whatsapp.net) or by LID (@lid); the other form is in remoteJidAlt
  const number = [jid, msg.key.remoteJidAlt].filter(Boolean).map((j) => digits(j!)).find((d) => d in allowed);
  if (!number) return null;
  const text: string = msg.message?.conversation ?? msg.message?.extendedTextMessage?.text ?? msg.message?.imageMessage?.caption ?? "";
  if (!text.trim()) {
    if (msg.message?.audioMessage) await s.sendMessage(jid, { text: String(config.voiceNotesReply || "I can't listen to voice notes yet, please write.") });
    return null;
  }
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
  const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;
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
      try { await handleIncoming(app!, sock, config, m); } catch (e) { console.error("whatsapp:", e); }
    }
  });
}

const whatsapp: Module = {
  id: "whatsapp",
  name: "WhatsApp",
  description: "Chat with the assistant on WhatsApp through a linked device (Baileys). Only allowed numbers; late answers arrive in the same chat.",
  settings: {
    allowed: { label: "Allowed numbers → user id: {\"420777123456\": \"pavel\"}", type: "json", default: {} },
    authDir: { label: "Where the WhatsApp login is kept", type: "string", default: "data/whatsapp-auth" },
    voiceNotesReply: { label: "Reply to voice notes", type: "string", default: "I can't listen to voice notes yet, please write." },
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
    { method: "GET", path: "/status", auth: "admin", handle: () => Response.json({ status, qr }) },
  ],
};

export default whatsapp;
