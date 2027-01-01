// The house map: a hand-drawn plan of your home with live Home Assistant state and controls.
// The front end (core/web/map) draws floors, rooms, lights at their real spots, blinds on the windows, doors,
// appliances in room cards, the robot vacuum in its room, docks, a calendar note and "done" seals, in a sketchy
// ink style. The house itself is data (setting `house`), the server keeps a live slice of HA (WebSocket),
// lets browsers call only the actions the house allows, and adds new lights/blinds from HA areas by itself.
// Mounted at /map on the main host and at "/" on its own hostnames (skin per host: parchment or plain).
import type { App } from "../app.ts";
import { BUILD } from "../build.ts";
import type { Module, Tool } from "../types.ts";

let app: App | null = null;

// ---------- the house data (same shape as Mapa domu's house.js) ----------
export interface HouseData {
  W: number; H: number;
  PEOPLE: { id: string; name: string }[];
  FLOORS: any[];
  INFO: Record<string, Record<string, string>>;
  ROBOT?: any; ROVER_DOCK?: any; DOCK?: any;
  GLOBAL?: string[];
  CALENDARS?: [string, string][];
  IGNORE?: string[];
}
const EMPTY: HouseData = { W: 1000, H: 700, PEOPLE: [], FLOORS: [], INFO: {}, GLOBAL: ["sun.sun"], CALENDARS: [], IGNORE: [] };
const data = (): HouseData => ({ ...EMPTY, ...(app?.settings.get("house", null as HouseData | null) ?? {}) });

export function mergeLayout(h: HouseData, candidates: { entity_id: string; area_id: string | null }[]) {
  const out = JSON.parse(JSON.stringify(h.FLOORS));
  const placed = new Set<string>(h.IGNORE ?? []);
  for (const f of out) for (const r of f.rooms) { for (const l of r.lights || []) placed.add(l.id); for (const c of r.covers || []) placed.add(c); }
  const byArea = new Map<string, any>();
  for (const f of out) for (const r of f.rooms) for (const a of r.areas || []) if (!byArea.has(a)) byArea.set(a, r);
  const unplaced: string[] = [];
  const autoLights = new Map<any, string[]>();
  for (const c of candidates) {
    if (placed.has(c.entity_id)) continue;
    const r = c.area_id ? byArea.get(c.area_id) : null;
    if (!r) { unplaced.push(c.entity_id); continue; }
    if (c.entity_id.startsWith("light.")) { if (!autoLights.has(r)) autoLights.set(r, []); autoLights.get(r)!.push(c.entity_id); }
    else (r.covers ??= []).push(c.entity_id);
    placed.add(c.entity_id);
  }
  for (const [r, ids] of autoLights) {
    const [x, y, w, hh] = r.rect;
    const cols = Math.ceil(Math.sqrt(ids.length)), rows = Math.ceil(ids.length / cols);
    ids.forEach((id, i) => (r.lights ??= []).push({ id, x: Math.round(x + (w * ((i % cols) + 1)) / (cols + 1)), y: Math.round(y + hh * 0.62 + ((Math.floor(i / cols) - (rows - 1) / 2) * Math.min(90, hh / 4))), auto: true }));
  }
  return { floors: out, unplaced };
}

export function watchedEntities(h: HouseData, floors = h.FLOORS) {
  const ids = new Set<string>([...(h.GLOBAL ?? []), ...h.PEOPLE.map((p) => p.id), ...Object.values(h.ROBOT ?? {}).filter((v) => typeof v === "string") as string[]]);
  for (const f of floors) for (const r of f.rooms) { for (const l of r.lights || []) ids.add(l.id); for (const c of r.covers || []) ids.add(c); for (const s of r.switches || []) ids.add(s); for (const sc of r.screens || []) ids.add(sc.entity); }
  for (const i of Object.values(h.INFO)) for (const [k, v] of Object.entries(i)) if (k !== "name" && typeof v === "string") ids.add(v);
  for (const v of Object.values(h.DOCK?.status ?? {})) ids.add(v as string);
  for (const v of Object.values(h.ROBOT?.maps ?? {})) ids.add(v as string);
  for (const [id] of [...(h.DOCK?.selects ?? []), ...(h.DOCK?.switches ?? []), ...(h.DOCK?.buttons ?? [])]) ids.add(id);
  return ids;
}

export function allowedActions(h: HouseData, floors = h.FLOORS): Record<string, string[]> {
  const lights: string[] = [], covers: string[] = [], switches: string[] = [];
  for (const f of floors) for (const r of f.rooms) { lights.push(...(r.lights || []).map((l: any) => l.id)); covers.push(...(r.covers || [])); switches.push(...(r.switches || [])); }
  const garage = h.INFO.garage?.cover ? [h.INFO.garage.cover] : [];
  const vacuums = [h.ROBOT?.vacuum, h.INFO.rover?.vacuum].filter(Boolean) as string[];
  // TVs and monitors: every room's screens [{entity, name, x, y, rot, scale}] (and an older INFO.tv)
  const tv = [...(h.INFO.tv?.state ? [h.INFO.tv.state] : []), ...floors.flatMap((f) => f.rooms.flatMap((r: any) => (r.screens || []).map((sc: any) => sc.entity)))];
  return {
    "light.toggle": lights, "light.turn_on": lights, "light.turn_off": lights,
    "cover.open_cover": [...covers, ...garage], "cover.close_cover": [...covers, ...garage], "cover.stop_cover": [...covers, ...garage],
    "switch.toggle": [...switches, ...(h.INFO.garage?.light ? [h.INFO.garage.light] : []), ...(h.DOCK?.switches ?? []).map(([id]: any) => id)],
    "vacuum.start": vacuums, "vacuum.return_to_base": vacuums, "vacuum.pause": vacuums,
    "vacuum.set_fan_speed": h.ROBOT?.vacuum ? [h.ROBOT.vacuum] : [],
    "vacuum.clean_area": h.ROBOT?.vacuum ? [h.ROBOT.vacuum] : [],
    "select.select_option": [...(h.DOCK?.selects ?? []).map(([id]: any) => id), ...(h.INFO.rover?.mop ? [h.INFO.rover.mop] : [])],
    "button.press": (h.DOCK?.buttons ?? []).map(([id]: any) => id),
    "script.zaluzie_preset_dolu": covers,
    ...Object.fromEntries(["turn_on", "turn_off", "media_play_pause", "volume_up", "volume_down", "volume_mute"].map((sv) => [`media_player.${sv}`, tv])),
  };
}

