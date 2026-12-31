// Family chores from a shared spreadsheet (published as CSV, read live): who does what on which day, in odd and even
// weeks, plus "every other day" and "as needed" lists. Answers "co mám dneska udělat?", shows today's chores on the
// house map and sends each person a morning overview on WhatsApp.
//
// The sheet's shape, as people edit it by hand: a row whose first cell names the week ("LICHÝ TÝDEN" / "SUDÝ TÝDEN")
// with the day names across, then rows of person + chore per day (a person may have several rows). Then sections
// whose first cell is a label with nothing else in the row ("OB DEN", "DLE POTŘEBY", a subheading like
// "KONTROLOVAT"), each followed by person rows with free text in the second cell. Cells are trimmed.
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

let app: App | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const cfg = () => app!.registry.config(app!.registry.get("chores")!);
const store = () => app!.store("chores");

export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const DAYS = ["pondeli", "utery", "streda", "ctvrtek", "patek", "sobota", "nedele"];
const DAY_CS = ["pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota", "neděle"];

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.replace(/\s+/g, " ").trim()));
}

export interface Plan {
  weeks: Record<"odd" | "even", { person: string; days: string[] }[]>; // days[0..6] = Monday..Sunday
  lists: { title: string; person: string; text: string }[];             // "Ob den", "Dle potřeby – kontrolovat"…
}

export function parsePlan(rows: string[][]): Plan {
  const plan: Plan = { weeks: { odd: [], even: [] }, lists: [] };
  let week: "odd" | "even" | null = null, cols: number[] = [], title: string[] = [];
  for (const r of rows) {
    const a = r[0] ?? "", rest = r.slice(1).filter(Boolean);
    if (!a && !rest.length) continue;
    const fa = fold(a);
    // a week header: "LICHÝ TÝDEN" with the day names across
    if (/tyden/.test(fa) && (/lich/.test(fa) || /sud/.test(fa))) {
      week = /lich/.test(fa) ? "odd" : "even";
      cols = DAYS.map((d) => r.findIndex((x, i) => i > 0 && fold(x).startsWith(d.slice(0, 3))));
      if (cols.some((c) => c < 0)) cols = DAYS.map((_, i) => i + 1);
      title = [];
      continue;
    }
    // a label row: a new section ("OB DEN") or a subheading under it ("KONTROLOVAT")
    if (a && !rest.length) {
      if (week) { week = null; title = []; }
      // a label right after another label is its subheading; after person rows it starts a new section
      if (title.length && !plan.lists.some((l) => l.title === title.join(" – "))) title.push(a); else title = [a];
      continue;
    }
    if (!a) continue;
    if (week) plan.weeks[week].push({ person: a, days: cols.map((c) => r[c] ?? "") });
    else if (title.length) plan.lists.push({ title: title.join(" – "), person: a, text: rest.join(", ") });
  }
  return plan;
}

/** ISO 8601 week number of a local date */
export function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
/** Odd or even week: by the ISO week number, or alternating from an anchor Monday that starts an odd week */
export function parity(d: Date, c: Record<string, unknown>): "odd" | "even" {
  if (String(c.parity || "iso") === "alternate" && c.anchor) {
    const a = new Date(String(c.anchor) + "T12:00:00"), x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
    const weeks = Math.floor(Math.round((x.getTime() - a.getTime()) / 864e5 - ((x.getDay() + 6) % 7) + ((a.getDay() + 6) % 7)) / 7);
    return ((weeks % 2) + 2) % 2 === 0 ? "odd" : "even";
  }
  return isoWeek(d) % 2 ? "odd" : "even";
}

let cache: { at: number; plan: Plan } | null = null;
export async function plan(force = false): Promise<Plan> {
  const c = cfg();
  if (!c.csvUrl) throw new Error("set the chores sheet's CSV link");
  if (!force && cache && Date.now() - cache.at < Number(c.cacheMinutes ?? 10) * 60e3) return cache.plan;
  try {
    const res = await fetch(String(c.csvUrl), { signal: AbortSignal.timeout(15_000), redirect: "follow" });
    if (!res.ok) throw new Error(`the sheet answered HTTP ${res.status}`);
    const p = parsePlan(parseCsv(await res.text()));
    cache = { at: Date.now(), plan: p };
    store().put("state", "last", p);
    return p;
  } catch (e) {
    const last = cache?.plan ?? store().get<Plan>("state", "last");
    if (last) return last; // the sheet is unreachable: the last copy is better than nothing
    throw e;
  }
}

