// Away mode: "jedeme pryč" turns off the things that make no sense in an empty house (the Christmas tree, its
// schedule, reminders said in the office…) and keeps notifications from being spoken; "jsme doma" puts back
// exactly what was on before. Which entities, and what happens to notifications, are settings. Turned on by hand:
// from the map, or by voice/WhatsApp through the away_mode tool.
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

export interface AwayState { on: boolean; since: string | null; by: string | null; restore: string[] }

let app: App | null = null;
const OFF: AwayState = { on: false, since: null, by: null, restore: [] };
const store = () => app!.store("away");
const cfg = () => app!.registry.config(app!.registry.get("away")!);

/** Is away mode on? (false when the module is off) */
export function awayState(): AwayState {
  if (!app || !app.settings.enabledModules().includes("away")) return OFF;
  return store().get<AwayState>("state", "current") ?? OFF;
}
/** What notifications do while away: "push" (not spoken, pushed to the phone), "silent" or "normal" */
export const awayNotifications = (): "push" | "silent" | "normal" => (awayState().on ? (String(cfg().notifications || "push") as any) : "normal");

async function ha() {
  const m = app!.registry.get("home-assistant");
  if (!m || !app!.settings.enabledModules().includes("home-assistant")) throw new Error("the Home Assistant module isn't on");
  const { haClient } = await import("./home-assistant.ts");
  return haClient(app!.registry.config(m));
}
const list = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const domainOf = (e: string) => e.split(".")[0];
const offService = (e: string) => (["automation", "switch", "light", "input_boolean", "fan", "media_player", "climate", "siren"].includes(domainOf(e)) ? "turn_off" : null);

export async function setAway(on: boolean, by: string | null = null) {
  const c = cfg(), now = awayState();
  if (on === now.on) return { ...now, changed: false };
  const client = await ha();
  const done: string[] = [], failed: string[] = [];
  let restore: string[] = [];
  if (on) {
    // remember what's on now, so coming home turns back on only that
    for (const e of list(c.turnOff)) {
      const st = await client.state(e).catch(() => null);
      if (!st || st.state === "unavailable") { failed.push(e); continue; }
      if (st.state !== "on") continue;
      const svc = offService(e);
      if (!svc) { failed.push(e); continue; }
      await client.call(domainOf(e), svc, { entity_id: e }).then(() => { restore.push(e); done.push(e); }).catch(() => failed.push(e));
    }
    for (const e of list(c.turnOn)) await client.call(domainOf(e), "turn_on", { entity_id: e }).then(() => done.push(e)).catch(() => failed.push(e));
  } else {
    for (const e of now.restore) await client.call(domainOf(e), "turn_on", { entity_id: e }).then(() => done.push(e)).catch(() => failed.push(e));
    for (const e of list(c.turnOn)) await client.call(domainOf(e), "turn_off", { entity_id: e }).then(() => done.push(e)).catch(() => failed.push(e));
    restore = [];
  }
  if (c.helper) await client.call("input_boolean", on ? "turn_on" : "turn_off", { entity_id: String(c.helper) }).catch(() => failed.push(String(c.helper)));
  const state: AwayState = on ? { on, since: new Date().toISOString(), by, restore } : OFF;
  store().put("state", "current", state);
  store().put("log", new Date().toISOString(), { on, by, done, failed });
  store().prune("log", { keep: 50 });
  // the light ring shows nothing while away; coming home shows what's waiting again
  try { const n = await import("./notifications.ts"); await n.notify("refresh", ""); } catch { /* notifications off */ }
  return { ...state, changed: true, done, failed };
}

// ---------- suggestions for the admin's picker: what an empty house doesn't need ----------
// speaks in the house (Ten druhý's own notifications aren't listed: away mode already keeps them quiet, and phone
// pushes stay useful on a trip)
const TALKS = /"(tts\.[a-z_]+|assist_satellite\.(announce|start_conversation)|ten_druhy\.announce|media_player\.play_media|notify\.alexa_media[a-z_0-9]*)"|alexa_media/i;
// started by someone at home (a button, a voice command, a tag): nothing happens when nobody's there anyway
const BY_HAND = (conf: any) => { const ts = conf?.triggers ?? conf?.trigger ?? []; return ts.length > 0 && ts.every((t: any) => ["event", "device", "conversation", "tag", "zha_event"].includes(t.trigger ?? t.platform) || /assist_satellite\.|last_removed_notification|_button|tlacitk/.test(JSON.stringify(t))); };
const SCHEDULE = /"(trigger|platform)":\s*"(time|time_pattern|sun)"/;
const LIGHTS = /"(light|switch)\.(turn_on|toggle)"|"action":\s*"(light|switch)\./;
const DECOR = /strom|vánoč|vanoc|christmas|xmas|\btree\b|dekor|svíčk|svick|girland|řetěz|retez|adventn/i;
const KEEP = /alarm|zabezpe|security|kamer|camera|kour|smoke|únik|unik|leak|mráz|mraz|frost|zalévání|zalevani|irrigation/i;

