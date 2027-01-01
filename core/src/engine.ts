// The engine: one turn = route → agent loop (model ↔ tools) → answer, with sessions,
// confirmations, hand-offs between agents, async delivery and a trace of every step.
import type { DB } from "./db.ts";
import { newId, now } from "./db.ts";
import { inScope, type Settings } from "./settings.ts";
import type { Registry } from "./registry.ts";
import type { AgentConfig, ChatMessage, ToolCall, ToolSpec, User } from "./types.ts";
import { route } from "./router.ts";
import { guessLang, yesNo } from "./text.ts";

export interface TurnInput {
  channel: string;
  text: string;
  /** user id; channel keys bound to a user override it */
  user?: string | null;
  /** conversation id within the channel (default: the user, or "default") */
  session?: string;
  lang?: string;
  /** free-form facts from the channel, e.g. { room: "office" } */
  context?: Record<string, unknown>;
  /** URL that gets late (async) answers for this turn, e.g. the Home Assistant integration's webhook */
  callback?: string;
  /** skip the router and use this agent (announcements, tests) */
  agentOverride?: string;
}

export interface TurnResult {
  turnId: string;
  sessionId: string;
  status: "done" | "pending" | "error";
  answer: string | null;
  agent: string | null;
  rule: string | null;
  /** set when another agent continues in the background */
  followUp?: string;
  /** set when the answer asks the user to confirm an action */
  confirmation?: { id: string; summary: string };
  error?: string;
}

type Step = Record<string, unknown> & { type: string };

const T: Record<string, Record<string, string>> = {
  en: { moment: "One moment, I'll look into it.", cancelled: "Cancelled.", failed: "Sorry, that didn't work.", noAnswer: "I don't have an answer.", confirm: "Should I do this: {s}?" },
  cs: { moment: "Moment, mrknu na to.", cancelled: "Zrušeno.", failed: "Promiň, to se nepovedlo.", noAnswer: "Na tohle nemám odpověď.", confirm: "Mám to udělat: {s}?" },
};
const t = (lang: string, k: string) => (T[lang] ?? T.en)[k];

const HANDOFF: ToolSpec = {
  name: "handoff",
  description: "Hand the request to a slower, more capable agent (notes, mail, documents, research, anything you can't do with your own tools). Its answer reaches the user by itself later. Call it with the full request, then say only a very short acknowledgement.",
  parameters: { type: "object", properties: { request: { type: "string", description: "The user's request in full, with any context needed" } }, required: ["request"] },
};

export class Engine {
  constructor(private db: DB, private settings: Settings, private registry: Registry) {}

  /** In-flight background turns (tests and graceful shutdown can await them) */
  readonly background = new Set<Promise<unknown>>();

