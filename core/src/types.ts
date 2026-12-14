// Shared types of the core. Modules (built-in or plugins) only depend on this file.

export type JSONSchema = { type: string; properties?: Record<string, JSONSchema & { description?: string }>; required?: string[]; items?: JSONSchema; enum?: unknown[]; description?: string };

/** read: no side effects · write: changes something · confirm: runs only after the user says yes */
export type ToolKind = "read" | "write" | "confirm";

export interface ToolContext {
  user: User | null;
  channel: string;
  sessionId: string;
  lang: string;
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

export interface ProviderRequest {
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
  type: "string" | "number" | "boolean" | "json";
  secret?: boolean;
  default?: unknown;
  /** Environment variable that fills it when the setting is empty */
  env?: string;
}

export interface ContextInput { user: User | null; channel: string; lang: string; context: Record<string, unknown> }

export interface Module {
  id: string;
  name: string;
  description: string;
  /** Settings this module reads, under `modules.<id>` */
  settings?: Record<string, SettingSpec>;
  tools?(config: Record<string, unknown>): Tool[];
  providers?: Provider[];
  /** Extra lines for the system prompt (e.g. "Who is home: …") */
  context?(input: ContextInput, config: Record<string, unknown>): Promise<string | null> | string | null;
}

export interface User { id: string; name: string; lang?: string }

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
}