/** A sheet name ("NIKČA") → a user id: the people setting, or the user whose name starts the same */
export function userFor(name: string, c = cfg()): string | null {
  const map = (c.people ?? {}) as Record<string, string | null>;
  const hit = Object.entries(map).find(([k]) => fold(k) === fold(name));
  if (hit) return hit[1];
  const users = app ? app.db.query("SELECT id, name FROM users").all() as { id: string; name: string }[] : [];
  const n = fold(name).slice(0, 3);
  return users.find((u) => fold(u.name).slice(0, 3) === n || fold(u.id).slice(0, 3) === n)?.id ?? null;
}
let names: string[] = [];
/** "VYZVEDNOUT ELENKU" → "Vyzvednout Elenku": sentence case, people's names (any case ending) keep their capital */
const nice = (s: string) => (s.charAt(0) + s.slice(1).toLowerCase())
  .replace(/\p{L}+/gu, (w) => names.some((n) => n.length >= 3 && fold(w).startsWith(fold(n).slice(0, Math.max(3, n.length - 1)))) ? w.charAt(0).toUpperCase() + w.slice(1) : w);

export interface Day { date: string; weekday: string; week: "lichý" | "sudý"; isoWeek: number; people: { person: string; user: string | null; chores: string[] }[]; lists: Plan["lists"] }
export async function day(d: Date): Promise<Day> {
  const c = cfg(), p = await plan(), w = parity(d, c), i = (d.getDay() + 6) % 7;
  names = [...new Set([...p.weeks.odd, ...p.weeks.even, ...p.lists].map((r) => r.person))];
  const people: Day["people"] = [];
  for (const r of p.weeks[w]) {
    const v = r.days[i]; if (!v) continue;
    let e = people.find((x) => fold(x.person) === fold(r.person));
    if (!e) people.push(e = { person: nice(r.person), user: userFor(r.person, c), chores: [] });
    if (!e.chores.some((x) => fold(x) === fold(v))) e.chores.push(nice(v));
  }
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { date, weekday: DAY_CS[i], week: w === "odd" ? "lichý" : "sudý", isoWeek: isoWeek(d), people, lists: p.lists.map((l) => ({ ...l, person: nice(l.person), text: nice(l.text) })) };
}

/** "today" / "tomorrow" / "pozítří" / a weekday name / YYYY-MM-DD → a date (a weekday means the next one, today included) */
export function dateFor(when: unknown, now = new Date()): Date {
  const s = fold(String(when ?? "today"));
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const plus = (n: number) => new Date(base.getTime() + n * 864e5);
  if (!s || /today|dnes/.test(s)) return base;
  if (/pozitr|after/.test(s)) return plus(2);
  if (/tomorrow|zitr/.test(s)) return plus(1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + "T12:00:00");
  const i = DAYS.findIndex((d) => s.startsWith(d.slice(0, 3)) || ["mon", "tue", "wed", "thu", "fri", "sat", "sun"][DAYS.indexOf(d)] === s.slice(0, 3));
  if (i >= 0) return plus((i - ((base.getDay() + 6) % 7) + 7) % 7);
  return base;
}

/** The morning message for one person */
export function morningText(d: Day, user: string): string | null {
  const mine = d.people.filter((p) => p.user === user).flatMap((p) => p.chores);
  if (!mine.length) return null;
  return `🧹 Dnes (${d.weekday}, ${d.week} týden): ${mine.join(", ")}.`;
}

/** Who gets the morning message and when: "pavel" (at the default time) or {"user": "niky", "at": "10:00"} */
export function recipients(c: Record<string, unknown>): { user: string; at: number }[] {
  const mins = (t: unknown) => { const [h, m] = String(t || "").split(":").map(Number); return isNaN(h) ? NaN : h * 60 + (m || 0); };
  const def = mins(c.morningAt);
  return (Array.isArray(c.morningTo) ? c.morningTo : []).map((x: any) => typeof x === "string" ? { user: x, at: def } : { user: String(x?.user ?? ""), at: x?.at ? mins(x.at) : def })
    .filter((r) => r.user && !isNaN(r.at));
}