/** house.js for the browser, generated from the data */
function houseModule(h: HouseData) {
  const j = (v: unknown) => JSON.stringify(v ?? null);
  return `export const W = ${j(h.W)};\nexport const H = ${j(h.H)};\nexport const PEOPLE = ${j(h.PEOPLE)};\nexport const FLOORS = ${j(h.FLOORS)};\n`
    + `export const INFO = ${j(h.INFO)};\nexport const ROBOT = ${j(h.ROBOT ?? { maps: {}, cleanable: {}, home: {} })};\nexport const ROVER_DOCK = ${j(h.ROVER_DOCK)};\n`
    + `export const DOCK = ${j(h.DOCK ?? { status: {}, selects: [], switches: [], buttons: [] })};\nexport const GLOBAL = ${j(h.GLOBAL ?? [])};\nexport const CALENDARS = ${j(h.CALENDARS ?? [])};\nexport const IGNORE = new Set(${j(h.IGNORE ?? [])});\n`;
}

// ---------- the live slice of Home Assistant ----------
type Slim = { s: string; a: Record<string, unknown>; lc: string };
const DROP_ATTRS = new Set(["entity_picture", "supported_features", "options", "fan_speed_list", "effect_list", "source_list", "sound_mode_list"]);
const states = new Map<string, Slim>();
const clients = new Set<import("bun").ServerWebSocket<unknown>>();
let layout: any[] = [], unplaced: string[] = [];
let WATCHED = new Set<string>(); let ALLOWED: Record<string, string[]> = {};
let haReady = false, ha: WebSocket | null = null, nextId = 1, backoff = 1000;
const pending = new Map<number, (m: any) => void>();
let registryTimer: ReturnType<typeof setTimeout> | undefined;
let lastData = "";

function slim(st: any): Slim {
  const a: Record<string, unknown> = {};
  const domain = st.entity_id.split(".")[0];
  for (const [k, v] of Object.entries(st.attributes ?? {})) {
    if (DROP_ATTRS.has(k) && !(domain === "select" && k === "options") && !(domain === "vacuum" && k === "fan_speed_list")) continue;
    a[k] = v;
  }
  return { s: st.state, a, lc: st.last_changed };
}
function broadcast(msg: unknown) { const t = JSON.stringify(msg); for (const c of clients) c.send(t); }
const haConf = () => { const m = app!.registry.get("home-assistant"); return m && app!.settings.enabledModules().includes("home-assistant") ? app!.registry.config(m) : null; };

function haSend(msg: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!ha || ha.readyState !== WebSocket.OPEN || !haReady) return reject(new Error("Home Assistant není připojený"));
    const id = nextId++; pending.set(id, resolve);
    ha.send(JSON.stringify({ id, ...msg }));
    setTimeout(() => pending.delete(id) && reject(new Error("timeout")), 15000);
  });
}
async function haRest(path: string) {
  const c = haConf()!;
  const r = await fetch(String(c.url).replace(/\/$/, "") + path, { headers: { authorization: `Bearer ${c.token}` } });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r;
}

async function refresh() {
  const h = data(); lastData = JSON.stringify(h);
  let candidates: { entity_id: string; area_id: string | null }[] = [];
  if (haReady) {
    const [ents, devs] = await Promise.all([haSend({ type: "config/entity_registry/list" }), haSend({ type: "config/device_registry/list" })]);
    const devArea = new Map((devs.result ?? []).map((d: any) => [d.id, d.area_id]));
    candidates = (ents.result ?? []).filter((e: any) => /^(light|cover)\./.test(e.entity_id) && !e.hidden_by && !e.disabled_by && !e.entity_category)
      .map((e: any) => ({ entity_id: e.entity_id, area_id: (e.area_id ?? devArea.get(e.device_id) ?? null) as string | null }));
  }
  const merged = mergeLayout(h, candidates);
  layout = merged.floors; unplaced = merged.unplaced;
  WATCHED = watchedEntities(h, layout); ALLOWED = allowedActions(h, layout);
  if (haReady) {
    const all = await haSend({ type: "get_states" });
    states.clear();
    for (const st of all.result ?? []) if (WATCHED.has(st.entity_id)) states.set(st.entity_id, slim(st));
  }
  broadcast(snapshot());
}

