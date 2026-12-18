// Notifications owned by the app, carried out by Home Assistant: a light-ring colour per kind,
// a spoken message on a voice satellite (only when someone is in the room and outside quiet hours),
// otherwise a push to a phone or watch. The list of active notifications lives here.
//
//   POST /v1/notifications {kind, action: show|clear|remind|refresh, message?}   (channel or admin key)
//   GET  /v1/notifications → {active, kinds, log}
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";
import { haClient, haStateStream } from "./home-assistant.ts";

/** "When this entity changes to …": from/to are states (or lists); `for` = seconds it must stay so.
 *  Changes from unavailable/unknown never count (HA restarts don't re-announce). */
export interface Trigger { entity: string; to?: string | string[]; from?: string | string[]; for?: number }
export interface Kind {
  id: string; name: string; color: [number, number, number]; message?: string; chore?: boolean; announce?: boolean;
  /** push to the phone/watch when nobody's in the room (default true) */ awayPush?: boolean;
  /** show it when any of these happens */ show?: Trigger[];
  /** clear it when any of these happens */ clear?: Trigger[];
}
export interface Active { kind: string; message: string; since: string }
type Action = { at: string; what: string; detail: Record<string, unknown> };

let app: App | null = null;
const log: Action[] = [];

const defaults = {
  kinds: [
    { id: "message", name: "Message", color: [255, 40, 40], announce: true, awayPush: false },
    { id: "dishwasher", name: "Dishwasher", color: [40, 90, 255], message: "The dishwasher is done.", chore: true, announce: true },
    { id: "washer", name: "Washer", color: [255, 170, 0], message: "The washer is done.", chore: true, announce: true },
  ] as Kind[],
};

function cfg(): Record<string, unknown> {
  const m = app!.registry.get("notifications")!;
  return app!.registry.config(m);
}
const kinds = (c: Record<string, unknown>) => (Array.isArray(c.kinds) ? c.kinds : defaults.kinds) as Kind[];
const active = (): Active[] => app!.settings.get("notifications.active", [] as Active[]);
const setActive = (a: Active[]) => app!.settings.set("notifications.active", a);

/** Optionally mirror the active kinds into an HA input_text (comma list), for automations that read it */
async function mirror(c: Record<string, unknown>) {
  const entity = c.mirror as string | undefined;
  if (!entity) return;
  await ha("input_text", "set_value", { entity_id: entity, value: active().map((a) => a.kind).join(",").slice(0, 255) });
}

function quiet(c: Record<string, unknown>, hour = new Date().getHours()) {
  const q = c.quietHours as [number, number] | undefined;
  if (!q) return false;
  return q[0] <= q[1] ? hour >= q[0] && hour < q[1] : hour >= q[0] || hour < q[1];
}

/** Runs an HA service, or records it when Home Assistant isn't set up (demo mode, tests) */
async function ha(domain: string, service: string, data: Record<string, unknown>) {
  log.unshift({ at: new Date().toISOString(), what: `${domain}.${service}`, detail: data });
  log.length = Math.min(log.length, 50);
  const haMod = app!.registry.get("home-assistant");
  if (!haMod || !app!.settings.enabledModules().includes("home-assistant")) return { dryRun: true };
  await haClient(app!.registry.config(haMod)).call(domain, service, data);
  return { dryRun: false };
}

async function present(c: Record<string, unknown>): Promise<boolean> {
  const p = c.presence as { entity?: string; state?: string } | undefined;
  if (!p?.entity) return true;
  const haMod = app!.registry.get("home-assistant");
  if (!haMod || !app!.settings.enabledModules().includes("home-assistant")) return true;
  const s = await haClient(app!.registry.config(haMod)).state(p.entity).catch(() => null);
  return s?.state === (p.state ?? "on");
}

async function showRing(c: Record<string, unknown>) {
  const ring = c.ring as string | undefined;
  if (!ring) return;
  const list = active(), top = list[list.length - 1];
  const k = top && kinds(c).find((x) => x.id === top.kind);
  const { awayNotifications } = await import("./away.ts");
  if (k && awayNotifications() !== "normal") { await ha("light", "turn_off", { entity_id: ring }); return; } // nobody home to see it
  if (k) await ha("light", "turn_on", { entity_id: ring, rgb_color: k.color, brightness_pct: Number(c.ringBrightness ?? 60) });
  else await ha("light", "turn_off", { entity_id: ring });
}

