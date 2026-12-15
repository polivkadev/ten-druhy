// Reminders and scheduled tasks, for every channel. A reminder says its text at the time; a task runs a
// request through an agent and delivers the answer (e.g. "every weekday at 7:30, summarise my day").
// Delivery goes back to where it was set (the speaker that heard it, the WhatsApp chat…), or to a
// channel chosen in the request.
import type { App } from "../app.ts";
import { newId } from "../db.ts";
import type { Module, Tool } from "../types.ts";

let app: App | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

export interface Reminder {
  id: string; at: string; text: string; kind: "message" | "task"; repeat: "none" | "daily" | "weekdays" | "weekly";
  channel: string; user: string | null; session: string; callback?: string; context?: Record<string, unknown>; created: string;
}

const all = (): Reminder[] => app!.settings.get("reminders", [] as Reminder[]);
const save = (r: Reminder[]) => app!.settings.set("reminders", r);

export function nextAt(r: Reminder, from = new Date(r.at)): string | null {
  if (r.repeat === "none") return null;
  const d = new Date(from);
  do { d.setDate(d.getDate() + (r.repeat === "weekly" ? 7 : 1)); } while (r.repeat === "weekdays" && (d.getDay() === 0 || d.getDay() === 6));
  return d.toISOString();
}

export async function fire(r: Reminder) {
  let answer = r.text;
  if (r.kind === "task") {
    const agent = String(app!.registry.config(app!.registry.get("reminders")!).taskAgent || "deep");
    const res = await app!.engine.turn({ channel: r.channel, text: r.text, user: r.user, session: `${r.session}:task`, agentOverride: agent, context: r.context, callback: r.callback });
    answer = res.status === "pending" ? "" : res.answer ?? ""; // async agents deliver by themselves
    if (!answer) return;
  } else answer = `⏰ ${r.text}`;
  await app!.engine.deliver(r.channel, r.callback, { reminder: r.id, channel: r.channel, user: r.user, status: "done", answer, context: r.context ?? null });
}

export async function tick(now = Date.now()) {
  const list = all();
  const due = list.filter((r) => Date.parse(r.at) <= now);
  if (!due.length) return 0;
  const keep = list.filter((r) => Date.parse(r.at) > now);
  for (const r of due) {
    try { await fire(r); } catch (e) { console.error("reminder", r.id, (e as Error).message); }
    const next = nextAt(r);
    if (next) keep.push({ ...r, at: next });
  }
  save(keep);
  return due.length;
}

const reminders: Module = {
  id: "reminders",
  name: "Reminders",
  description: "Reminders and repeating tasks for every channel; delivered back where they were set.",
  category: "tools",
  help: "Lets agents set reminders and repeating tasks (“remind me at 7”, “every Monday summarise my week”). They're delivered back where they were set: the speaker that heard it, the WhatsApp chat.",
  settings: {
    taskAgent: { label: "Agent that runs tasks", type: "string", default: "deep" },
    timeZone: { label: "Time zone for the agents' times", type: "string", default: Intl.DateTimeFormat().resolvedOptions().timeZone },
  },
  init(a) {
    app = a;
    if (!timer && process.env.NODE_ENV !== "test") { timer = setInterval(() => { if (a.settings.enabledModules().includes("reminders")) tick().catch(() => {}); }, 20_000); (timer as any).unref?.(); }
  },
  tools: (config): Tool[] => [
    {
      name: "reminder_set",
      description: `Set a reminder (said at the time) or a task (a request an agent runs at the time, its answer is delivered). Times are ISO 8601 with offset; local time zone ${config.timeZone}. Delivered back to this conversation unless another channel is given.`,
      kind: "write",
      parameters: { type: "object", properties: {
        at: { type: "string", description: "when, ISO 8601 with offset, e.g. 2026-12-16T07:30:00+01:00" },
        text: { type: "string", description: "what to say, or the request for a task" },
        kind: { type: "string", enum: ["message", "task"] },
        repeat: { type: "string", enum: ["none", "daily", "weekdays", "weekly"] },
        channel: { type: "string", description: "optional: deliver to another channel (e.g. whatsapp)" },
      }, required: ["at", "text"] },
      async run(args, ctx) {
        const at = new Date(String(args.at));
        if (isNaN(at.getTime())) throw new Error("at must be an ISO date-time");
        const other = typeof args.channel === "string" && args.channel && args.channel !== ctx.channel;
        const r: Reminder = {
          id: newId().slice(0, 8), at: at.toISOString(), text: String(args.text), kind: args.kind === "task" ? "task" : "message",
          repeat: (["daily", "weekdays", "weekly"].includes(String(args.repeat)) ? args.repeat : "none") as Reminder["repeat"],
          channel: other ? String(args.channel) : ctx.channel, user: ctx.user?.id ?? null, session: ctx.sessionId,
          callback: other ? undefined : ctx.turn?.callback, context: other ? undefined : ctx.turn?.context, created: new Date().toISOString(),
        };
        save([...all(), r]);
        return { set: true, id: r.id, at: at.toLocaleString("cs-CZ", { timeZone: String(config.timeZone) }), repeat: r.repeat, channel: r.channel };
      },
    },
    {
      name: "reminders_list", description: "The reminders and tasks that are set.", kind: "read",
      parameters: { type: "object", properties: {} },
      async run(_a, ctx) {
        return all().filter((r) => !ctx.user || !r.user || r.user === ctx.user.id)
          .map((r) => ({ id: r.id, at: new Date(r.at).toLocaleString("cs-CZ", { timeZone: String(config.timeZone) }), text: r.text, kind: r.kind, repeat: r.repeat, channel: r.channel }));
      },
    },
    {
      name: "reminder_cancel", description: "Cancel a reminder or task by id.", kind: "write",
      parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      async run(args) {
        const list = all(); const next = list.filter((r) => r.id !== args.id);
        if (next.length === list.length) throw new Error(`no reminder ${args.id}`);
        save(next); return { cancelled: args.id };
      },
    },
  ],
  routes: [
    { method: "GET", path: "/list", auth: "admin", handle: () => Response.json(all()) },
    {
      method: "POST", path: "/add", auth: "admin",
      async handle(req) {
        const b = await req.json().catch(() => ({})) as Partial<Reminder>;
        const at = new Date(String(b.at));
        if (!b.text?.trim() || isNaN(at.getTime())) return Response.json({ error: "text and at are required" }, { status: 400 });
        const r: Reminder = { id: newId().slice(0, 8), at: at.toISOString(), text: b.text.trim(), kind: b.kind === "task" ? "task" : "message",
          repeat: (["daily", "weekdays", "weekly"].includes(String(b.repeat)) ? b.repeat : "none") as Reminder["repeat"],
          channel: String(b.channel || "whatsapp"), user: b.user ?? null, session: `admin:${Date.now()}`, created: new Date().toISOString() };
        save([...all(), r]);
        return Response.json(r);
      },
    },
    { method: "DELETE", path: "/:id", auth: "admin", handle: (_r, ctx) => { const list = all(); save(list.filter((r) => r.id !== ctx.params.id)); return Response.json({ ok: list.length !== all().length }); } },
  ],
};

export default reminders;