type Ev = { cal: string; kind: string; summary: string; start: string; end: string; allDay: boolean };
let agenda: Ev[] = [];
async function loadAgenda() {
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const out: Ev[] = [];
  for (const [cal, kind] of data().CALENDARS ?? []) {
    const days = kind === "events" ? 14 : kind === "birthdays" ? 7 : 240;
    const end = new Date(day0.getTime() + days * 864e5);
    try {
      const list = await (await haRest(`/api/calendars/${cal}?start=${day0.toISOString()}&end=${end.toISOString()}`)).json() as any[];
      const evs = list.map((e) => ({ cal, kind, summary: e.summary ?? "", start: e.start.dateTime ?? e.start.date, end: e.end.dateTime ?? e.end.date, allDay: !e.start.dateTime }));
      out.push(...(kind === "holidays" || kind === "school" ? evs.slice(0, 1) : evs));
    } catch { /* one calendar down */ }
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  if (JSON.stringify(out) !== JSON.stringify(agenda)) { agenda = out; broadcast({ type: "agenda", agenda }); }
}

// ---------- the "today" panel: what matters now, from every module that knows something ----------
const localDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
const evDay = (e: Ev) => (e.allDay ? e.start.slice(0, 10) : localDay(new Date(e.start)));
/** The last day an event covers (an all-day event's end date is exclusive) */
const evLastDay = (e: Ev) => {
  if (!e.allDay) return localDay(new Date(Date.parse(e.end) - 1));
  const d = new Date(`${e.end.slice(0, 10)}T12:00:00`); d.setDate(d.getDate() - 1); return localDay(d);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 864e5);
let summaryCache: { key: string; text: string; at: number } | null = null;

/** The "today" facts for the apps (GET /v1/me/today) */
export const todayFacts = (isAdmin: boolean) => buildToday(isAdmin, app!.registry.config(app!.registry.get("house-map")!));

async function buildToday(isAdmin: boolean, config: Record<string, unknown>) {
  const now = new Date(), today = localDay(), tomorrow = plusDays(1), hour = now.getHours();
  const evening = hour >= Number(config.eveningFrom ?? 17);
  const on = new Set(app!.settings.enabledModules());
  // events: what's still ahead today; in the evening also tomorrow
  // package entries in the calendar have their own section below
  // (a trip that started earlier and is still going counts as today)
  const family = agenda.filter((e) => e.kind === "events" && !e.summary.startsWith("📦"));
  const ongoing = (e: Ev) => evDay(e) <= today && evLastDay(e) >= today && (e.allDay || Date.parse(e.end) > now.getTime());
  const multi = (e: Ev) => evLastDay(e) > evDay(e);
  const events = family.filter((e) => ongoing(e) || (evening && evDay(e) === tomorrow))
    .map((e) => ({ title: e.summary, day: ongoing(e) ? "today" : "tomorrow", time: e.allDay || evDay(e) < today ? null : new Date(e.start).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }), allDay: e.allDay,
      from: multi(e) ? evDay(e) : undefined, until: multi(e) ? evLastDay(e) : undefined }));
  // packages: waiting for pickup, or arriving today or tomorrow, or on the way
  let packages: any[] = [];
  if (on.has("packages")) {
    const { currentPackages } = await import("./packages.ts");
    packages = currentPackages().map((p) => ({ key: p.key, shop: p.shop, what: p.what, carrier: p.carrier, status: p.status, place: p.status === "ready_for_pickup" ? p.pickupPlace : undefined, until: p.pickupUntil,
      when: p.expected === today ? "today" : p.expected === tomorrow ? "tomorrow" : p.expected ?? null }))
      .sort((a, b) => (a.status === "ready_for_pickup" ? 0 : a.when === "today" ? 1 : a.when === "tomorrow" ? 2 : 3) - (b.status === "ready_for_pickup" ? 0 : b.when === "today" ? 1 : b.when === "tomorrow" ? 2 : 3));
  }
  // school lunch: today until the afternoon, then the next school day
  let lunch: any = null;
  if (on.has("school-lunch")) {
    const m = app!.registry.get("school-lunch")!;
    const cfg = app!.registry.config(m);
    if (cfg.canteen && cfg.username && cfg.password) {
      try {
        const { menu } = await import("./school-lunch.ts");
        const days = await menu(cfg);
        const from = hour >= Number(config.lunchUntil ?? 14) ? tomorrow : today;
        const d = days.find((x) => x.date >= from && x.meals.length);
        if (d) lunch = { who: cfg.who || null, day: d.date === today ? "today" : d.date === tomorrow ? "tomorrow" : d.date, meals: d.meals.filter((x) => x.ordered).length ? d.meals.filter((x) => x.ordered || /pol[eé]v/i.test(x.type)) : d.meals.slice(0, 3) };
      } catch { /* the canteen is down: leave it out */ }
    }
  }
  // Škola OnLine: homework still to do, payments not paid, messages from school in the last day, unusual lessons
  let school: any = null;
  if (on.has("school-online")) {
    const cfg = app!.registry.config(app!.registry.get("school-online")!);
    if (cfg.username && cfg.password) {
      try {
        const { overview } = await import("./school-online.ts");
        const o = await overview(cfg);
        const nextDay = evening ? tomorrow : today;
        school = {
          who: o.who,
          // homework is done before its due day: show it only while there's still time (due tomorrow or later)
          homework: o.homework.filter((x) => !x.done && (!x.due || localDay(new Date(x.due)) > today)).map((x) => ({ subject: x.subject, task: x.task, due: x.due ? localDay(new Date(x.due)) : null })),
          payments: o.payments.map((x) => ({ title: x.title, amount: x.amount, due: x.due.slice(0, 10) })),
          messages: o.messages.filter((m) => Date.now() - Date.parse(m.date) < 24 * 3600e3).map((m) => ({ from: m.from, title: m.title })),
          special: o.days.filter((d) => d.date === nextDay).flatMap((d) => d.lessons.filter((l) => l.kind).map((l) => ({ day: d.date === today ? "today" : "tomorrow", time: l.from, subject: l.subject, kind: l.kind, note: l.note }))),
        };
        if (!school.homework.length && !school.payments.length && !school.messages.length && !school.special.length) school = null;
      } catch { /* Škola OnLine is down: leave it out */ }
    }
  }
  // what's waiting (notifications) and today's reminders
  const kinds = new Map<string, any>(((app!.registry.get("notifications") ? app!.registry.config(app!.registry.get("notifications")!).kinds : []) as any[] ?? []).map((k) => [k.id, k]));
  const notices = (on.has("notifications") ? app!.settings.get("notifications.active", [] as any[]) : []).map((a: any) => ({ name: kinds.get(a.kind)?.name ?? a.kind, message: a.message, color: kinds.get(a.kind)?.color ?? null }));
  // reminders people set ("remind me at 7"), not agent tasks (their text is instructions for an agent)
  const reminders = (on.has("reminders") ? app!.settings.get("reminders", [] as any[]) : []).filter((r: any) => r.kind !== "task" && localDay(new Date(r.at)) === today && Date.parse(r.at) > now.getTime())
    .map((r: any) => ({ time: new Date(r.at).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }), text: r.text }));
  // coming up: birthdays this week, holidays and school breaks within two weeks
  // coming up: family plans that take a whole day or more (trips, holidays away) in the next week, birthdays this
  // week, public holidays and school breaks within two weeks
  const soonFamily = family.filter((e) => (e.allDay || multi(e)) && evDay(e) > today && evDay(e) <= plusDays(Number(config.soonDays ?? 7)) && !(evening && evDay(e) === tomorrow));
  const soon = [...soonFamily, ...agenda.filter((e) => (e.kind === "birthdays" && evDay(e) <= plusDays(7)) || ((e.kind === "holidays" || e.kind === "school") && evDay(e) <= plusDays(14)))]
    .sort((a, b) => evDay(a).localeCompare(evDay(b)))
    .map((e) => ({ title: e.summary, kind: e.kind, day: evDay(e), until: multi(e) ? evLastDay(e) : undefined, inDays: daysBetween(today, evDay(e)), lastsDays: multi(e) ? daysBetween(evDay(e), evLastDay(e)) + 1 : undefined }));
  // homelab problems, for admins only
  let broken: any[] = [];
  if (isAdmin && on.has("homelab")) broken = (app!.store("homelab").get<{ results: any[] }>("state", "last")?.results ?? []).filter((r) => !r.ok).map((r) => ({ name: r.name, detail: r.detail }));
  let away: { on: boolean; since: string | null } | null = null;
  if (on.has("away")) { const { awayState } = await import("./away.ts"); const a = awayState(); away = { on: a.on, since: a.since }; }
  const facts = { events, packages, lunch, school, notices, reminders, soon, broken, away: away?.on ? { since: away.since } : undefined };
  // today's chores from the family sheet (in the evening tomorrow's), per person
  let chores: { day: "today" | "tomorrow"; week: string; people: { person: string; chores: string[] }[] } | null = null;
  if (on.has("chores")) {
    try {
      const m = await import("./chores.ts");
      const d = await m.day(m.dateFor(evening ? "tomorrow" : "today"));
      if (d.people.length) chores = { day: evening ? "tomorrow" : "today", week: d.week, people: d.people.map((p) => ({ person: p.person, chores: p.chores })) };
    } catch { /* the sheet is unreachable and never read: leave it out */ }
  }
  return { ...facts, chores, awayAvailable: !!away, evening, summary: await summarize(facts, evening) };
}

