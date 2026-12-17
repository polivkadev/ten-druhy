// Packages: finds shipping and delivery e-mails through a mail tool (any MCP mail server's search and read tools,
// named in the settings), reads them with a model into a list of packages (shop, what, carrier, tracking number,
// status, expected day, pickup place), puts expected deliveries into a calendar, and tells people when a package
// is ready for pickup. Everything (which tools, what to search for, which calendar, who's told) is a setting.
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

export interface Package {
  key: string; shop?: string; what?: string; carrier?: string; tracking?: string;
  status: "ordered" | "shipped" | "out_for_delivery" | "ready_for_pickup" | "delivered" | "unknown";
  expected?: string; pickupPlace?: string; pickupUntil?: string; updated: string; source?: string;
  calendarDay?: string; calendar?: string; calendarTitle?: string; calendarRemoved?: boolean; pickupNotified?: boolean; pickedUpByHand?: boolean;
}

let app: App | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let lastRun = 0;
const cfg = () => app!.registry.config(app!.registry.get("packages")!);
// state lives in the module's own store (SQLite rows): packages, read e-mails, picked-up marks, last check
const store = () => app!.store("packages");
const all = (): Package[] => store().values<Package>("items", { oldestFirst: true });
/** Packages still on their way or waiting (for the map's today panel and others) */
export const currentPackages = (): Package[] => (app ? all().filter((p) => !isPast(p)) : []);
const save = (p: Package[]) => {
  const seenKeys = new Set<string>();
  store().replace("items", p.slice(-200).map((x, i) => { let k = x.key || `p${i}`; while (seenKeys.has(k)) k += "+"; seenKeys.add(k); x.key = k; return [k, x] as [string, unknown]; }));
};
const getState = <T>(k: string, fallback: T) => store().get<T>("state", k) ?? fallback;
const setState = (k: string, v: unknown) => store().put("state", k, v);
/** Data from before the store (kept in settings) moves over once, and leaves settings (and so the backups) */
function migrate() {
  const s = app!.settings;
  const old = s.get<Package[] | null>("packages.items", null);
  if (old) save(old);
  const mail = s.get<Record<string, string> | null>("packages.mailCache", null);
  if (mail) for (const [k, v] of Object.entries(mail)) store().put("mail", k, v);
  const done = s.get<DoneMark[] | null>("packages.done", null);
  if (done) done.forEach((d, i) => store().put("done", `${d.at}-${i}`, d));
  for (const k of ["lastUids", "lastRun"]) { const v = s.get(`packages.${k}`, null); if (v) setState(k, v); }
  for (const k of ["items", "mailCache", "done", "lastUids", "lastRun"]) s.set(`packages.${k}`, null);
}

const ctx = (lang: string) => ({ user: null, channel: "system", sessionId: "packages", lang }) as any;

/** Pull candidate e-mails with the configured mail tools */
async function mails(c: Record<string, unknown>, lang: string) {
  const search = String(c.mailSearchTool || ""), read = String(c.mailReadTool || "");
  if (!search) throw new Error("no mail search tool set (Packages → mailSearchTool)");
  const since = new Date(Date.now() - Number(c.lookbackDays ?? 14) * 86400e3).toISOString().slice(0, 10);
  const seen = new Map<string, any>();
  for (const q of (c.searchQueries ?? []) as string[]) {
    const t0 = Date.now();
    const r: any = await app!.registry.runTool(search, { query: q, since, limit: 15 }, ctx(lang)).catch(() => null);
    console.log(`[packages] search "${q}": ${Date.now() - t0} ms`);
    const list = Array.isArray(r) ? r : r?.messages ?? r?.results ?? (typeof r === "string" ? (() => { try { const j = JSON.parse(r); return j.messages ?? j.results ?? j; } catch { return []; } })() : []);
    for (const m of Array.isArray(list) ? list : []) { const id = String(m.uid ?? m.id ?? m.messageId ?? JSON.stringify(m).slice(0, 80)); if (!seen.has(id)) seen.set(id, m); }
  }
  // e-mails don't change: each is read once and remembered, and up to four are read at the same time
  const picked = [...seen.values()].slice(0, Number(c.maxMails ?? 25));
  const readOne = async (m: any) => {
    const id = String(m.uid ?? "");
    if (!read || !id) return String(m.snippet ?? m.preview ?? "");
    const known = store().get<string>("mail", id);
    if (known !== null) return known;
    const t0 = Date.now();
    const r: any = await app!.registry.runTool(read, { uid: m.uid, folder: m.folder ?? "INBOX", max_chars: 3000 }, ctx(lang)).catch(() => null);
    console.log(`[packages] read ${id}: ${Date.now() - t0} ms`);
    const text = (typeof r === "string" ? r : JSON.stringify(r ?? "")).slice(0, 3000);
    if (r) store().put("mail", id, text);
    return text;
  };
  const bodies: string[] = new Array(picked.length);
  for (let i = 0; i < picked.length; i += 4) {
    const chunk = picked.slice(i, i + 4);
    (await Promise.all(chunk.map(readOne))).forEach((b, j) => { bodies[i + j] = b; });
  }
  store().prune("mail", { keep: 400 });
  const out = picked.map((m, i) => `--- mail ${m.uid ?? ""}\nFrom: ${m.from ?? ""}\nDate: ${m.date ?? ""}\nSubject: ${m.subject ?? ""}\n${bodies[i] || ""}`);
  (out as any).uids = picked.map((m) => String(m.uid ?? "")).sort().join(",");
  return out;
}

