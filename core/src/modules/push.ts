// Push notifications to paired apps: Expo push (the Android and iOS apps) and web push (the family web app on phones,
// iPads and computers). Late answers and notices for a person go to their devices. notifyPerson() is what other modules
// call for system messages: push first, WhatsApp when the person has no device that takes push.
import type { App, AppEvent } from "../app.ts";
import { pushTargets, setDevicePush } from "../devices.ts";
import type { Module } from "../types.ts";

let app: App | null = null;
const cfg = () => app!.registry.config(app!.registry.get("push")!);
const store = () => app!.store("push");

/** VAPID keys for web push: from the settings, or made once and kept */
async function vapid() {
  const c = cfg();
  if (c.vapidPublic && c.vapidPrivate) return { publicKey: String(c.vapidPublic), privateKey: String(c.vapidPrivate) };
  let k = store().get<{ publicKey: string; privateKey: string }>("state", "vapid");
  if (!k) {
    const wp = (await import("web-push" as string)).default;
    k = wp.generateVAPIDKeys() as { publicKey: string; privateKey: string };
    store().put("state", "vapid", k);
  }
  return k;
}

export interface PushMessage { title: string; text: string; data?: Record<string, unknown>; tag?: string }

/** Sends to every device of a person that takes push; returns how many got it */
export async function pushToUser(user: string, msg: PushMessage): Promise<number> {
  if (!app) return 0;
  let sent = 0;
  const targets = pushTargets(app.db, user);
  const expo = targets.filter((t) => t.push.kind === "expo");
  if (expo.length) {
    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify(expo.map((t) => ({ to: t.push.token, title: msg.title, body: msg.text, data: msg.data ?? {}, sound: "default", channelId: "default" }))),
    }).then((r) => r.json()).catch((e) => ({ errors: [String(e)] })) as { data?: { status: string; details?: { error?: string } }[] };
    (res.data ?? []).forEach((r, i) => {
      if (r.status === "ok") sent++;
      else if (r.details?.error === "DeviceNotRegistered") setDevicePush(app!.db, expo[i].id, null);
    });
  }
  const web = targets.filter((t) => t.push.kind === "web");
  if (web.length) {
    const wp = (await import("web-push" as string)).default;
    const k = await vapid();
    const subject = String(cfg().subject || "mailto:admin@localhost");
    for (const t of web) {
      try {
        await wp.sendNotification(t.push.token, JSON.stringify({ title: msg.title, body: msg.text, data: msg.data ?? {}, tag: msg.tag }), { vapidDetails: { subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 3600 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) setDevicePush(app.db, t.id, null); // the browser dropped the subscription
        else console.warn("push: web push failed", code ?? (e as Error).message);
      }
    }
  }
  return sent;
}

/** A system message for a person: push to their devices, else WhatsApp (when that module is on and knows them) */
export async function notifyPerson(user: string, msg: PushMessage): Promise<"push" | "whatsapp" | "none"> {
  if (app?.settings.enabledModules().includes("push") && await pushToUser(user, msg).catch(() => 0) > 0) return "push";
  try {
    const { whatsappReady, messagePerson } = await import("./whatsapp.ts");
    if (whatsappReady()) { await messagePerson(user, msg.title && !msg.text.startsWith(msg.title) ? `${msg.title}\n${msg.text}` : msg.text); return "whatsapp"; }
  } catch { /* not on WhatsApp either */ }
  return "none";
}

const push: Module = {
  id: "push",
  name: "Push notifications",
  description: "Sends late answers and notices to the paired apps as push notifications; system messages go to push first, WhatsApp second.",
  category: "channels",
  help: "Pair a phone, watch or the family web app (Users → Devices → pair), and its push notifications arrive here. The Android and iOS apps use Expo's push service (free, no setup). The web app uses web push: the keys are made automatically.",
  settings: {
    answers: { label: "Push late answers to the app", type: "boolean", default: true, help: "When the deep agent answers a question asked in the app." },
    subject: { label: "Contact for web push (mailto: or https:)", type: "string", default: "", help: "Browsers' push services want a contact. Empty = mailto:admin@localhost." },
    vapidPublic: { label: "Web push public key", type: "string", default: "", help: "Empty = made automatically." },
    vapidPrivate: { label: "Web push private key", type: "string", default: "", secret: true },
  },
  init(a) {
    app = a;
    a.events.on((e: AppEvent) => {
      if (!e.user || !a.settings.enabledModules().includes("push")) return;
      if (e.type === "answer" && cfg().answers === false) return;
      if (e.type === "today") return;
      const title = e.title ?? (e.type === "answer" ? "Ten druhý" : e.type === "alert" ? "⚠️ Ten druhý" : "Ten druhý");
      pushToUser(e.user, { title, text: String(e.text ?? ""), data: { type: e.type, ...(e.data ?? {}) } }).catch((err) => console.warn("push:", err.message));
    });
  },
  routes: [
    { method: "GET", path: "/vapid", auth: "channel", handle: async () => Response.json({ publicKey: (await vapid()).publicKey }) },
    { method: "POST", path: "/test", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => ({})) as { user?: string; text?: string };
      if (!b.user) return Response.json({ error: "user is required" }, { status: 400 });
      return Response.json({ via: await notifyPerson(b.user, { title: "Ten druhý", text: b.text || "Test upozornění 👋" }) });
    } },
  ],
};

export default push;