export async function suggestions() {
  const chosen = new Set(list(cfg().turnOff));
  const client = await ha();
  const states = await client.states();
  const out: { entity_id: string; name: string; state: string; reason: string }[] = [];
  await Promise.all(states.map(async (s) => {
    const e = s.entity_id, d = domainOf(e), name = String(s.attributes.friendly_name ?? e);
    if (chosen.has(e) || KEEP.test(`${e} ${name}`)) return;
    if ((d === "switch" || d === "light") && DECOR.test(`${e} ${name}`) && !/automatick|aktualizac|update|child_lock|led$/i.test(`${e} ${name}`))
      return void out.push({ entity_id: e, name, state: s.state, reason: "dekorace" });
    if (d !== "automation" || s.state !== "on" || !s.attributes.id) return;
    const raw = await client.req2(`/api/config/automation/config/${encodeURIComponent(String(s.attributes.id))}`).catch(() => null);
    if (BY_HAND(raw)) return;
    const conf = JSON.stringify(raw ?? {});
    if (DECOR.test(`${e} ${name}`)) return void out.push({ entity_id: e, name, state: s.state, reason: "dekorace podle rozvrhu" });
    // one level into the scripts it runs (a "morning message" script that speaks)
    let speaks = TALKS.test(conf);
    if (!speaks) for (const id of new Set([...conf.matchAll(/"script\.([a-z0-9_]+)"/g)].map((m) => m[1]).filter((x) => x !== "turn_on")))
      if (TALKS.test(JSON.stringify(await client.req2(`/api/config/script/config/${id}`).catch(() => null) ?? {}))) { speaks = true; break; }
    if (speaks) return void out.push({ entity_id: e, name, state: s.state, reason: "mluví v domě" });
    if (SCHEDULE.test(conf) && LIGHTS.test(conf)) return void out.push({ entity_id: e, name, state: s.state, reason: "zapíná světla nebo zásuvky podle času" });
  }));
  return out.sort((a, b) => a.reason.localeCompare(b.reason) || a.name.localeCompare(b.name, "cs"));
}

const away: Module = {
  id: "away",
  name: "Away mode",
  description: "\"Jedeme pryč\": turns off what an empty house doesn't need and keeps notifications quiet; \"jsme doma\" puts it all back.",
  category: "home",
  help: "When you leave for a trip, away mode turns off the entities you list (the Christmas tree and its schedule, automations that talk to you at home…) and remembers which of them were on. Notifications aren't spoken in the empty house: they go to the phone instead, or nowhere. Coming home turns back on exactly what was on before. Switch it on the map, or say \"jedeme pryč\" / \"jsme doma\" to the assistant (voice or WhatsApp). An optional input_boolean mirrors it so your own Home Assistant automations can check it.",
  settings: {
    turnOff: { label: "Turn off while away", type: "json", default: [], entities: { domains: ["automation", "switch", "light", "input_boolean", "fan", "media_player", "climate", "siren"], suggest: "/v1/m/away/suggest" }, help: "Automations, switches, lights… e.g. [\"automation.tree_schedule\", \"switch.christmas_tree\"]. Only those that were on are turned back on." },
    turnOn: { label: "Turn on while away", type: "json", default: [], entities: { domains: ["automation", "switch", "light", "input_boolean", "fan"] }, help: "e.g. a presence simulation automation; turned off again when you're back." },
    notifications: { label: "Notifications while away", type: "string", default: "push", help: "push (not spoken, sent to the phone as when nobody's in the room), silent (only remembered), normal." },
    helper: { label: "Mirror to (input_boolean.…)", type: "string", default: "", help: "Optional: on while away, for your own automations." },
  },
  init(a) { app = a; },
  tools: (): Tool[] => [{
    name: "away_mode",
    description: "Away mode for the house: on when the family leaves for a trip (\"jedeme pryč\", \"odjíždíme\"), off when they're back (\"jsme doma\"), or status. Turning it on switches off things like the Christmas tree and keeps notifications quiet; off puts them back.",
    kind: "write",
    parameters: { type: "object", properties: { action: { type: "string", enum: ["on", "off", "status"] } }, required: ["action"] },
    async run(args, ctx) {
      if (args.action === "status") return awayState();
      return setAway(args.action === "on", ctx.user?.name ?? ctx.user?.id ?? ctx.channel ?? null);
    },
  }],
  routes: [
    { method: "GET", path: "/suggest", auth: "admin", handle: async () => { try { return Response.json(await suggestions()); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); } } },
    { method: "GET", path: "/status", auth: "admin", handle: async () => Response.json({ ...awayState(), log: store().values("log", { limit: 10 }) }) },
    { method: "POST", path: "/set", auth: "admin", handle: async (req) => {
      const b = await req.json().catch(() => ({})) as { on?: boolean };
      try { return Response.json(await setAway(!!b.on, "admin")); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
    } },
  ],
};

export default away;