/** One or two sentences about the day from the announcer's model, called directly (no turn in Activity); cached until the facts change */
async function summarize(facts: Record<string, unknown>, evening: boolean): Promise<string | null> {
  const { broken: _b, ...rest } = facts as any;
  const STATUS: Record<string, string> = { ordered: "objednáno", shipped: "na cestě", out_for_delivery: "doručuje se dnes", ready_for_pickup: "ČEKÁ NA VYZVEDNUTÍ", unknown: "neznámo" };
  const forAll = { ...rest, packages: (rest.packages ?? []).map(({ key: _k, ...p }: any) => ({ ...p, status: STATUS[p.status] ?? p.status })) };
  const key = JSON.stringify({ ...forAll, evening });
  if (summaryCache && summaryCache.key === key && Date.now() - summaryCache.at < 3 * 3600e3) return summaryCache.text;
  const agent = app!.settings.agent("announcer") ?? app!.settings.agents()[0];
  const p = agent && app!.registry.provider(agent.provider);
  if (!p) return null;
  try {
    const r = await p.provider.chat({ model: agent!.model, tools: [], maxTokens: 160, temperature: 0.4, signal: AbortSignal.timeout(15_000),
      system: "You write the one-line note on the family's house map. Czech, warm and dry, one or two short sentences, at most 30 words. Only what's useful now: the next event, a package to pick up, lunch, what's waiting. Use each package's status exactly: only \"ČEKÁ NA VYZVEDNUTÍ\" means it can be picked up; \"na cestě\" means it hasn't arrived. Never invent anything; if nothing matters, say the day is calm.",
      messages: [{ role: "user", content: `Today is ${new Date().toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" })}; tomorrow is ${new Date(Date.now() + 864e5).toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" })}. ${evening ? "It's evening: mention tomorrow's events if there are any." : "It's daytime: focus on today."} Items in "soon" are inDays days away: only inDays 1 is tomorrow. Mention them if inDays is 0 or 1; family plans (kind \"events\", e.g. a trip, with until = the last day) also up to inDays 3, because people need to get ready. An event in \"events\" with from/until is a multi-day one already under way.\nFacts: ${JSON.stringify(forAll)}` }] }, p.config);
    const text = String(r.text ?? "").trim();
    if (text) summaryCache = { key, text, at: Date.now() };
    return text || null;
  } catch { return summaryCache?.text ?? null; }
}

const MACHINES = ["washer", "dryer", "dishwasher"] as const;
const done: Record<string, number> = {}, dismissed: Record<string, number> = {};
function trackDone(entity_id: string, oldS?: string, newS?: string) {
  const INFO = data().INFO;
  for (const k of ["washer", "dryer"] as const) if (INFO[k]?.phase === entity_id && newS === "finish" && oldS !== "finish") broadcast({ type: "done", machine: k, done, dismissed });
  if (INFO.dishwasher?.state === entity_id && newS === "finished" && oldS !== "finished") broadcast({ type: "done", machine: "dishwasher", done, dismissed });
  for (const k of MACHINES) {
    if (INFO[k]?.state !== entity_id) continue;
    const run = (x?: string) => x === "run" || x === "active"; // SmartThings / LocalThings
    if (run(newS)) delete done[k];
    else if (run(oldS) && newS && newS !== "pause") { done[k] = Date.now(); broadcast({ type: "done", machine: k, done, dismissed }); }
  }
}

let VERSION = "";
async function version() {
  if (VERSION) return VERSION;
  const h = new Bun.CryptoHasher("sha1");
  for (const f of ["app.js", "style.css", "skin-plain.css", "index.html"]) { const file = Bun.file(new URL(`../../web/map/${f}`, import.meta.url)); if (await file.exists()) h.update(await file.arrayBuffer()); }
  return (VERSION = h.digest("hex").slice(0, 12));
}
function snapshot() { return { type: "snapshot", version: VERSION, agenda, done, dismissed, states: Object.fromEntries(states), ha: haReady, layout, unplaced }; }