async function say(c: Record<string, unknown>, message: string, kind?: Kind): Promise<string> {
  if (!message || quiet(c)) return "quiet";
  // away mode: nobody's home to hear it; push it to the phone (if this kind may be pushed) or keep quiet
  const { awayNotifications } = await import("./away.ts");
  const awayMode = awayNotifications();
  if (awayMode === "silent") return "away";
  if (c.satellite && awayMode === "normal" && (await present(c))) {
    await ha("assist_satellite", "announce", { entity_id: c.satellite, message, preannounce: false });
    return "announced";
  }
  if (kind?.awayPush === false) return "ring only";
  const away = c.away as { notify?: string; title?: string } | undefined;
  if (away?.notify) {
    const [domain, service] = away.notify.split(".");
    await ha(domain, service, { message, ...(away.title ? { title: away.title } : {}) });
    return "pushed";
  }
  return "nowhere";
}

export async function notify(action: string, kindId: string, message?: string, announce = true) {
  const c = cfg();
  const list = active();
  if (action === "show") {
    const k = kinds(c).find((x) => x.id === kindId);
    if (!k) throw new Error(`no notification kind "${kindId}"`);
    const text = message?.trim() || k.message || k.name;
    setActive([...list.filter((a) => a.kind !== k.id), { kind: k.id, message: text, since: new Date().toISOString() }]);
    await mirror(c);
    await showRing(c);
    const spoken = announce && k.announce !== false ? await say(c, text, k) : "silent";
    return { active: active(), spoken };
  }
  if (action === "clear") {
    setActive(kindId === "all" ? [] : list.filter((a) => a.kind !== kindId));
    await mirror(c);
    await showRing(c);
    return { active: active() };
  }
  if (action === "remind") {
    const chores = list.filter((a) => kinds(c).find((k) => k.id === a.kind)?.chore);
    if (!chores.length) return { active: list, spoken: "nothing" };
    const prefix = String(c.remindPrefix ?? "Still waiting:");
    return { active: list, spoken: await say(c, `${prefix} ${chores.map((a) => a.message.replace(/\.$/, "")).join("; ")}.`) };
  }
  if (action === "refresh") { await showRing(c); return { active: list }; }
  throw new Error(`unknown action "${action}"`);
}

// ---------- triggers: the app watches HA states itself ----------
const asList = (v?: string | string[]) => (v === undefined ? null : Array.isArray(v) ? v : [v]);
export function matches(t: Trigger, entity: string, oldS: string | null, newS: string | null) {
  if (t.entity !== entity || newS === null || oldS === newS) return false;
  if (oldS === null || oldS === "unavailable" || oldS === "unknown") return false;
  const to = asList(t.to), from = asList(t.from);
  return (!to || to.includes(newS)) && (!from || from.includes(oldS));
}
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let stopStream: (() => void) | null = null;
export function onStateChange(entity: string, oldS: string | null, newS: string | null) {
  const c = cfg();
  const fire = (key: string, t: Trigger, run: () => Promise<unknown>) => {
    clearTimeout(timers.get(key)); timers.delete(key);
    if (!t.for) { run().catch((e) => console.error("notification trigger:", e)); return; }
    timers.set(key, setTimeout(() => { timers.delete(key); run().catch((e) => console.error("notification trigger:", e)); }, t.for * 1000));
  };
  // a pending "for" is cancelled when its entity changes again to something else
  for (const [key] of timers) if (key.endsWith(`|${entity}`)) { const t = findTrigger(key); if (t && !matches({ ...t, from: undefined }, entity, "x", newS)) { clearTimeout(timers.get(key)); timers.delete(key); } }
  for (const k of kinds(c)) {
    (k.show ?? []).forEach((t, i) => { if (matches(t, entity, oldS, newS)) fire(`show|${k.id}|${i}|${entity}`, t, () => notify("show", k.id)); });
    (k.clear ?? []).forEach((t, i) => { if (matches(t, entity, oldS, newS) && active().some((a) => a.kind === k.id)) fire(`clear|${k.id}|${i}|${entity}`, t, () => notify("clear", k.id)); });
  }
  ((c.remindWhen as Trigger[] | undefined) ?? []).forEach((t, i) => { if (matches(t, entity, oldS, newS)) fire(`remind|_|${i}|${entity}`, t, () => remindOnce()); });
}
function findTrigger(key: string): Trigger | undefined {
  const [what, kind, i] = key.split("|");
  if (what === "remind") return ((cfg().remindWhen as Trigger[] | undefined) ?? [])[Number(i)];
  const k = kinds(cfg()).find((x) => x.id === kind);
  return (what === "show" ? k?.show : k?.clear)?.[Number(i)];
}
let lastRemind = 0;
async function remindOnce() {
  const gap = Number(cfg().remindEveryMinutes ?? 30) * 60_000;
  if (Date.now() - lastRemind < gap) return;
  lastRemind = Date.now();
  await notify("remind", "");
}
function startTriggers() {
  stopStream?.(); stopStream = null;
  const haMod = app!.registry.get("home-assistant");
  if (!haMod || !app!.settings.enabledModules().includes("home-assistant")) return;
  const hasTriggers = kinds(cfg()).some((k) => k.show?.length || k.clear?.length) || ((cfg().remindWhen as unknown[]) ?? []).length;
  if (hasTriggers) stopStream = haStateStream(app!.registry.config(haMod), onStateChange);
}