  async turn(input: TurnInput): Promise<TurnResult> {
    const user = this.settings.user(input.user ?? null);
    const sessionId = `${input.channel}:${input.session ?? user?.id ?? "default"}`;
    // Short replies ("ne", "ok") don't show their language: fall back to the conversation's last message
    const prev = this.db.query("SELECT content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1").get(sessionId) as { content: string } | null;
    const lang = input.lang ?? user?.lang ?? guessLang(input.text, prev ? guessLang(prev.content, this.settings.lang()) : this.settings.lang());
    this.db.query("INSERT INTO sessions (id, channel, user_id, updated) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated = excluded.updated")
      .run(sessionId, input.channel, user?.id ?? null, now());
    const turnId = newId();
    this.db.query("INSERT INTO turns (id, session_id, channel, user_id, text, status, created, callback, context) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)")
      .run(turnId, sessionId, input.channel, user?.id ?? null, input.text, now(), input.callback ?? null, input.context ? JSON.stringify(input.context) : null);
    const started = performance.now();
    const steps: Step[] = [];

    try {
      // 1. A reply to a pending confirmation?
      const confirmed = await this.handleConfirmation(sessionId, input, user, lang, steps);
      if (confirmed) return this.finish(turnId, sessionId, started, steps, confirmed);

      // 2. Route
      const r = input.agentOverride
        ? { agent: input.agentOverride, rule: null, checked: [] }
        : route(this.settings.rules(), this.settings.defaultAgent(), { channel: input.channel, user: user?.id ?? null, text: input.text, hour: new Date().getHours() });
      steps.push({ type: "route", rule: r.rule?.id ?? null, agent: r.agent, checked: r.checked });
      const agent = this.settings.agent(r.agent);
      if (!agent) throw new Error(`agent "${r.agent}" doesn't exist`);

      // 3. Async agents answer later
      if (agent.mode === "async") {
        this.spawn(turnId, sessionId, agent, input, user, lang, steps, started, r.rule?.id ?? null);
        return { turnId, sessionId, status: "pending", answer: null, agent: agent.id, rule: r.rule?.id ?? null };
      }

      const out = await this.runAgent(agent, sessionId, input, user, lang, steps, turnId);
      return this.finish(turnId, sessionId, started, steps, { ...out, agent: out.agent ?? agent.id, rule: r.rule?.id ?? null });
    } catch (e) {
      const msg = (e as Error).message;
      steps.push({ type: "error", message: msg });
      this.db.query("UPDATE turns SET status = 'error', error = ?, ms = ?, trace = ?, finished = ? WHERE id = ?")
        .run(msg, Math.round(performance.now() - started), JSON.stringify(steps), now(), turnId);
      return { turnId, sessionId, status: "error", answer: t(lang, "failed"), agent: null, rule: null, error: msg };
    }
  }

  private finish(turnId: string, sessionId: string, started: number, steps: Step[], out: Partial<TurnResult> & { answer: string | null }): TurnResult {
    this.db.query("UPDATE turns SET status = 'done', answer = ?, agent = ?, rule = ?, ms = ?, trace = ?, finished = ? WHERE id = ?")
      .run(out.answer, out.agent ?? null, out.rule ?? null, Math.round(performance.now() - started), JSON.stringify(steps), now(), turnId);
    return { turnId, sessionId, status: "done", answer: out.answer, agent: out.agent ?? null, rule: out.rule ?? null, followUp: out.followUp, confirmation: out.confirmation };
  }

  private spawn(turnId: string, sessionId: string, agent: AgentConfig, input: TurnInput, user: User | null, lang: string, steps: Step[], started: number, rule: string | null) {
    this.db.query("UPDATE turns SET status = 'pending', agent = ?, rule = ? WHERE id = ?").run(agent.id, rule, turnId);
    const job = (async () => {
      let answer: string | null = null, status = "done", error: string | null = null;
      try {
        const out = await this.runAgent(agent, sessionId, input, user, lang, steps, turnId);
        answer = out.answer;
      } catch (e) {
        status = "error"; error = (e as Error).message; answer = t(lang, "failed");
        steps.push({ type: "error", message: error });
      }
      this.db.query("UPDATE turns SET status = ?, answer = ?, error = ?, ms = ?, trace = ?, finished = ? WHERE id = ?")
        .run(status, answer, error, Math.round(performance.now() - started), JSON.stringify(steps), now(), turnId);
      await this.deliver(input.channel, input.callback, { turnId, sessionId, channel: input.channel, user: user?.id ?? null, status, answer, context: input.context ?? null });
    })();
    this.background.add(job);
    job.finally(() => this.background.delete(job));
  }

  /** Listeners for late answers inside the process (channel modules such as WhatsApp use this) */
  readonly listeners = new Set<(payload: Record<string, unknown>) => void | Promise<void>>();