function connectHA() {
  const c = haConf();
  if (!c?.url || !c?.token) { refresh().catch(() => {}); return; }
  ha = new WebSocket(String(c.url).replace(/^http/, "ws").replace(/\/$/, "") + "/api/websocket");
  ha.onmessage = async (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.type === "auth_required") ha!.send(JSON.stringify({ type: "auth", access_token: c.token }));
    else if (m.type === "auth_ok") {
      haReady = true; backoff = 1000;
      await refresh().catch((e) => console.error("house-map refresh:", e));
      loadAgenda().catch(() => {});
      await haSend({ type: "subscribe_events", event_type: "state_changed" });
      for (const e of ["entity_registry_updated", "device_registry_updated", "area_registry_updated"]) await haSend({ type: "subscribe_events", event_type: e });
    } else if (m.type === "event" && /_registry_updated$/.test(m.event?.event_type)) {
      clearTimeout(registryTimer); registryTimer = setTimeout(() => refresh().catch(() => {}), 3000);
    } else if (m.type === "event" && m.event?.event_type === "state_changed") {
      const { entity_id, new_state } = m.event.data;
      if (!WATCHED.has(entity_id)) return;
      if (!new_state) { states.delete(entity_id); broadcast({ type: "state", id: entity_id, st: null }); return; }
      const s = slim(new_state);
      trackDone(entity_id, m.event.data.old_state?.state, new_state.state);
      states.set(entity_id, s); broadcast({ type: "state", id: entity_id, st: s });
    } else if (m.type === "result" && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  };
  ha.onclose = () => {
    if (haReady) broadcast({ type: "ha", ha: false });
    haReady = false;
    for (const [, r] of pending) r({ success: false, error: { message: "disconnected" } });
    pending.clear(); setTimeout(connectHA, backoff); backoff = Math.min(backoff * 2, 30000);
  };
  ha.onerror = () => {};
}

// ---------- HTTP ----------
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
function canControl(req: Request, config: Record<string, unknown>) {
  if (!process.env.TD_PROXY_SECRET) return true; // no proxy in front (local, demo): everyone may control
  const groups = (req.headers.get("remote-groups") ?? "").split(",").map((s) => s.trim());
  const allowed = (config.controlGroups as string[] | undefined) ?? ["family", "admins"];
  return groups.some((g) => allowed.includes(g));
}
function skinFor(req: Request, config: Record<string, unknown>) {
  const url = new URL(req.url);
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host).split(":")[0];
  return url.searchParams.get("skin") ?? (config.skinByHost as Record<string, string> | undefined)?.[host] ?? String(config.skin || "parchment");
}
const STATIC = new Set(["app.js", "style.css", "skin-plain.css", "vendor/rough.esm.js", "manifest.webmanifest", "icon.svg"]);