/** The model turns the e-mails into packages (JSON) */
async function extract(c: Record<string, unknown>, texts: string[]): Promise<Omit<Package, "key" | "updated">[]> {
  if (!texts.length) return [];
  const g = app!.registry.get("gemini");
  const gc = g && app!.settings.enabledModules().includes("gemini") ? app!.registry.config(g) : null;
  if (!gc?.apiKey) throw new Error("reading the e-mails needs the Gemini module with a key");
  const base = String(gc.baseUrl || "https://generativelanguage.googleapis.com/v1beta");
  const prompt = `These are shopping and shipping e-mails. List every package that is on its way or waiting, merging e-mails about the same package (same tracking or order number). Today is ${new Date().toISOString().slice(0, 10)}. For each: shop, what (a few words), carrier (e.g. Zásilkovna, PPL, DPD, Balíkovna, Česká pošta, GLS, Alzabox), tracking (number or order number), status (ordered, shipped, out_for_delivery, ready_for_pickup, delivered; use delivered when a later e-mail says it was delivered or picked up), expected (YYYY-MM-DD of the expected delivery or pickup day if the mails say it, else empty), pickupPlace, pickupUntil (YYYY-MM-DD). Leave out newsletters, invoices for services and anything that isn't a physical package. Answer only with JSON: {"packages": [...]}\n\n${texts.join("\n\n")}`;
  const r = await fetch(`${base}/models/${String(c.model || "gemini-3.5-flash")}:generateContent`, {
    method: "POST", headers: { "x-goog-api-key": String(gc.apiKey), "content-type": "application/json" }, signal: AbortSignal.timeout(Number(c.modelTimeoutSeconds ?? 120) * 1000),
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: "application/json" } }),
  });
  if (!r.ok) throw new Error(`Gemini: HTTP ${r.status}`);
  const d: any = await r.json();
  const text = (d.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("");
  try { return (JSON.parse(text).packages ?? []) as any[]; } catch { return []; }
}

const keyOf = (p: Partial<Package>) => (p.tracking || `${p.shop ?? ""}|${p.what ?? ""}`).toLowerCase().replace(/\s+/g, "");

