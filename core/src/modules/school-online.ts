// Škola OnLine (Bakaláři's school system, skolaonline.cz): messages from the school, homework, marks and payments
// for a parent's children. It uses the official SOL API 1.0 (https://aplikace.skolaonline.cz/solapi/swagger) with
// the mobile app's OAuth password grant. A background check messages a person on WhatsApp about anything new:
// messages go through an agent (a short summary, the dates, what to bring or pay), the rest as plain lines.
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

let app: App | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let lastPoll = 0;
const BASE = "https://aplikace.skolaonline.cz/solapi";
let token: { access: string; refresh: string | null; until: number; key: string } | null = null;

type Cfg = Record<string, unknown>;

async function newToken(config: Cfg, form: Record<string, string>) {
  const body = new URLSearchParams({ client_id: "test_client", scope: "openid offline_access profile sol_api", ...form });
  const r = await fetch(`${BASE}/api/connect/token`, { method: "POST", body, headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Škola OnLine login: ${d.error_description ?? d.error ?? `HTTP ${r.status}`}`);
  token = { access: d.access_token, refresh: d.refresh_token ?? null, until: Date.now() + (Number(d.expires_in) || 3600) * 1000 - 60_000, key: String(config.username) };
  return token.access;
}

async function accessToken(config: Cfg) {
  const user = String(config.username || ""), pass = String(config.password || "");
  if (!user || !pass) throw new Error("set the Škola OnLine login and password (Modules → Škola OnLine)");
  if (token && token.key === user && token.until > Date.now()) return token.access;
  if (token?.refresh && token.key === user) {
    try { return await newToken(config, { grant_type: "refresh_token", refresh_token: token.refresh }); } catch { /* sign in again */ }
  }
  return newToken(config, { grant_type: "password", username: user, password: pass });
}

export async function sol(config: Cfg, path: string, params: Record<string, string | number | undefined> = {}): Promise<any> {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
  const call = async () => fetch(`${BASE}${path}${q.size ? `?${q}` : ""}`, {
    headers: { authorization: `Bearer ${await accessToken(config)}`, accept: "application/json", "app-lang": "cs" }, signal: AbortSignal.timeout(30_000) });
  let r = await call();
  if (r.status === 401) { token = null; r = await call(); }
  if (!r.ok) throw new Error(`Škola OnLine ${path}: HTTP ${r.status}`);
  return r.json();
}

/** HTML of a message → plain text */
export const plain = (html: string) => String(html ?? "")
  .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

const day = (iso: string) => iso ? new Date(iso).toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric" }) : "";
const ymd = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
const ago = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days); return ymd(d); };

export interface Child { id: string; name: string; className: string }
let children: { at: number; list: Child[] } | null = null;
async function kids(config: Cfg): Promise<Child[]> {
  if (children && Date.now() - children.at < 24 * 3600e3) return children.list;
  const u = await sol(config, "/api/v1/user");
  const list: Child[] = (u.children?.length ? u.children : [{ id: u.personID, firstName: u.firstName, className: u.class }])
    .map((c: any) => ({ id: String(c.id ?? c.personID), name: String(c.firstName ?? c.displayName ?? ""), className: String(c.className ?? "") }));
  if (list.length === 1 && config.who) list[0].name = String(config.who);
  children = { at: Date.now(), list };
  return list;
}

export interface Message { id: string; date: string; from: string; title: string; text: string; read: boolean; attachments: string[] }
export async function messages(config: Cfg, opts: { days?: number; unread?: boolean; search?: string } = {}): Promise<Message[]> {
  const d = await sol(config, "/api/v1/messages/received", { DateFrom: ago(opts.days ?? 30), MessageReadStatus: opts.unread ? "notRead" : undefined, Search: opts.search, "Pagination.PageSize": 50, "Pagination.PageNumber": 1 });
  return (d.messages ?? []).map((m: any) => ({
    id: String(m.id), date: String(m.sentDate ?? ""), from: String(m.sender?.name ?? ""),
    title: String(m.title ?? ""), text: plain(m.text), read: !!m.read, attachments: (m.attachments ?? []).map((a: any) => String(a.name ?? a.fileName ?? "příloha")),
  }));
}

export interface Homework { id: string; child: string; subject: string; task: string; from: string; due: string; done: boolean }
export async function homework(config: Cfg): Promise<Homework[]> {
  const out: Homework[] = [];
  for (const c of await kids(config)) {
    const d = await sol(config, `/api/v1/students/${c.id}/homeworks`);
    for (const h of d.homeworks ?? []) out.push({ id: String(h.id), child: c.name, subject: String(h.subject?.name ?? ""), task: plain(h.name ?? h.description ?? ""),
      from: String(h.dateStart ?? ""), due: String(h.dateEnd ?? ""), done: !!(h.done || h.doneTeacher || h.closed) });
  }
  return out;
}

export interface Mark { id: string; child: string; subject: string; mark: string; theme: string; comment: string; weight: number; date: string; signed: boolean }
export interface SubjectMarks { child: string; subject: string; abbrev: string; average: string; count: number }
/** Marks by subject (the API's marks/list comes back empty at some schools; bySubject has them all) */
export async function marksBySubject(config: Cfg): Promise<{ marks: Mark[]; subjects: SubjectMarks[] }> {
  const marks: Mark[] = [], subjects: SubjectMarks[] = [];
  for (const c of await kids(config)) {
    const d = await sol(config, `/api/v1/students/${c.id}/marks/bySubject`);
    for (const s of d.subjects ?? []) {
      const name = String(s.subject?.name ?? s.subject?.abbrev ?? "");
      subjects.push({ child: c.name, subject: name, abbrev: String(s.subject?.abbrev ?? ""), average: String(s.averageText ?? ""), count: (s.marks ?? []).length });
      for (const m of s.marks ?? []) marks.push({ id: String(m.id ?? `${m.markDate}-${m.theme}`), child: c.name, subject: name,
        mark: String(m.markText || m.calculatedMarkText || ""), theme: plain(m.theme ?? ""), comment: plain(m.verbalEvaluation || m.comment || ""),
        weight: Number(m.weight) || 0, date: String(m.markDate ?? ""), signed: !!m.signedDate });
    }
  }
  marks.sort((a, b) => b.date.localeCompare(a.date));
  return { marks, subjects };
}
export async function marks(config: Cfg, daysBack = 30): Promise<Mark[]> {
  const from = ago(daysBack);
  return (await marksBySubject(config)).marks.filter((m) => m.date.slice(0, 10) >= from);
}

export interface Payment { id: string; child: string; title: string; amount: number; due: string; status: string }
export async function payments(config: Cfg): Promise<Payment[]> {
  const out: Payment[] = [];
  for (const c of await kids(config)) {
    const d = await sol(config, `/api/v1/student/${c.id}/payments/regularpayments`);
    for (const p of d.payments ?? []) out.push({ id: String(p.paymentsId), child: c.name, title: String(p.title ?? "").replace(/\s+/g, " ").trim(), amount: Number(p.amount) || 0, due: String(p.dueDate ?? ""), status: String(p.status ?? "") });
  }
  return out;
}

export interface Lesson { from: string; to: string; subject: string; teacher: string; room: string; kind: string; note: string }
export interface SchoolDay { date: string; child: string; lessons: Lesson[] }
/** Each child's timetable for the days from..to (YYYY-MM-DD); "kind" is empty for a regular lesson, else e.g. Suplování, Akce */
export async function timetable(config: Cfg, from: string, to: string): Promise<SchoolDay[]> {
  const out: SchoolDay[] = [];
  for (const c of await kids(config)) {
    const d = await sol(config, "/api/v1/timeTable", { StudentId: c.id, DateFrom: from, DateTo: to });
    for (const dd of d.days ?? []) out.push({ date: String(dd.date ?? "").slice(0, 10), child: c.name, lessons: (dd.schedules ?? []).map((x: any) => ({
      from: String(x.beginTime ?? "").slice(11, 16), to: String(x.endTime ?? "").slice(11, 16), subject: String(x.subject?.name ?? x.title ?? ""),
      teacher: String(x.teachers?.[0]?.displayName ?? ""), room: String(x.rooms?.[0]?.abbrev ?? ""),
      kind: x.hourType?.id && x.hourType.id !== "ROZVRH" ? String(x.hourType.description ?? x.hourType.id) : "", note: String(x.title ?? x.hourKind?.name ?? "") })) });
  }
  return out;
}

export interface Overview {
  at: string; who: string | null; children: Child[]; homework: Homework[]; payments: Payment[]; paid: Payment[];
  messages: Message[]; marks: Mark[]; subjects: SubjectMarks[]; days: SchoolDay[]; off: { date: string; title: string }[]; errors: string[];
}
/** A "day" that is only a school event like Vánoční prázdniny or ředitelské volno: no school */
const isOff = (d: SchoolDay) => d.lessons.length > 0 && d.lessons.every((l) => l.kind && /prázdnin|volno|svátek/i.test(`${l.subject} ${l.note}`));
let overviewCache: { at: number; data: Overview; key: string } | null = null;
/** Everything at a glance (for the map's day panel and the school dashboard); kept for 10 minutes */
export async function overview(config: Cfg, fresh = false): Promise<Overview> {
  const key = String(config.username);
  if (!fresh && overviewCache && overviewCache.key === key && Date.now() - overviewCache.at < 10 * 60e3) return overviewCache.data;
  const errors: string[] = [];
  const safe = async <T>(f: () => Promise<T>, empty: T): Promise<T> => { try { return await f(); } catch (e) { errors.push((e as Error).message); return empty; } };
  const today = ymd(new Date());
  const [ch, hw, pay, msgs, mk, days] = await Promise.all([
    safe(() => kids(config), []), safe(() => homework(config), []), safe(() => payments(config), []),
    safe(() => messages(config, { days: 30 }), []), safe(() => marksBySubject(config), { marks: [] as Mark[], subjects: [] as SubjectMarks[] }), safe(() => timetable(config, today, ago(-21)), []),
  ]);
  const data: Overview = {
    at: new Date().toISOString(), who: config.who ? String(config.who) : null, children: ch,
    homework: hw.filter((h) => !h.done || Date.parse(h.due) > Date.now() - 2 * 86400e3).sort((a, b) => a.due.localeCompare(b.due)),
    payments: pay.filter((p) => p.status !== "paid").sort((a, b) => a.due.localeCompare(b.due)),
    paid: pay.filter((p) => p.status === "paid").sort((a, b) => b.due.localeCompare(a.due)).slice(0, 5),
    messages: msgs.slice(0, 15).map((m) => ({ ...m, text: m.text.slice(0, 3000) })), marks: mk.marks.filter((m) => m.date.slice(0, 10) >= ago(30)), subjects: mk.subjects.filter((x) => x.count),
    days: days.filter((d) => d.lessons.length && !isOff(d)), off: days.filter(isOff).map((d) => ({ date: d.date, title: d.lessons[0].subject || d.lessons[0].note })), errors,
  };
  if (!errors.length || !overviewCache) overviewCache = { at: Date.now(), data, key };
  return data;
}

// ---- background check -----------------------------------------------------------------------------------------

const seen = (kind: string) => new Set(app!.store("school-online").get<string[]>("seen", kind) ?? []);
const remember = (kind: string, ids: Iterable<string>) => app!.store("school-online").put("seen", kind, [...ids].slice(-1000));

async function tell(config: Cfg, text: string) {
  const { messagePerson } = await import("./whatsapp.ts");
  await messagePerson(String(config.notify), text);
}

/** A new message from school → an agent summarises it in the person's WhatsApp chat (so they can reply "add it to the calendar") */
async function tellMessage(config: Cfg, m: Message) {
  const wa = app!.registry.get("whatsapp");
  const { numberFor } = await import("./whatsapp.ts");
  const number = wa ? numberFor(app!.registry.config(wa), String(config.notify)) : null;
  const header = `📚 Škola OnLine – ${m.from}: ${m.title}`;
  if (!number || !config.summarize) return tell(config, `${header}\n\n${m.text.slice(0, 1500)}`);
  const prompt = `[Automaticky ze Školy OnLine, ne ode mě] Přišla nová zpráva ze školy${config.who ? ` (${config.who})` : ""}.\n` +
    `Od: ${m.from}\nKdy: ${new Date(m.date).toLocaleString("cs-CZ")}\nPředmět: ${m.title}\n${m.attachments.length ? `Přílohy: ${m.attachments.join(", ")}\n` : ""}\n${m.text.slice(0, 4000)}\n\n` +
    `Začni přesně řádkem „${header}“, pak prázdný řádek a pak mi ji shrň česky ve 2–4 krátkých větách: o co jde, kdy, co je potřeba přinést, zaplatit nebo udělat a do kdy. Nic si nevymýšlej. ` +
    `Když je tam konkrétní termín akce, zeptej se, jestli ho mám dát do kalendáře. Když jde jen o informaci bez úkolu, řekni to jednou větou.`;
  const res = await app!.engine.turn({ channel: "whatsapp", text: prompt, user: String(config.notify), session: number, context: { jid: `${number}@s.whatsapp.net` } });
  // a sync agent answers here (an async one delivers to the chat by itself); the answer starts with the header
  if (res.answer) await tell(config, res.answer.startsWith("📚") ? res.answer : `${header}\n\n${res.answer}`);
}

export async function poll(config: Cfg) {
  const store = app!.store("school-online");
  const first = !store.get("seen", "started");
  const news: string[] = [];
  let msgs: Message[] = [];
  const check = async <T extends { id: string }>(kind: string, items: T[], line: (x: T) => string | null) => {
    const known = seen(kind), newKind = !store.get("seen", kind);
    const fresh = items.filter((x) => !known.has(x.id));
    if (!first && !newKind) for (const x of fresh) { const l = line(x); if (l) news.push(l); }
    remember(kind, [...known, ...fresh.map((x) => x.id)]);
    return fresh;
  };
  const errors: string[] = [];
  const step = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { errors.push((e as Error).message); } };
  await step(async () => { msgs = await check("messages", await messages(config, { days: 14 }), () => null); });
  // homework that's due today or earlier can't be done in time any more: no point telling
  await step(async () => { await check("homework", (await homework(config)).filter((h) => !h.done && (!h.due || h.due.slice(0, 10) > ymd(new Date()))), (h) => `📝 ${h.child} – úkol${h.subject ? ` (${h.subject})` : ""}${h.due ? `, do ${day(h.due)}` : ""}: ${h.task}`); });
  // "marks2": marks from bySubject (the old "marks" list was always empty); a new kind starts silently
  await step(async () => { await check("marks2", await marks(config, 30), (m) => `🎓 ${m.child} – ${m.subject}: ${m.mark}${m.theme ? ` (${m.theme})` : ""}${m.comment ? ` – „${m.comment}“` : ""}`); });
  await step(async () => { await check("payments", await payments(config), (p) => p.status === "paid" ? null : `💳 ${p.child} – platba: ${p.title}, ${p.amount.toLocaleString("cs-CZ")} Kč, splatnost ${day(p.due)}`); });
  overviewCache = null;
  store.put("seen", "started", new Date().toISOString());
  store.put("state", "last", { at: new Date().toISOString(), errors, first });
  if (first || !config.notify) return { first, messages: msgs.length, news: news.length, errors };
  for (const m of msgs.sort((a, b) => a.date.localeCompare(b.date))) await tellMessage(config, m).catch((e) => errors.push((e as Error).message));
  if (news.length) await tell(config, `📚 Škola OnLine\n${news.join("\n")}`).catch((e) => errors.push((e as Error).message));
  if (errors.length) console.error("school-online:", errors.join("; "));
  return { first, messages: msgs.length, news: news.length, errors };
}

function due(config: Cfg, now = new Date()) {
  const h = now.getHours();
  const [from, to] = [Number(config.fromHour ?? 6), Number(config.toHour ?? 22)];
  return h >= from && h < to && Date.now() - lastPoll >= Number(config.pollMinutes ?? 30) * 60e3;
}

// ---- module -----------------------------------------------------------------------------------------------------

const schoolOnline: Module = {
  id: "school-online",
  name: "Škola OnLine",
  description: "Messages from school, homework, marks and payments from Škola OnLine; tells you on WhatsApp when something new arrives.",
  category: "tools",
  help: "Reads a parent's Škola OnLine (skolaonline.cz) through its official API: messages from teachers, homework, marks and payments for each child. \"Co má Elenka za úkol?\", \"psala něco třídní?\". Every half hour (by default) it checks for anything new and sends it on WhatsApp to the person in *Tell on WhatsApp*: a message from school goes through the agent, which sums it up and offers to put a date in the calendar; homework, marks and payments come as short lines. The first check only remembers what's already there. Needs the login of a parent account.",
  settings: {
    username: { label: "Login (user name)", type: "string", default: "", required: true, env: "SOL_USER" },
    password: { label: "Password", type: "string", secret: true, required: true, env: "SOL_PASS" },
    who: { label: "Whose school it is", type: "string", default: "", help: "The child's name, for the assistant, e.g. Elenka." },
    notify: { label: "Tell on WhatsApp (user id)", type: "string", default: "", help: "A user id from the WhatsApp allowed list, e.g. pavel. Empty: no messages, the tool still works." },
    summarize: { label: "Sum up school messages with the agent", type: "boolean", default: true, help: "Off: the message's text is sent as it is." },
    pollMinutes: { label: "Check every … minutes", type: "number", default: 30 },
    fromHour: { label: "Check from (hour)", type: "number", default: 6 },
    toHour: { label: "Check until (hour)", type: "number", default: 22 },
  },
  init(a) {
    app = a;
    if (!timer && process.env.NODE_ENV !== "test") {
      timer = setInterval(() => {
        if (!a.settings.enabledModules().includes("school-online")) return;
        const config = a.registry.config(a.registry.get("school-online")!);
        if (!config.username || !config.password || !due(config)) return;
        lastPoll = Date.now();
        poll(config).catch((e) => console.error("school-online poll:", (e as Error).message));
      }, 60_000);
      (timer as any).unref?.();
    }
  },
  tools: (config): Tool[] => [{
    name: "school_online",
    description: `Škola OnLine${config.who ? ` (${config.who})` : ""}: messages from school (teachers), homework, marks or payments. what: messages | homework | marks | payments | timetable.`,
    kind: "read",
    parameters: { type: "object", properties: {
      what: { type: "string", enum: ["messages", "homework", "marks", "payments", "timetable"] },
      date: { type: "string", description: "timetable: YYYY-MM-DD (default today); returns that day and the next 6" },
      days: { type: "number", description: "messages and marks: how many days back (default 30)" },
      search: { type: "string", description: "messages: full-text search" },
    }, required: ["what"] },
    async run(args) {
      const days = Number(args.days) || 30;
      switch (args.what) {
        case "messages": return (await messages(config, { days, search: args.search as string | undefined })).map((m) => ({ ...m, text: m.text.slice(0, 2500) }));
        case "homework": return (await homework(config)).filter((h) => !h.done || Date.parse(h.due) > Date.now() - 7 * 86400e3);
        case "marks": return marks(config, days);
        case "payments": return (await payments(config)).slice(0, 15);
        case "timetable": { const from = /^\d{4}-\d{2}-\d{2}$/.test(String(args.date)) ? String(args.date) : ymd(new Date()); const to = new Date(from + "T12:00"); to.setDate(to.getDate() + 6); return (await timetable(config, from, ymd(to))).filter((d) => d.lessons.length); }
        default: throw new Error("what: messages, homework, marks or payments");
      }
    },
  }],
  routes: [
    { method: "POST", path: "/poll", auth: "admin", async handle(_r, ctx) { lastPoll = Date.now(); return Response.json(await poll(ctx.config)); } },
    // the school dashboard: everything at a glance, plus the canteen's menu when School lunch is on
    { method: "GET", path: "/overview", auth: "admin", async handle(req, ctx) {
      const data: Record<string, unknown> = { ...(await overview(ctx.config, new URL(req.url).searchParams.has("fresh"))) };
      if (ctx.app.settings.enabledModules().includes("school-lunch")) {
        const lm = ctx.app.registry.get("school-lunch")!; const lc = ctx.app.registry.config(lm);
        if (lc.canteen && lc.username && lc.password) {
          try { const { menu } = await import("./school-lunch.ts"); const today = ymd(new Date()); data.lunch = { who: lc.who || null, days: (await menu(lc)).filter((d) => d.date >= today && d.meals.length).slice(0, 5) }; }
          catch (e) { data.lunch = { error: (e as Error).message }; }
        } else data.lunch = { error: "School lunch is on but not set up" };
      }
      return Response.json(data);
    } },
    { method: "GET", path: "/status", auth: "admin", handle: () => Response.json(app!.store("school-online").get("state", "last") ?? null) },
  ],
};

export default schoolOnline;