  /** Send a message to a channel outside a turn (reminders, scheduled tasks): listeners, the callback and the channel webhook */
  async deliver(channel: string, callback: string | undefined, payload: Record<string, unknown>) {
    for (const l of this.listeners) { try { await l(payload); } catch { /* a listener's problem */ } }
    for (const hook of new Set([callback, this.settings.channel(channel).webhook].filter(Boolean) as string[])) {
      try {
        await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000) });
      } catch { /* the answer is still in GET /v1/turns/:id */ }
    }
  }

  // ---------- confirmations ----------

  private async handleConfirmation(sessionId: string, input: TurnInput, user: User | null, lang: string, steps: Step[]) {
    const p = this.db.query("SELECT * FROM pending_actions WHERE session_id = ? AND status = 'waiting' ORDER BY created DESC LIMIT 1").get(sessionId) as
      | { id: string; tool: string; args: string; summary: string; agent: string; created: string } | null;
    if (!p) return null;
    const fresh = Date.now() - Date.parse(p.created) < 10 * 60_000;
    const answer = fresh ? yesNo(input.text) : null;
    if (answer === null) {
      this.db.query("UPDATE pending_actions SET status = 'expired' WHERE id = ?").run(p.id);
      steps.push({ type: "confirmation", id: p.id, result: "expired" });
      return null;
    }
    if (answer === "no") {
      this.db.query("UPDATE pending_actions SET status = 'cancelled' WHERE id = ?").run(p.id);
      steps.push({ type: "confirmation", id: p.id, result: "cancelled" });
      const text = t(lang, "cancelled");
      this.remember(sessionId, input.text, text);
      return { answer: text, agent: p.agent, rule: null };
    }
    const started = performance.now();
    let result: string;
    try {
      result = JSON.stringify(await this.registry.runTool(p.tool, JSON.parse(p.args), { user, channel: input.channel, sessionId, lang })) ?? "ok";
      this.db.query("UPDATE pending_actions SET status = 'done' WHERE id = ?").run(p.id);
    } catch (e) {
      result = `error: ${(e as Error).message}`;
      this.db.query("UPDATE pending_actions SET status = 'failed' WHERE id = ?").run(p.id);
    }
    steps.push({ type: "tool", name: p.tool, args: JSON.parse(p.args), kind: "confirm", confirmed: true, ms: Math.round(performance.now() - started), result: result.slice(0, 2000) });
    const agent = this.settings.agent(p.agent);
    if (!agent) return { answer: result.startsWith("error") ? t(lang, "failed") : "OK.", agent: p.agent, rule: null };
    const note = `The user confirmed "${p.summary}". The action ran (${p.tool}). Result: ${result.slice(0, 2000)}. Tell the user briefly what happened.`;
    const out = await this.runAgent({ ...agent, mode: "sync" }, sessionId, input, user, lang, steps, null, note);
    return { ...out, agent: agent.id, rule: null };
  }

  // ---------- the agent loop ----------

  private async runAgent(agent: AgentConfig, sessionId: string, input: TurnInput, user: User | null, lang: string, steps: Step[], turnId: string | null, note?: string)
    : Promise<{ answer: string; agent: string; followUp?: string; confirmation?: TurnResult["confirmation"] }> {
    const p = this.registry.provider(agent.provider);
    if (!p) throw new Error(`provider "${agent.provider}" isn't enabled`);
    const all = this.registry.tools();
    const allowed = (agent.tools.includes("*") ? all : all.filter((x) => agent.tools.includes(x.tool.name)))
      .filter((x) => inScope(user?.scope, x.tool.name, x.module));
    const specs: ToolSpec[] = allowed.map(({ tool }) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }));
    const target = agent.handoffTo && user?.scope?.handoff !== false ? this.settings.agent(agent.handoffTo) : undefined;
    if (target) specs.push(HANDOFF);

    const system = await this.systemPrompt(agent, input, user, lang, note);
    const history = agent.memory === "session" ? this.history(sessionId) : [];
    const messages: ChatMessage[] = [...history, { role: "user", content: input.text }];
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), agent.timeoutMs);
    let confirmation: TurnResult["confirmation"];
    try {
      for (let step = 0; step < agent.maxSteps; step++) {
        const t0 = performance.now();
        const ctx = { user, channel: input.channel, sessionId, lang, turn: { callback: input.callback, context: input.context } };
        const runtime = {
          sessionId, agent: agent.id, channel: input.channel, lang, user, tools: specs.filter((x) => x.name !== "handoff"),
          call: (name: string, args: Record<string, unknown>) => this.callTool({ id: newId(), name, args }, allowed, ctx, agent, steps, (c) => { confirmation = c; }),
        };
        const res = await p.provider.chat({ runtime, model: agent.model, system, messages, tools: specs, temperature: agent.temperature, maxTokens: agent.maxTokens, signal: ac.signal }, p.config);
        steps.push({ type: "model", agent: agent.id, provider: agent.provider, model: agent.model, ms: Math.round(performance.now() - t0), usage: res.usage, text: res.text, toolCalls: res.toolCalls });
        if (!res.toolCalls.length) {
          const answer = res.text.trim() || t(lang, "noAnswer");
          this.remember(sessionId, input.text, answer);
          return { answer, agent: agent.id, confirmation };
        }
        messages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });

        const handoff = res.toolCalls.find((c) => c.name === "handoff");
        if (handoff && target) {
          const request = String(handoff.args.request ?? input.text);
          steps.push({ type: "handoff", from: agent.id, to: target.id, request });
          const ack = res.text.trim() || t(lang, "moment");
          if (target.mode === "async") {
            const child = this.childTurn(sessionId, input, request);
            this.spawn(child, sessionId, target, { ...input, text: request }, user, lang, [{ type: "handoff", from: agent.id, parent: turnId }], performance.now(), null);
            this.remember(sessionId, input.text, ack);
            return { answer: ack, agent: agent.id, followUp: child };
          }
          return this.runAgent(target, sessionId, { ...input, text: request }, user, lang, steps, turnId);
        }

        for (const call of res.toolCalls) {
          const content = await this.callTool(call, allowed, ctx, agent, steps, (c) => { confirmation = c; });
          messages.push({ role: "tool", toolCallId: call.id, name: call.name, content });
        }
      }
      const answer = t(lang, "noAnswer");
      this.remember(sessionId, input.text, answer);
      return { answer, agent: agent.id, confirmation };
    } catch (e) {
      if (ac.signal.aborted) throw new Error(`agent "${agent.id}" timed out after ${agent.timeoutMs} ms`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callTool(call: ToolCall, allowed: ReturnType<Registry["tools"]>, ctx: { user: User | null; channel: string; sessionId: string; lang: string },
    agent: AgentConfig, steps: Step[], onConfirm: (c: { id: string; summary: string }) => void): Promise<string> {
    const entry = allowed.find((x) => x.tool.name === call.name);
    if (!entry) { steps.push({ type: "tool", name: call.name, error: "not allowed" }); return `error: tool "${call.name}" isn't available`; }
    const { tool, config } = entry;
    if (tool.kind === "confirm") {
      const summary = tool.summarize?.(call.args, { ...ctx, config }) ?? `${tool.name} ${JSON.stringify(call.args)}`;
      const id = newId();
      this.db.query("UPDATE pending_actions SET status = 'replaced' WHERE session_id = ? AND status = 'waiting'").run(ctx.sessionId);
      this.db.query("INSERT INTO pending_actions (id, session_id, tool, args, summary, agent, created) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, ctx.sessionId, tool.name, JSON.stringify(call.args), summary, agent.id, now());
      steps.push({ type: "tool", name: tool.name, args: call.args, kind: "confirm", pending: id, summary });
      onConfirm({ id, summary });
      return `NOT DONE YET. This action needs the user's confirmation. Ask them in one short question whether to do it: "${summary}". It runs only if they say yes.`;
    }
    const t0 = performance.now();
    try {
      const result = await tool.run(call.args, { ...ctx, config });
      const text = typeof result === "string" ? result : JSON.stringify(result);
      steps.push({ type: "tool", name: tool.name, args: call.args, kind: tool.kind, ms: Math.round(performance.now() - t0), result: text?.slice(0, 2000) });
      return (text ?? "ok").slice(0, 8000);
    } catch (e) {
      const msg = (e as Error).message;
      steps.push({ type: "tool", name: tool.name, args: call.args, kind: tool.kind, ms: Math.round(performance.now() - t0), error: msg });
      return `error: ${msg}`;
    }
  }

  private childTurn(sessionId: string, input: TurnInput, text: string) {
    const id = newId();
    this.db.query("INSERT INTO turns (id, session_id, channel, user_id, text, status, created, callback, context) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)")
      .run(id, sessionId, input.channel, input.user ?? null, text, now(), input.callback ?? null, input.context ? JSON.stringify(input.context) : null);
    return id;
  }

  private async systemPrompt(agent: AgentConfig, input: TurnInput, user: User | null, lang: string, note?: string) {
    const personas = this.settings.personas();
    const persona = personas.find((p) => p.id === (agent.persona ?? this.settings.get("personas.default", "neutral"))) ?? personas[0];
    const style = this.settings.channel(input.channel).style;
    const parts: string[] = [];
    if (persona) parts.push(persona.text, persona.styles[style] ?? "");
    if (agent.instructions) parts.push(agent.instructions);
    const facts = [
      `Now: ${new Date().toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" })}.`,
      `Channel: ${input.channel}.`,
      user ? `You're talking to ${user.name}.${user.about ? ` About ${user.name}: ${user.about}` : ""}` : "The speaker isn't identified.",
      `Reply in the language of the user's message (probably ${lang === "cs" ? "Czech" : lang === "en" ? "English" : lang}).`,
    ];
    if (input.context && Object.keys(input.context).length) facts.push(`Channel context: ${JSON.stringify(input.context)}.`);
    facts.push(...(await this.registry.context({ user, channel: input.channel, lang, context: input.context ?? {} })));
    parts.push(facts.join("\n"));
    if (note) parts.push(note);
    return parts.filter(Boolean).join("\n\n");
  }

  // ---------- session memory ----------

  private history(sessionId: string): ChatMessage[] {
    const since = new Date(Date.now() - this.settings.sessionIdleMinutes() * 60_000).toISOString();
    const rows = this.db.query("SELECT role, content FROM messages WHERE session_id = ? AND created >= ? ORDER BY id DESC LIMIT ?")
      .all(sessionId, since, this.settings.historyLimit()) as { role: "user" | "assistant"; content: string }[];
    return rows.reverse().map((r) => ({ role: r.role, content: r.content }));
  }

  private remember(sessionId: string, user: string, assistant: string) {
    const q = this.db.query("INSERT INTO messages (session_id, role, content, created) VALUES (?, ?, ?, ?)");
    q.run(sessionId, "user", user, now());
    q.run(sessionId, "assistant", assistant, now());
  }

  // ---------- reads for the API ----------

  getTurn(id: string) {
    const r = this.db.query("SELECT * FROM turns WHERE id = ?").get(id) as Record<string, unknown> | null;
    if (!r) return null;
    return { ...r, trace: r.trace ? JSON.parse(String(r.trace)) : null };
  }

  listTurns(limit = 50, channel?: string) {
    const rows = channel
      ? this.db.query("SELECT id, session_id, channel, user_id, text, status, answer, rule, agent, ms, created FROM turns WHERE channel = ? ORDER BY created DESC LIMIT ?").all(channel, limit)
      : this.db.query("SELECT id, session_id, channel, user_id, text, status, answer, rule, agent, ms, created FROM turns ORDER BY created DESC LIMIT ?").all(limit);
    return rows;
  }

  getSession(id: string) {
    const s = this.db.query("SELECT * FROM sessions WHERE id = ?").get(id);
    if (!s) return null;
    const messages = this.db.query("SELECT role, content, created FROM messages WHERE session_id = ? ORDER BY id").all(id);
    return { ...(s as object), messages };
  }
}