/** Merge new findings into the stored list; returns the stored list */
const words = (t?: string) => new Set(String(t ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
/** Is this the same package as before? Same tracking number, or the same shop with overlapping contents */
export function samePackage(a: Partial<Package>, b: Partial<Package>) {
  const ta = (a.tracking ?? "").replace(/\s+/g, "").toLowerCase(), tb = (b.tracking ?? "").replace(/\s+/g, "").toLowerCase();
  if (ta && tb) return ta === tb;
  if ((a.shop ?? "").toLowerCase() !== (b.shop ?? "").toLowerCase()) return false;
  const wa = words(a.what), wb = words(b.what);
  return [...wa].some((w) => wb.has(w)) || (!wa.size && !wb.size);
}

/**
 * The latest reading of the mails is the truth for the look-back window: it replaces the list. A package that
 * matches one from before keeps what was already done for it (calendar entry, pickup message), so nothing is
 * entered or announced twice. Delivered ones from before stay for two weeks.
 */
/** Packages someone marked as picked up (carriers often send no e-mail for it); they stay done in every later reading */
export interface DoneMark { tracking?: string; shop?: string; what?: string; at: string }
export function merge(stored: Package[], found: Omit<Package, "key" | "updated">[], now = new Date().toISOString(), done: DoneMark[] = []): Package[] {
  const out: Package[] = [];
  for (const f of found) {
    const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== "" && v != null)) as Partial<Package>;
    if (!clean.tracking && !clean.shop) continue;
    const dup = out.find((p) => samePackage(p, clean));
    if (dup) { Object.assign(dup, clean, { status: clean.status ?? dup.status }); continue; } // the model listed it twice
    const prev = stored.find((p) => samePackage(p, clean));
    out.push({ ...prev, ...clean, key: keyOf({ ...prev, ...clean }), status: (clean.status as Package["status"]) ?? prev?.status ?? "unknown", updated: now,
      calendarDay: prev?.calendarDay, calendar: prev?.calendar, calendarTitle: prev?.calendarTitle, calendarRemoved: prev?.calendarRemoved, pickupNotified: prev?.pickupNotified } as Package);
  }
  for (const p of stored) if (p.status === "delivered" && !out.some((o) => samePackage(o, p)) && Date.now() - Date.parse(p.updated) < 14 * 86400e3) out.push(p);
  for (const p of out) if (done.some((d) => samePackage(p, d))) { p.status = "delivered"; p.pickedUpByHand = true; }
  return out;
}