const json = (b: unknown, status = 200) => Response.json(b, { status });

const notifications: Module = {
  id: "notifications",
  name: "Notifications",
  description: "Kinds of notifications with a light colour and a message; shown on a light ring, spoken on a satellite when someone is there, otherwise pushed to a phone. Carried out by Home Assistant (or logged in demo mode).",
  category: "home",
  help: "Kinds of notifications (washer done, a message…) with a colour and a message. Showing one lights the ring and says it in the room if someone's there (otherwise pushes it to a phone or watch), outside quiet hours. Home Assistant automations trigger them with the `ten_druhy.notify` service.",
  docs: "home-assistant.md",
  settings: {
    kinds: { label: "Kinds of notifications", type: "json", default: defaults.kinds, help: "Edit them on the Notifications page: colour, message, where it's said, and when it's shown and cleared." },
    ring: { label: "Light entity for the colour (e.g. light.echo_ring)", type: "string", default: "" },
    ringBrightness: { label: "Ring brightness %", type: "number", default: 60 },
    satellite: { label: "Voice satellite for announcements (assist_satellite.…)", type: "string", default: "" },
    presence: { label: "Someone is in the room: {entity, state}", type: "json", default: null },
    away: { label: "Otherwise push with: {notify: 'notify.mobile_app_…', title}", type: "json", default: null },
    quietHours: { label: "Quiet hours [from, to] (ring only)", type: "json", default: [22, 7] },
    remindWhen: { label: "Say what's still waiting when… (triggers)", type: "json", default: [], help: "e.g. [{\"entity\": \"binary_sensor.someone_in_office\", \"to\": \"on\", \"for\": 180}]" },
    remindEveryMinutes: { label: "Remind at most every … minutes", type: "number", default: 30 },
    remindPrefix: { label: "Reminder prefix", type: "string", default: "Still waiting:" },
    mirror: { label: "Mirror the active kinds into this HA input_text (optional)", type: "string", default: "" },
  },
  init(a) {
    app = a;
    if (a.settings.enabledModules().includes("notifications") && process.env.NODE_ENV !== "test") startTriggers();
  },
  tools: (): Tool[] => [
    {
      name: "notifications_active", description: "Active house notifications (what's waiting: dishwasher, washer, messages…).", kind: "read",
      parameters: { type: "object", properties: {} }, async run() { return active(); },
    },
    {
      name: "notifications_clear", description: "Clear one notification kind, or all.", kind: "write",
      parameters: { type: "object", properties: { kind: { type: "string", description: "kind id, or 'all'" } }, required: ["kind"] },
      async run(args) { return notify("clear", String(args.kind)); },
    },
  ],
  routes: [
    { method: "POST", path: "/reload", auth: "admin", handle: () => { startTriggers(); return json({ ok: true, watching: !!stopStream }); } },
    { method: "GET", path: "//v1/notifications", auth: "channel", handle: (_r, ctx) => json({ active: active(), kinds: kinds(ctx.config), log: log.slice(0, 20) }) },
    {
      method: "POST", path: "//v1/notifications", auth: "channel",
      async handle(req) {
        let b: Record<string, unknown>;
        try { b = await req.json() as Record<string, unknown>; } catch { return json({ error: "expected JSON" }, 400); }
        try {
          return json(await notify(String(b.action ?? "show"), String(b.kind ?? ""), typeof b.message === "string" ? b.message : undefined, b.announce !== false));
        } catch (e) { return json({ error: (e as Error).message }, 400); }
      },
    },
  ],
};

export const notificationLog = log;
export default notifications;