async function morning(now = new Date()) {
  const c = cfg(), due = recipients(c).filter((r) => now.getHours() * 60 + now.getMinutes() >= r.at);
  if (!due.length) return;
  let d: Day | null = null;
  for (const r of due) {
    d ??= await day(now);
    if (store().get<string>("morning", r.user) === d.date) continue;
    store().put("morning", r.user, d.date);
    const { awayState } = await import("./away.ts").catch(() => ({ awayState: () => ({ on: false }) }));
    if (awayState().on) continue; // on a trip nobody vacuums
    const t = morningText(d, r.user);
    if (t) { const { messagePerson } = await import("./whatsapp.ts"); await messagePerson(r.user, t).catch((e) => console.error("chores morning", r.user, (e as Error).message)); }
  }
}

const chores: Module = {
  id: "chores",
  name: "Chores",
  description: "Family chores from a shared spreadsheet: who does what today, on the house map and in a morning WhatsApp message.",
  category: "home",
  help: "Keep the chores in a Google Sheet (odd and even weeks, one row per person and chore, days across; then \"OB DEN\" and \"DLE POTŘEBY\" lists). Publish the tab as CSV (File → Share → Publish to web → the tab → CSV) and paste the link here. The sheet is read live, so edit it as you like. The assistant answers \"co mám dneska udělat?\", the house map shows today's chores, and the people you list get their chores on WhatsApp in the morning.",
  settings: {
    csvUrl: { label: "Published CSV link of the chores tab", type: "string", required: true, default: "" },
    parity: { label: "Odd/even week", type: "string", default: "iso", help: "iso = by the ISO week number (two odd weeks in a row after a 53-week year); alternate = strictly alternating from the anchor below." },
    anchor: { label: "Anchor Monday of an odd week (for alternate)", type: "string", default: "" },
    people: { label: "Sheet names → users", type: "json", default: {}, help: "e.g. {\"NIKČA\": \"niky\"}. Empty = matched by the first letters of the name." },
    morningAt: { label: "Morning message at (HH:MM)", type: "string", default: "07:00" },
    morningTo: { label: "Morning message to (user ids)", type: "json", default: [], help: "e.g. [\"pavel\", {\"user\": \"niky\", \"at\": \"10:00\"}]; a plain id uses the time above. Each gets only their own chores, nothing when they have none. Not sent while away." },
    cacheMinutes: { label: "Re-read the sheet after (minutes)", type: "number", default: 10 },
  },
  init(a) {
    app = a;
    if (!timer && process.env.NODE_ENV !== "test") { timer = setInterval(() => { if (a.settings.enabledModules().includes("chores")) morning().catch((e) => console.error("chores", (e as Error).message)); }, 60_000); (timer as any).unref?.(); }
  },
  tools: (): Tool[] => [{
    name: "chores_day",
    description: "The family chores for a day from the chores sheet (odd/even week decided for you): who does what, plus the every-other-day and as-needed lists. Use for \"co mám dneska udělat?\", \"kdo vyzvedává Elenku zítra?\", \"kdo má ve středu vysávat?\". person = \"me\" for the one asking, a name, or empty for everyone.",
    kind: "read",
    parameters: { type: "object", properties: {
      day: { type: "string", description: "today, tomorrow, pozítří, a weekday name (the next one) or YYYY-MM-DD" },
      person: { type: "string", description: "\"me\", a name, or empty for everyone" },
    } },
    async run(args, ctx) {
      const d = await day(dateFor(args.day));
      const who = String(args.person ?? "").trim();
      if (!who) return d;
      const me = /^(me|ja|já|mne|mně|i)$/i.test(who);
      const pick = (p: { person: string; user?: string | null }) => me ? (p.user ?? userFor(p.person)) === ctx.user?.id : fold(p.person).slice(0, 3) === fold(who).slice(0, 3);
      return { ...d, people: d.people.filter(pick), lists: d.lists.filter(pick) };
    },
  }],
  routes: [
    { method: "GET", path: "/day", auth: "admin", handle: async (req) => { try { return Response.json(await day(dateFor(new URL(req.url).searchParams.get("day")))); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); } } },
    { method: "POST", path: "/morning", auth: "admin", handle: async (req) => {
      // preview (or send with ?send=1 to one user ?to=) the morning message
      const u = new URL(req.url), d = await day(new Date()), to = u.searchParams.get("to") ?? "";
      const text = morningText(d, to);
      if (u.searchParams.get("send") && text) { const { messagePerson } = await import("./whatsapp.ts"); await messagePerson(to, text); }
      return Response.json({ to, text });
    } },
  ],
};

export default chores;