async function serve(req: Request, server: import("bun").Server, base: string, config: Record<string, unknown>): Promise<Response | undefined> {
  const url = new URL(req.url);
  if (base && url.pathname === base) return Response.redirect(new URL(base + "/" + url.search, url).toString(), 302);
  const path = url.pathname.slice(base.length).replace(/^\/+/, "");
  if (path === "ws") return server.upgrade(req, { data: { app: houseMap } }) ? undefined : new Response("upgrade failed", { status: 400 });
  if (path === "api/package-picked-up" && req.method === "POST") {
    if (!canControl(req, config)) return json({ error: "Na tohle nemáš oprávnění." }, 403);
    const b = await req.json().catch(() => ({})) as { key?: string };
    try { const { markPickedUp } = await import("./packages.ts"); markPickedUp({ key: b.key }); summaryCache = null; return json({ ok: true }); }
    catch (e) { return json({ error: (e as Error).message }, 404); }
  }
  if (path === "api/away" && req.method === "POST") {
    if (!canControl(req, config)) return json({ error: "Na tohle nemáš oprávnění." }, 403);
    const b = await req.json().catch(() => ({})) as { on?: boolean };
    try { const { setAway } = await import("./away.ts"); const r = await setAway(!!b.on, req.headers.get("remote-name") ?? req.headers.get("remote-user") ?? "mapa"); summaryCache = null; return json(r); }
    catch (e) { return json({ error: (e as Error).message }, 400); }
  }
  if (path === "api/today") {
    const proxied = !!process.env.TD_PROXY_SECRET && req.headers.get("x-td-proxy") === process.env.TD_PROXY_SECRET;
    const isAdmin = proxied && String(req.headers.get("remote-groups") ?? "").split(",").map((g) => g.trim()).includes("admins");
    return json(await buildToday(isAdmin, config));
  }
  if (path === "api/me") {
    const proxied = !!process.env.TD_PROXY_SECRET && req.headers.get("x-td-proxy") === process.env.TD_PROXY_SECRET;
    const groups = proxied ? String(req.headers.get("remote-groups") ?? "").split(",").map((g) => g.trim()) : [];
    return json({ user: req.headers.get("remote-name") ?? req.headers.get("remote-user") ?? null, control: canControl(req, config), admin: groups.includes("admins") && base !== "" });
  }
  if (path === "house.js") return new Response(houseModule(data()), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
  if (path === "api/call" && req.method === "POST") {
    if (!canControl(req, config)) return json({ error: "Na ovládání nemáš oprávnění." }, 403);
    let body: any; try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const key = `${body.domain}.${body.service}`;
    const ids: string[] = [body.entity_id].flat();
    if (!ALLOWED[key] || !ids.every((id) => ALLOWED[key].includes(id))) return json({ error: `not allowed: ${key}` }, 403);
    const d: Record<string, unknown> = {};
    if (key === "light.turn_on" && typeof body.data?.brightness_pct === "number") d.brightness_pct = Math.max(1, Math.min(100, Math.round(body.data.brightness_pct)));
    if (key === "light.turn_on" && typeof body.data?.color_temp_kelvin === "number") {
      const a = states.get(ids[0])?.a ?? {};
      d.color_temp_kelvin = Math.max(Number(a.min_color_temp_kelvin ?? 2000), Math.min(Number(a.max_color_temp_kelvin ?? 6500), Math.round(body.data.color_temp_kelvin)));
    }
    const rgb = body.data?.rgb_color;
    if (key === "light.turn_on" && Array.isArray(rgb) && rgb.length === 3 && rgb.every((v: unknown) => typeof v === "number")) d.rgb_color = rgb.map((v: number) => Math.max(0, Math.min(255, Math.round(v))));
    if (key === "vacuum.clean_area") {
      const areas = body.data?.cleaning_area_id;
      const ok = Object.values(data().ROBOT?.cleanable ?? {}).find((list: any) => Array.isArray(areas) && areas.length && areas.every((a: string) => list.includes(a)));
      if (!ok) return json({ error: "bad areas" }, 400);
      d.cleaning_area_id = areas;
    }
    if (key === "media_player.volume_mute") d.is_volume_muted = !!body.data?.is_volume_muted;
    const offered = (attr: string) => ids.every((id) => ((states.get(id)?.a?.[attr] as unknown[]) ?? []).includes(body.data?.[attr === "options" ? "option" : "fan_speed"]));
    if (key === "select.select_option") { if (!offered("options")) return json({ error: "bad option" }, 400); d.option = body.data.option; }
    if (key === "vacuum.set_fan_speed") { if (!offered("fan_speed_list")) return json({ error: "bad fan speed" }, 400); d.fan_speed = body.data.fan_speed; }
    let target: Record<string, unknown> | undefined = { entity_id: ids };
    if (key === "script.zaluzie_preset_dolu") {
      const tilt = Number(body.data?.tilt);
      if (![0, 75].includes(tilt)) return json({ error: "bad tilt" }, 400);
      Object.assign(d, { targets: ids, tilt }); target = undefined;
    }
    try {
      const r = await haSend({ type: "call_service", domain: body.domain, service: body.service, ...(target ? { target } : {}), service_data: d });
      return r.success ? json({ ok: true }) : json({ error: r.error?.message ?? "failed" }, 502);
    } catch (e) { return json({ error: (e as Error).message }, 503); }
  }
  if (path === "api/dismiss" && req.method === "POST") {
    const k = url.searchParams.get("machine") ?? "";
    if (!(MACHINES as readonly string[]).includes(k)) return json({ error: "no such machine" }, 400);
    delete done[k]; dismissed[k] = Date.now(); broadcast({ type: "done", done, dismissed });
    return json({ ok: true });
  }
  if (path === "api/robot-map") {
    const id = (data().ROBOT?.maps ?? {})[url.searchParams.get("floor") ?? ""];
    if (!id) return json({ error: "no such map" }, 404);
    try { const r = await haRest(`/api/image_proxy/${id}`); return new Response(r.body, { headers: { "content-type": r.headers.get("content-type") ?? "image/png", "cache-control": "private, max-age=300" } }); }
    catch { return json({ error: "map unavailable" }, 502); }
  }
  if (path === "api/ask" && req.method === "POST") {
    let body: any; try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const text = String(body.text ?? "").trim();
    if (!text) return json({ error: "text is required" }, 400);
    const remote = req.headers.get("remote-user");
    const user = remote && app!.settings.user(remote) ? remote : null;
    const res = await app!.engine.turn({ channel: String(config.channel || "map"), text, user, session: `map-${remote ?? "guest"}`, context: body.room ? { room: body.room } : undefined });
    let answer = res.answer;
    for (const id of [res.status === "pending" ? res.turnId : null, res.followUp].filter(Boolean) as string[]) {
      for (let i = 0; i < 120; i++) { const t = app!.engine.getTurn(id) as any; if (t && t.status !== "pending" && t.status !== "running") { answer = [answer, t.answer].filter(Boolean).join(" "); break; } await Bun.sleep(500); }
    }
    return json({ answer: answer ?? "", agent: res.agent });
  }
  // speech-to-text for the assistant's microphone (Gemini, run twice, kept only when both agree)
  if (path === "api/stt") {
    const g = app!.registry.get("gemini");
    if (!g || !app!.settings.enabledModules().includes("gemini")) return json({ error: "no speech-to-text" }, 404);
    if (req.method !== "POST") return json({ available: true });
    const { transcribe } = await import("./providers.ts");
    const buf = await req.arrayBuffer();
    if (buf.byteLength > 4 * 1024 * 1024) return json({ error: "too long" }, 413);
    try { return json(await transcribe(buf, (req.headers.get("content-type") ?? "audio/wav").split(";")[0], app!.registry.config(g))); }
    catch (e) { return json({ error: (e as Error).message }, 502); }
  }
  if (path === "healthz") return json({ ok: true, ha: haReady });
  if (path === "" || path === "index.html") {
    // in the app's own look the map is the app's front page, so it carries the app's name
    const title = skinFor(req, config) === "plain" ? "Ten druhý" : String(config.title || "Mapa domu");
    const html = (await Bun.file(new URL("../../web/map/index.html", import.meta.url)).text())
      .replace("<html", `<html data-skin="${skinFor(req, config).replace(/[^\w-]/g, "")}"`)
      .replace(/<title>[^<]*<\/title>/, `<title>${title.replace(/[<&]/g, "")}</title>`)
      .replace(/<h1>[^<]*<\/h1>/, `<h1>${title.replace(/[<&]/g, "")}</h1>`)
      .replace(/(href|src)="((?:app\.js|style\.css|skin-plain\.css))"/g, `$1="$2?v=${BUILD}"`);
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  if (STATIC.has(path)) {
    const f = Bun.file(new URL(`../../web/map/${path}`, import.meta.url));
    if (path === "app.js" && (await f.exists())) return new Response((await f.text()).replace('from "./house.js"', `from "./house.js?v=${BUILD}"`), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
    if (await f.exists()) return new Response(f, { headers: { "cache-control": "no-cache" } });
  }
  return new Response("Nenalezeno", { status: 404 });
}

// ---------- the robot vacuum by voice ----------
// "vysaj v obýváku, chodbě a koupelně": room names as people say them (any case ending, with or without
// diacritics) are matched to the rooms of the floor whose map the robot has loaded; "chodba" upstairs and
// downstairs are different rooms, the loaded map decides which one is meant.
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const stems = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !["pro", "the", "pokoj", "room"].includes(w)).map((w) => w.slice(0, Math.min(5, Math.max(3, w.length - 1))));
export function resolveRooms(house: HouseData, mapName: string, wanted: string[]) {
  const floors = (house.FLOORS ?? []) as any[];
  const robot = (house.ROBOT ?? {}) as any;
  const floor = floors.find((f) => fold(f.name) === fold(mapName) || fold(f.id) === fold(mapName));
  const cleanableOn = (f: any) => new Set<string>(robot.cleanable?.[f?.id] ?? (f?.rooms ?? []).flatMap((r: any) => r.areas ?? []));
  const roomsOf = (f: any) => (f?.rooms ?? []).filter((r: any) => (r.areas ?? []).some((a: string) => cleanableOn(f).has(a)));
  const keys = (r: any) => new Set([r.name, r.robot, r.id, ...(r.areas ?? [])].filter(Boolean).flatMap((x: string) => stems(String(x))));
  // a slip of one letter is fine ("kouplene" → koupelna): speech-to-text and typing both make them
  const near = (a: string, b: string) => {
    if (a.startsWith(b) || b.startsWith(a)) return true;
    const n = Math.min(a.length, b.length); if (n < 4) return false;
    a = a.slice(0, n); b = b.slice(0, n);
    let diff = 0; for (let i = 0; i < n; i++) if (a[i] !== b[i]) diff++;
    if (diff <= 1) return true;
    for (let i = 0; i < n - 1; i++) if (a[i] !== b[i]) return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // swapped letters
    return false;
  };
  const match = (rooms: any[], word: string) => { const ws = stems(word); const exact = rooms.filter((r) => ws.some((w) => [...keys(r)].some((k) => k.startsWith(w) || w.startsWith(k))));
    return exact.length ? exact : rooms.filter((r) => ws.some((w) => [...keys(r)].some((k) => near(w, k)))); };
  const found: any[] = [], elsewhere: { word: string; floor: string }[] = [], unknown: string[] = [];
  for (const word of wanted.filter((w) => w && w.trim())) {
    const here = match(roomsOf(floor), word);
    if (here.length) { for (const r of here) if (!found.includes(r)) found.push(r); continue; }
    const other = floors.find((f) => f !== floor && match(roomsOf(f), word).length);
    if (other) elsewhere.push({ word, floor: other.name }); else unknown.push(word);
  }
  const cleanable = cleanableOn(floor);
  const areas = [...new Set(found.flatMap((r) => (r.areas ?? []).filter((a: string) => cleanable.has(a))))];
  return { floor: floor?.name ?? mapName, rooms: found.map((r) => r.name), areas, elsewhere, unknown, all: [...cleanable] };
}
async function stateOf(entity?: string) { if (!entity) return null; try { return (await (await haRest(`/api/states/${entity}`)).json() as any).state as string; } catch { return null; } }
async function callHa(domain: string, service: string, data: Record<string, unknown>) {
  return haSend({ type: "call_service", domain, service, service_data: data });
}
const vacuumTools = (): Tool[] => {
  const robot = (data().ROBOT ?? {}) as any;
  if (!robot.vacuum) return [];
  return [
    {
      name: "vacuum_clean",
      description: "Send the robot vacuum to clean rooms. Pass the rooms exactly as the person named them, e.g. [\"obývák\", \"chodba\", \"koupelna\"] or [\"u Elenky\", \"ložnice\"]; no rooms = the whole floor it's on. It picks the matching rooms on the floor whose map the robot has loaded. When the person says the robot is on another floor (\"robot je nahoře\"), or all the rooms are on another floor and the robot isn't in its dock, it switches to that floor's map first.",
      kind: "write" as const,
      parameters: { type: "object", properties: { rooms: { type: "array", items: { type: "string" }, description: "room names as said" }, floor: { type: "string", description: "only when the person says where the robot is now, e.g. \"patro\", \"nahoře\", \"přízemí\", \"dole\"" } } },
      async run(args: Record<string, unknown>) {
        let map = (await stateOf(robot.map)) ?? "";
        const wanted = Array.isArray(args.rooms) ? args.rooms.map(String) : [];
        let r = resolveRooms(data(), map, wanted);
        // The loaded map lags when the robot is carried to another floor (it relocalizes only once it moves), so
        // switch the map when the person says where it is, or when every room is on one other floor and the robot
        // isn't sitting in its dock (the dock pins it to its floor).
        const floors = (data().FLOORS ?? []) as any[];
        const said = args.floor ? fold(String(args.floor)) : "";
        const ALIAS: Record<string, RegExp> = { up: /nahor|patr|horn|upstairs|first/, down: /dol|prizem|spodn|downstairs|ground/ };
        const byWord = said ? floors.find((f) => fold(f.name) === said || fold(f.id) === said)
          ?? (ALIAS.up.test(said) ? floors[floors.length - 1] : ALIAS.down.test(said) ? floors[0] : undefined) : undefined;
        let target = byWord && fold(byWord.name) !== fold(map) ? byWord : undefined;
        if (!target && !said && wanted.length && (r.elsewhere.length || r.unknown.length)) {
          const fits = floors.filter((f) => fold(f.name) !== fold(map)).filter((f) => { const x = resolveRooms(data(), f.name, wanted); return !x.elsewhere.length && !x.unknown.length && x.areas.length; });
          const docked = /charging|docking|emptying|washing|drying/.test((await stateOf(robot.status)) ?? "");
          if (fits.length === 1 && !docked) target = fits[0];
        }
        if (target && args.dryRun) return { started: false, dryRun: true, wouldSwitchTo: target.name, ...resolveRooms(data(), target.name, wanted) };
        if (target && robot.map) {
          await callHa("select", "select_option", { entity_id: robot.map, option: target.name });
          for (let i = 0; i < 20 && fold((await stateOf(robot.map)) ?? "") !== fold(target.name); i++) await Bun.sleep(500);
          map = (await stateOf(robot.map)) ?? target.name;
          if (fold(map) !== fold(target.name)) return { started: false, error: `couldn't switch the robot to the ${target.name} map`, loadedMap: map };
          r = resolveRooms(data(), map, wanted);
        }
        if (r.elsewhere.length || r.unknown.length) return { started: false, loadedMap: r.floor, notOnThisFloor: r.elsewhere, notFound: r.unknown, roomsHere: r.rooms,
          note: "The robot can only clean the floor it's on. Say which rooms couldn't be cleaned and why; start nothing unless the person agrees to clean just the rest." };
        const areas = wanted.length ? r.areas : r.all;
        if (!areas.length) return { started: false, error: "no cleanable rooms found", loadedMap: r.floor };
        if (args.dryRun) return { started: false, dryRun: true, floor: r.floor, rooms: r.rooms, areas };
        await callHa("vacuum", "clean_area", { entity_id: robot.vacuum, cleaning_area_id: areas });
        return { started: true, floor: r.floor, rooms: wanted.length ? r.rooms : "whole floor", areas, ...(target ? { switchedMap: true } : {}) };
      },
    },
    {
      name: "vacuum_dock",
      description: "Everything else for the robot vacuum: wash_mops (the dock washes the mop pads, e.g. \"umyj mopy\"), stop_washing, pause (stop where it is), go_home (back to the dock).",
      kind: "write" as const,
      parameters: { type: "object", properties: { action: { type: "string", enum: ["wash_mops", "stop_washing", "pause", "go_home"] } }, required: ["action"] },
      async run(args: Record<string, unknown>) {
        const a = String(args.action);
        if (a === "go_home") { await callHa("vacuum", "return_to_base", { entity_id: robot.vacuum }); return { ok: true, action: a }; }
        if (a === "pause") { await callHa("vacuum", "pause", { entity_id: robot.vacuum }); return { ok: true, action: a }; }
        const command = a === "wash_mops" ? (robot.washCommand ?? "app_start_wash") : (robot.stopWashCommand ?? "app_stop_wash");
        if (args.dryRun) return { ok: true, dryRun: true, command };
        await callHa("vacuum", "send_command", { entity_id: robot.vacuum, command });
        return { ok: true, action: a, note: a === "wash_mops" ? "the dock is washing the mops now" : "stopped" };
      },
    },
  ];
};

const houseMap: Module = {
  id: "house-map",
  name: "House map",
  description: "A hand-drawn live map of your home: lights at their real spots, blinds on the windows, appliances, the robot vacuum, calendar, \"done\" seals; controls limited to what the house allows. Skins: parchment, plain.",
  category: "home",
  help: 'A hand-drawn live map of your home at `/map`: lamps where they really are, blinds on the windows, appliances, the robot vacuum, a calendar note. Family members can switch things that are on the map, nothing else. The house is data you edit on the House map page; it can also have its own address with its own look.',
  settings: {
    skin: { label: "Default skin (parchment, plain)", type: "string", default: "parchment" },
    skinByHost: { label: "Skin per host: {\"map.example.com\": \"parchment\"}", type: "json", default: {} },
    hosts: { label: "Own hostnames that show the map at / (e.g. map.example.com)", type: "json", default: [] },
    title: { label: "Title", type: "string", default: "Mapa domu" },
    controlGroups: { label: "Proxy groups that may control (Remote-Groups)", type: "json", default: ["family", "admins"] },
    channel: { label: "Channel for questions asked on the map", type: "string", default: "map" },
    eveningFrom: { label: "From which hour the today panel looks at tomorrow", type: "number", default: 17 },
    soonDays: { label: "How many days ahead the today panel shows family plans (trips, days off)", type: "number", default: 7 },
    lunchUntil: { label: "Until which hour it shows today's school lunch", type: "number", default: 14 },
  },
  tools: () => (app && haReady ? vacuumTools() : []),
  async init(a) {
    app = a;
    await version();
    if (!a.settings.enabledModules().includes("house-map")) return;
    if (!a.settings.get("house", null) && a.settings.enabledModules().includes("demo-house")) a.settings.set("house", DEMO_HOUSE);
    connectHA();
    // the house data changed (admin edited it): rebuild the layout and push it
    setInterval(() => { if (JSON.stringify(data()) !== lastData) refresh().catch(() => {}); }, 5000).unref?.();
    setInterval(() => { if (haReady) loadAgenda().catch(() => {}); }, 600_000).unref?.();
    setInterval(() => { for (const k of Object.keys(done)) if (Date.now() - done[k] > 2 * 3600e3) delete done[k]; }, 60e3).unref?.();
  },
  webApp: {
    prefix: "/map",
    hosts: (config) => (config.hosts as string[] | undefined) ?? [],
    fetch: (req, server, base) => serve(req, server, base, app!.registry.config(houseMap)),
    websocket: {
      open(ws) { clients.add(ws); ws.send(JSON.stringify(snapshot())); },
      close(ws) { clients.delete(ws); },
    },
  },
  routes: [
    // what "vysaj v …" would clean right now, without starting anything
    { method: "POST", path: "/vacuum/plan", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => ({})) as { rooms?: string[] };
      const robot = (data().ROBOT ?? {}) as any;
      return Response.json(resolveRooms(data(), (await stateOf(robot.map)) ?? "", b.rooms ?? []));
    } },
    { method: "GET", path: "/house", auth: "admin", handle: () => json(data()) },
    { method: "PUT", path: "/house", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => null) as HouseData | null;
      if (!b || !Array.isArray(b.FLOORS) || !(b.W > 0) || !(b.H > 0) || typeof b.INFO !== "object") return json({ error: "a house needs W, H, FLOORS and INFO" }, 400);
      for (const f of b.FLOORS) for (const r of f.rooms ?? []) if (!Array.isArray(r.rect) || r.rect.length !== 4) return json({ error: `room ${r.id ?? "?"} needs rect [x, y, w, h]` }, 400);
      app!.settings.set("house", b);
      return json({ ok: true });
    } },
  ],
};

