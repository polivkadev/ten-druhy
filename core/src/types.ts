// Shared types of the core. Modules (built-in or plugins) only depend on this file.

export type JSONSchema = { type: string; properties?: Record<string, JSONSchema & { description?: string }>; required?: string[]; items?: JSONSchema; enum?: unknown[]; description?: string };

/** read: no side effects · write: changes something · confirm: runs only after the user says yes */
export type ToolKind = "read" | "write" | "confirm";

export interface ToolContext {
  user: User | null;
  channel: string;
  sessionId: string;
  lang: string;
  /** the turn's delivery info (callback URL, channel context), so a tool can answer later through the same channel */
  turn?: { callback?: string; context?: Record<string, unknown> };
  /** settings of the module that registered the tool */
  config: Record<string, unknown>;
}

export interface Tool {
  name: string;
  description: string;
  parameters: JSONSchema;
  kind: ToolKind;
  /** For confirm tools: one line shown to the user before it runs */
  summarize?(args: Record<string, unknown>, ctx: ToolContext): string;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<unknown>;
}

export interface ToolSpec { name: string; description: string; parameters: JSONSchema }

/** `meta` carries provider data that must be sent back with the call (e.g. Gemini's thought signature) */
export interface ToolCall { id: string; name: string; args: Record<string, unknown>; meta?: Record<string, unknown> }

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

/** What agentic runtimes (e.g. Claude Code) get: the run's identity and a way to call Ten druhý's tools */
export interface AgentRuntime {
  sessionId: string;
  agent: string;
  channel: string;
  lang: string;
  user: User | null;
  tools: ToolSpec[];
  /** Runs a tool the way the engine does (allow list, confirmations, trace); returns the text for the model */
  call(name: string, args: Record<string, unknown>): Promise<string>;
}

export interface ProviderRequest {
  runtime?: AgentRuntime;
  model: string;
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ProviderResponse {
  text: string;
  toolCalls: ToolCall[];
  usage?: { input: number; output: number };
}

export interface Provider {
  id: string;
  name: string;
  /** Called with the provider's own settings (e.g. API key) */
  chat(req: ProviderRequest, config: Record<string, unknown>): Promise<ProviderResponse>;
}

export interface SettingSpec {
  label: string;
  /** one or two sentences shown under the field: what it does, an example */
  help?: string;
  /** the module can't work without it */
  required?: boolean;
  type: "string" | "number" | "boolean" | "json";
  secret?: boolean;
  default?: unknown;
  /** Environment variable that fills it when the setting is empty */
  env?: string;
  /** A list of Home Assistant entities: the admin shows a picker (search by name) limited to these domains, and
   *  suggestions from `suggest` (a GET route returning [{entity_id, name, state, reason}]) */
  entities?: { domains?: string[]; suggest?: string };
}

/** A module's own HTTP endpoint, mounted under /v1/m/<module id>/… (or a custom absolute path) */
export interface Route {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** e.g. "/notifications" or "/notifications/:kind"; relative to /v1/m/<module>, absolute if it starts with "//" */
  path: string;
  /** who may call it: admin keys, channel keys (and admins), or anyone (e.g. a signed webhook) */
  auth: "admin" | "channel" | "public";
  handle(req: Request, ctx: RouteContext): Promise<Response> | Response;
}

export interface RouteContext {
  params: Record<string, string>;
  config: Record<string, unknown>;
  /** the calling key; null for public routes */
  key: { role: "admin" | "channel"; channel: string | null; user_id: string | null } | null;
  app: import("./app.ts").App;
}

export interface ContextInput { user: User | null; channel: string; lang: string; context: Record<string, unknown> }

export type ModuleCategory = "models" | "home" | "channels" | "tools" | "speech" | "demo" | "other";

export interface Module {
  id: string;
  name: string;
  /** one sentence: what it does */
  description: string;
  /** where it's listed in the admin */
  category?: ModuleCategory;
  /** a short explanation of how it works and how to set it up (Markdown) */
  help?: string;
  /** a page in docs/ that explains it in full, e.g. "home-assistant.md" */
  docs?: string;
  /** Settings this module reads, under `modules.<id>` */
  settings?: Record<string, SettingSpec>;
  tools?(config: Record<string, unknown>): Tool[];
  providers?: Provider[];
  /** Extra lines for the system prompt (e.g. "Who is home: …") */
  context?(input: ContextInput, config: Record<string, unknown>): Promise<string | null> | string | null;
  /** HTTP endpoints of the module */
  routes?: Route[];
  /** A web app with its own server logic (HTTP + WebSocket): mounted at "/" on its own hostnames and under `prefix`
   *  on the main host. Behind a reverse proxy (TD_PROXY_SECRET set) requests must carry the proxy secret; the proxy also
   *  sets Remote-User / Remote-Groups. `base` is the mount path ("" or the prefix); upgrade WebSockets with data { app: module }. */
  webApp?: {
    hosts?(config: Record<string, unknown>): string[];
    prefix?: string;
    fetch(req: Request, server: import("bun").Server, base: string): Response | undefined | Promise<Response | undefined>;
    websocket?: { open?(ws: import("bun").ServerWebSocket<any>): void; close?(ws: import("bun").ServerWebSocket<any>): void; message?(ws: import("bun").ServerWebSocket<any>, msg: string | Buffer): void };
  };
  /** Called once when the app starts (keep a reference to the app, start timers, …) */
  init?(app: import("./app.ts").App): void | Promise<void>;
}

export type UserRole = "admin" | "adult" | "child" | "guest";
/** What a person's requests may use. `tools`: allowed tool names, "prefix_*" or "module:<id>" ("*" = everything, the default);
 *  `deny`: taken away again; `handoff`: may the fast agent pass their requests to the deep agent (default true) */
export interface UserScope { tools?: string[]; deny?: string[]; handoff?: boolean }
/** `about`: what every agent should know about this person (their notes folder, preferences), added to the instructions */
export interface User { id: string; name: string; lang?: string; role?: UserRole; scope?: UserScope; about?: string }

export interface AgentConfig {
  id: string;
  name: string;
  provider: string;
  model: string;
  persona?: string;
  /** Extra instructions after the persona */
  instructions?: string;
  /** Tool names, or ["*"] for all enabled tools */
  tools: string[];
  /** Agent this one may hand the request to (adds a `handoff` tool) */
  handoffTo?: string;
  /** sync: answer in the same call · async: /v1/turn returns pending, the answer is delivered later */
  mode: "sync" | "async";
  memory: "none" | "session";
  maxSteps: number;
  timeoutMs: number;
  temperature?: number;
  maxTokens?: number;
}

export interface RuleMatch {
  channels?: string[];
  users?: string[];
  /** any of these words or phrases (case and accents ignored) */
  keywords?: string[];
  regex?: string;
  /** local hours [from, to), e.g. [22, 7] wraps midnight */
  hours?: [number, number];
}

export interface Rule { id: string; name: string; enabled: boolean; match: RuleMatch; agent: string }

export interface Persona {
  id: string;
  name: string;
  text: string;
  /** Style blocks by channel style name (e.g. voice, chat, written) */
  styles: Record<string, string>;
}

export interface ChannelConfig {
  /** Which persona style block applies */
  style: string;
  /** Where async answers are POSTed (optional; otherwise poll GET /v1/turns/:id) */
  webhook?: string;
  /** Defaults for POST /v1/announce from this channel: audio clips, house facts, time limit, style */
  announce?: import("./announce.ts").ChannelAnnounce;
}