/** The calendar shows the shop and carrier; what's inside only if the setting says so (presents!) */
const title = (p: Package, details: boolean) => `📦 ${(details ? [p.shop, p.what] : [p.shop]).filter(Boolean).join(": ") || "Balík"}${p.carrier ? ` (${p.carrier})` : ""}`;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
/** Past its pickup deadline, or more than two days past the expected day without news: assume it's done */
export function isPast(p: Package, day = today()) {
  if (p.status === "delivered") return true;
  if (p.pickupUntil && p.pickupUntil < day) return true;
  if (p.expected && p.status !== "ready_for_pickup") { const d = new Date(`${p.expected}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 2); if (d.toISOString().slice(0, 10) < day) return true; }
  return false;
}

const doneMarks = () => { store().prune("done", { olderThanDays: 60 }); return store().values<DoneMark>("done"); };
/** Mark a package picked up (or undo it). Matches by key, tracking number, or shop and contents. */
export function markPickedUp(match: { key?: string; tracking?: string; shop?: string; what?: string }, undo = false) {
  const list = all();
  const hits = list.filter((p) => (match.key && p.key === match.key) || samePackage(p, match) ||
    (!match.tracking && match.shop && !match.what && (p.shop ?? "").toLowerCase().includes(match.shop.toLowerCase())));
  if (!hits.length) throw new Error("no such package");
  let marks = doneMarks();
  for (const p of hits) {
    if (undo) { marks = marks.filter((d) => !samePackage(p, d)); p.status = p.pickupPlace ? "ready_for_pickup" : "shipped"; p.pickedUpByHand = false; }
    else { marks.push({ tracking: p.tracking, shop: p.shop, what: p.what, at: new Date().toISOString() }); p.status = "delivered"; p.pickedUpByHand = true; p.updated = new Date().toISOString(); }
  }
  store().replace("done", marks.slice(-200).map((d, i) => [`${d.at}-${i}`, d]));
  save(list);
  if (!undo) removeDoneFromCalendar(list).then(() => save(list)).catch(() => {});
  return hits.map(view);
}

/** A package that's picked up or delivered doesn't need its calendar entry anymore */
async function removeDoneFromCalendar(list: Package[]) {
  const haMod = app!.registry.get("home-assistant");
  if (!haMod) return;
  const { deleteCalendarEvents } = await import("./home-assistant.ts");
  for (const p of list) {
    if (!p.calendarDay || p.calendarRemoved || !(p.status === "delivered" || p.pickedUpByHand)) continue;
    try { await deleteCalendarEvents(app!.registry.config(haMod), p.calendar || String(app!.registry.config(haMod).defaultCalendar || ""), p.calendarDay, p.calendarTitle || `📦 ${p.shop ?? ""}`); p.calendarRemoved = true; }
    catch (e) { console.error("packages calendar cleanup:", (e as Error).message); }
  }
}

let running: Promise<Package[]> | null = null;
/** One check at a time: a second request joins the one already running */
export function refresh(lang = "cs"): Promise<Package[]> {
  running ??= doRefresh(lang).finally(() => { running = null; });
  return running;
}
async function doRefresh(lang: string) {
  const c = cfg();
  const t0 = Date.now();
  const texts = await mails(c, lang);
  const t1 = Date.now();
  const uids = (texts as any).uids as string;
  // nothing new in the mailbox since the last good reading: keep the list, skip the model
  if (uids && uids === getState("lastUids", "") && all().length) {
    console.log(`[packages] no new mails (${t1 - t0} ms)`);
    lastRun = Date.now(); setState("lastRun", new Date(lastRun).toISOString());
    return all();
  }
  const found = await extract(c, texts);
  console.log(`[packages] ${texts.length} mails in ${t1 - t0} ms, read by the model in ${Date.now() - t1} ms`);
  const list = merge(all(), found, undefined, doneMarks());
  setState("lastUids", uids);
  // calendar: one all-day event per expected day
  const haMod = app!.registry.get("home-assistant");
  const calendar = String(c.calendar || (haMod ? app!.registry.config(haMod).defaultCalendar : "") || "");
  if (c.addToCalendar && calendar && haMod) {
    const { addCalendarEvent } = await import("./home-assistant.ts");
    for (const p of list) {
      if (!p.expected || isPast(p) || p.calendarDay === p.expected) continue;
      if (Date.parse(p.expected) < Date.now() - 86400e3) continue;
      try {
        await addCalendarEvent({ ...app!.registry.config(haMod), writableCalendars: [calendar] }, { calendar, title: title(p, !!c.calendarDetails) + (p.calendarDay ? " (nový termín)" : ""), start: p.expected,
          description: [c.calendarDetails && p.what, p.tracking && `Číslo: ${p.tracking}`, p.pickupPlace && `Výdejna: ${p.pickupPlace}`, p.pickupUntil && `Vyzvednout do: ${p.pickupUntil}`].filter(Boolean).join("\n") });
        p.calendarDay = p.expected; p.calendar = calendar; p.calendarTitle = title(p, !!c.calendarDetails); p.calendarRemoved = false;
      } catch (e) { console.error("packages calendar:", (e as Error).message); }
    }
  }
  await removeDoneFromCalendar(list);
  // ready for pickup: tell the people in notifyTo once
  const to = (c.notifyTo ?? []) as string[];
  if (to.length) {
    const { messagePerson, whatsappReady } = await import("./whatsapp.ts");
    if (whatsappReady()) for (const p of list.filter((x) => x.status === "ready_for_pickup" && !x.pickupNotified && !isPast(x))) {
      const text = `📦 Čeká na vyzvednutí: ${[p.shop, p.what].filter(Boolean).join(" – ")}${p.pickupPlace ? `\n📍 ${p.pickupPlace}` : ""}${p.pickupUntil ? `\n⏳ do ${p.pickupUntil}` : ""}${p.tracking ? `\n# ${p.tracking}` : ""}`;
      let sent = false;
      for (const who of to) sent = (await messagePerson(who, text).then(() => true).catch(() => false)) || sent;
      if (sent) p.pickupNotified = true;
    }
  }
  save(list); lastRun = Date.now(); setState("lastRun", new Date(lastRun).toISOString());
  return list;
}

const view = (p: Package) => ({ shop: p.shop, what: p.what, carrier: p.carrier, status: p.status, expected: p.expected, pickupPlace: p.pickupPlace, pickupUntil: p.pickupUntil, tracking: p.tracking });

const packages: Module = {
  id: "packages",
  name: "Packages",
  description: "Finds packages in your e-mail, puts expected deliveries in the calendar and tells you when one is ready for pickup.",
  category: "tools",
  help: "Reads shipping and delivery e-mails through a mail tool (for example a mail MCP server added under Custom tools), keeps a list of packages (shop, what, carrier, tracking number, status, expected day, pickup place), adds expected deliveries to a calendar and sends a WhatsApp message when a package is ready for pickup. \"Co mi má přijít?\" answers from the list. Which mail tools, what to search for, which calendar and who's told are all settings.",
  settings: {
    mailSearchTool: { label: "Mail search tool", type: "string", default: "", required: true, help: "The name of a tool that searches e-mail, e.g. mail_search_messages from a mail MCP server." },
    mailReadTool: { label: "Mail read tool", type: "string", default: "", help: "Optional: a tool that reads one message by uid, e.g. mail_read_message." },
    searchQueries: { label: "What to search for", type: "json", default: ["zásilka", "balík", "objednávka odeslána", "doručení", "výdejní místo", "shipped", "delivery"] },
    lookbackDays: { label: "Look back … days", type: "number", default: 14 },
    maxMails: { label: "Read at most … e-mails per check", type: "number", default: 25 },
    model: { label: "Gemini model that reads them", type: "string", default: "gemini-3.5-flash" },
    modelTimeoutSeconds: { label: "Time limit for reading them (seconds)", type: "number", default: 120 },
    addToCalendar: { label: "Put expected deliveries in a calendar", type: "boolean", default: false },
    calendarDetails: { label: "Say what's inside in the calendar", type: "boolean", default: false, help: "Off: the event says only the shop and carrier, so presents stay a surprise." },
    calendar: { label: "Calendar", type: "string", default: "", help: "Empty: the Home Assistant module's calendar for new events." },
    notifyTo: { label: "Tell these people when a package is ready for pickup (user ids)", type: "json", default: [] },
    intervalMinutes: { label: "Check every … minutes", type: "number", default: 120 },
  },
  init(a) {
    app = a;
    migrate();
    if (timer || process.env.NODE_ENV === "test") return;
    const tick = () => { if (a.settings.enabledModules().includes("packages") && cfg().mailSearchTool && Date.now() - lastRun >= Number(cfg().intervalMinutes ?? 120) * 60e3 - 5000) refresh(a.settings.lang()).catch((e) => console.error("packages:", (e as Error).message)); };
    timer = setInterval(tick, 5 * 60_000); (timer as any).unref?.();
    setTimeout(tick, 60_000);
  },
  tools: (): Tool[] => [
    { name: "packages_list", description: "Packages on their way or waiting for pickup (from the e-mails): shop, what, carrier, status, expected day, pickup place and deadline. Use for \"co mi má přijít?\", \"kde je balík z Alzy?\".", kind: "read",
      parameters: { type: "object", properties: { includeDelivered: { type: "boolean" } } },
      async run(args) { return all().filter((p) => args.includeDelivered || !isPast(p)).map(view); } },
    { name: "packages_picked_up", description: "Mark a package as picked up or delivered when no e-mail says so (\"balík z bonprixu už mám\"). Give its shop or tracking number.", kind: "write",
      parameters: { type: "object", properties: { shop: { type: "string" }, tracking: { type: "string" }, what: { type: "string", description: "optional, to tell apart two packages from one shop" } } },
      async run(args) { return { marked: markPickedUp({ shop: args.shop as string, tracking: args.tracking as string, what: args.what as string }) }; } },
    { name: "packages_check", description: "Check the e-mail for new package news now (takes up to a minute), then list the packages.", kind: "write",
      parameters: { type: "object", properties: {} },
      async run(_a, ctx2) {
        // reading the mail can take minutes: answer within ~12 s with what's known, and let the check finish
        const job = refresh(ctx2.lang);
        job.catch((e) => console.error("packages:", (e as Error).message));
        const done = await Promise.race([job.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 12_000))]).catch(() => false);
        const list = all().filter((p) => !isPast(p)).map(view);
        return done ? list : { stillChecking: true, note: "the mail check continues in the background; this is what was known before", packages: list };
      } },
  ],
  routes: [
    { method: "GET", path: "/list", auth: "admin", handle: () => Response.json(all().map((p) => ({ ...p, past: isPast(p) }))) },
    { method: "GET", path: "/info", auth: "admin", handle: () => Response.json({ lastRun: lastRun ? new Date(lastRun).toISOString() : getState("lastRun", null), checking: !!running }) },
    { method: "POST", path: "/picked-up", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => ({})) as { key?: string; undo?: boolean };
      try { return Response.json({ packages: markPickedUp({ key: b.key }, !!b.undo) }); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 404 }); }
    } },
    // start a check now; it runs in the background (reading the mail can take a minute or two)
    { method: "POST", path: "/check", auth: "admin", handle: () => { refresh(app!.settings.lang()).catch((e) => console.error("packages:", (e as Error).message)); return Response.json({ started: true }); } },
  ],
};

export default packages;
