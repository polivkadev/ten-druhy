// Builds the app: database, settings, modules, engine. Used by the server, the CLI and the tests.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openDb, type DB } from "./db.ts";
import { Settings } from "./settings.ts";
import { Registry } from "./registry.ts";
import { Engine } from "./engine.ts";
import clock from "./modules/clock.ts";
import demoHouse from "./modules/demo-house.ts";
import demoAi from "./modules/demo-ai.ts";
import { anthropicModule, geminiModule, openaiModule } from "./modules/providers.ts";
import homeAssistant from "./modules/home-assistant.ts";
import notifications from "./modules/notifications.ts";
import claudeCode from "./modules/claude-code.ts";
import endpoints from "./modules/endpoints.ts";
import whatsapp from "./modules/whatsapp.ts";
import houseMap from "./modules/house-map.ts";
import customTools from "./modules/custom-tools.ts";
import reminders from "./modules/reminders.ts";
import speechHlas from "./modules/speech-hlas.ts";
import webSearch from "./modules/web-search.ts";
import { Store } from "./store.ts";
import homelab from "./modules/homelab.ts";
import packages from "./modules/packages.ts";
import schoolLunch from "./modules/school-lunch.ts";
import schoolOnline from "./modules/school-online.ts";
import away from "./modules/away.ts";
import bell from "./modules/bell.ts";
import chores from "./modules/chores.ts";
import push from "./modules/push.ts";
import health from "./modules/health.ts";
import type { AgentConfig, Persona, Rule } from "./types.ts";

export const VERSION = "0.1.0";
export const BUILTIN = [clock, demoHouse, demoAi, geminiModule, anthropicModule, openaiModule, homeAssistant, notifications, claudeCode, endpoints, whatsapp, houseMap, customTools, reminders, speechHlas, webSearch, homelab, packages, schoolLunch, schoolOnline, away, bell, chores, push, health];

/** Something that happened for a person: apps get it live (GET /v1/events) and as a push when they're not open */
export interface AppEvent { user: string | null; type: "answer" | "notice" | "alert" | "today"; title?: string; text?: string; data?: Record<string, unknown> }
export class Events {
  private fns = new Set<(e: AppEvent) => void>();
  on(fn: (e: AppEvent) => void) { this.fns.add(fn); return () => this.fns.delete(fn); }
  emit(e: AppEvent) { for (const f of this.fns) { try { f(e); } catch (err) { console.error("event listener", err); } } }
}

/** store(moduleId): the module's own records in SQLite (state, not settings: not in backups) */
export interface App { db: DB; settings: Settings; registry: Registry; engine: Engine; plugins: string[]; store(module: string): Store; events: Events }

export async function createApp(opts: { db?: string; plugins?: string; demo?: boolean } = {}): Promise<App> {
  const path = opts.db ?? process.env.TD_DB ?? "data/ten-druhy.db";
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = openDb(path);
  const settings = new Settings(db);
  const registry = new Registry(settings);
  for (const m of BUILTIN) registry.add(m);
  const plugins = await registry.loadPlugins(opts.plugins ?? process.env.TD_PLUGINS_DIR);
  if (!settings.get("seeded", false)) seed(settings, opts.demo ?? process.env.TD_DEMO === "1");
  const stores = new Map<string, Store>();
  const app: App = { db, settings, registry, engine: new Engine(db, settings, registry), plugins, events: new Events(),
    store: (m) => { if (!stores.has(m)) stores.set(m, new Store(db, m)); return stores.get(m)!; } };
  // late answers to the apps go out as events (live stream, and push from the push module)
  app.engine.listeners.add((p) => {
    if (p.channel === "app" && p.answer) app.events.emit({ user: (p.user as string) ?? null, type: "answer", text: String(p.answer), data: { turnId: p.turnId, sessionId: p.sessionId } });
  });
  for (const m of registry.list()) await m.init?.(app);
  return app;
}

export const NEUTRAL: Persona = {
  id: "neutral",
  name: "Neutral",
  text: "You are a home assistant for a family. You are friendly, calm and brief. You state facts from tools exactly and never claim something was done unless a tool said so. If you can't do something, say so in one sentence.",
  styles: {
    voice: "Your reply is read aloud by a speaker. One or two short sentences, no lists, no markdown, no emoji, no links. Say numbers and times the way people say them.",
    chat: "You're in a chat. Short paragraphs; simple lists are fine when they help.",
    written: "This text is for other people or to keep: write it plainly and neutrally, without personality.",
  },
};

/** First start: a setup that works out of the box. Demo mode, or real models when keys are in the environment. */
export function seed(settings: Settings, demo: boolean) {
  const hasGemini = !!process.env.GEMINI_API_KEY, hasAnthropic = !!process.env.ANTHROPIC_API_KEY;
  const enabled = ["clock", "notifications", "house-map", "reminders", "custom-tools"];
  if (process.env.HA_URL && process.env.HA_TOKEN) enabled.push("home-assistant");
  if (demo || (!hasGemini && !hasAnthropic)) enabled.push("demo-house", "demo-ai");
  if (hasGemini) enabled.push("gemini");
  if (hasAnthropic) enabled.push("anthropic");
  const fast: AgentConfig = {
    id: "fast", name: "Fast", provider: hasGemini && !demo ? "gemini" : "demo", model: hasGemini && !demo ? "gemini-3.5-flash-lite" : "demo",
    instructions: "You are the fast agent: answer quickly with your tools. For anything that needs notes, mail, documents or research, use the handoff tool.",
    tools: ["*"], handoffTo: "deep", mode: "sync", memory: "session", maxSteps: 4, timeoutMs: 20_000, temperature: 0.4, maxTokens: 600,
  };
  const deep: AgentConfig = {
    id: "deep", name: "Deep", provider: hasAnthropic && !demo ? "anthropic" : "demo", model: hasAnthropic && !demo ? "claude-sonnet-5-5" : "demo",
    instructions: "You are the deep agent: take the time to do the task properly with your tools, then answer briefly.",
    tools: ["*"], mode: "async", memory: "session", maxSteps: 10, timeoutMs: 180_000, maxTokens: 2000,
  };
  const announcer: AgentConfig = {
    id: "announcer", name: "Announcer", provider: fast.provider, model: fast.model,
    instructions: "You are the announcer: you turn a house event into one or two short spoken sentences. Say the event first and exactly; one light remark at most. No questions, no tools.",
    tools: [], mode: "sync", memory: "none", maxSteps: 1, timeoutMs: 8_000, temperature: 0.7, maxTokens: 200,
  };
  const rules: Rule[] = [{
    id: "deep-topics", name: "Notes, mail and research go to the deep agent", enabled: true, agent: "deep",
    match: { keywords: ["notes", "note", "remember", "research", "email", "poznámky", "poznámka", "zapamatuj si", "mail"] },
  }];
  settings.set("lang", "en");
  settings.set("modules.enabled", enabled);
  settings.set("personas", [NEUTRAL]);
  settings.set("personas.default", "neutral");
  settings.set("agents", [fast, deep, announcer]);
  settings.set("rules", rules);
  settings.set("router.defaultAgent", "fast");
  settings.set("channels.voice", { style: "voice" });
  settings.set("channels.chat", { style: "chat" });
  settings.set("channels.cli", { style: "chat" });
  settings.set("seeded", true);
}