/** The demo house: one floor, four rooms, a lamp in each (drawn without live state when there's no Home Assistant) */
export const DEMO_HOUSE: HouseData = {
  W: 1000, H: 640, PEOPLE: [], INFO: {}, GLOBAL: ["sun.sun"], CALENDARS: [], IGNORE: [],
  FLOORS: [{ id: "ground", name: "Ground floor", rooms: [
    { id: "kitchen", areas: ["kitchen"], name: "Kitchen", rect: [0, 0, 400, 300], label: [200, 120], lights: [{ id: "light.kitchen", x: 200, y: 180 }] },
    { id: "living", areas: ["living_room"], name: "Living room", rect: [400, 0, 600, 360], label: [700, 140], lights: [{ id: "light.living_room", x: 700, y: 220 }] },
    { id: "office", areas: ["office"], name: "Office", rect: [0, 300, 400, 340], label: [200, 420], lights: [{ id: "light.office", x: 200, y: 500 }] },
    { id: "bedroom", areas: ["bedroom"], name: "Bedroom", rect: [400, 360, 600, 280], label: [700, 450], lights: [{ id: "light.bedroom", x: 700, y: 540 }] },
  ], windows: [{ x1: 80, x2: 320, wall: "garden" }], doors: [{ x1: 450, x2: 560, wall: "street", kind: "front" }], walls: [] }],
};

export default houseMap;
