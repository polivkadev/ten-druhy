// Model providers over plain HTTP: Gemini, Anthropic and any OpenAI-compatible API
// (OpenAI, Ollama, LM Studio, vLLM, OpenRouter…). Each is its own module, so only the
// ones you enable (and give a key) are used.
import type { ChatMessage, Module, Provider, ProviderRequest, ProviderResponse, ToolCall } from "../types.ts";

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  const text = await r.text();
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}: ${text.replace(/\s+/g, " ").slice(0, 300)}`);
  return JSON.parse(text);
}

const need = (config: Record<string, unknown>, key: string, what: string) => {
  const v = config[key];
  if (!v) throw new Error(`${what} has no ${key} set`);
  return String(v);
};

let n = 0;
const callId = () => `call_${Date.now().toString(36)}_${++n}`;

// ---------- Gemini ----------

export const gemini: Provider = {
  id: "gemini",
  name: "Google Gemini",
  async chat(req: ProviderRequest, config): Promise<ProviderResponse> {
    const key = need(config, "apiKey", "Gemini");
    const contents: any[] = [];
    for (const m of req.messages) {
      if (m.role === "user") contents.push({ role: "user", parts: [{ text: m.content }] });
      else if (m.role === "assistant") {
        const parts: any[] = [];
        if (m.content) parts.push({ text: m.content });
        for (const c of m.toolCalls ?? []) parts.push({ functionCall: { name: c.name, args: c.args }, ...(c.meta?.thoughtSignature ? { thoughtSignature: c.meta.thoughtSignature } : {}) });
        contents.push({ role: "model", parts });
      } else {
        const part = { functionResponse: { name: m.name, response: { content: m.content } } };
        const prev = contents[contents.length - 1];
        if (prev?.role === "user" && prev.parts.every((p: any) => p.functionResponse)) prev.parts.push(part);
        else contents.push({ role: "user", parts: [part] });
      }
    }
    const generationConfig: Record<string, unknown> = {};
    if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
    if (req.maxTokens) generationConfig.maxOutputTokens = req.maxTokens;
    if (config.thinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: config.thinkingLevel };
    const body: any = { systemInstruction: { parts: [{ text: req.system }] }, contents, generationConfig };
    if (req.tools.length) body.tools = [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }];
    const base = String(config.baseUrl || "https://generativelanguage.googleapis.com/v1beta");
    const d = await post(`${base}/models/${req.model}:generateContent`, { "x-goog-api-key": key }, body, req.signal);
    const parts: any[] = d.candidates?.[0]?.content?.parts ?? [];
    const toolCalls: ToolCall[] = parts.filter((p) => p.functionCall).map((p) => ({
      id: callId(), name: p.functionCall.name, args: p.functionCall.args ?? {}, ...(p.thoughtSignature ? { meta: { thoughtSignature: p.thoughtSignature } } : {}),
    }));
    const text = parts.filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
    return { text, toolCalls, usage: d.usageMetadata ? { input: d.usageMetadata.promptTokenCount ?? 0, output: d.usageMetadata.candidatesTokenCount ?? 0 } : undefined };
  },
};

// ---------- Anthropic ----------

export const anthropic: Provider = {
  id: "anthropic",
  name: "Anthropic Claude",
  async chat(req: ProviderRequest, config): Promise<ProviderResponse> {
    const key = need(config, "apiKey", "Anthropic");
    const messages: any[] = [];
    for (const m of req.messages) {
      if (m.role === "user") messages.push({ role: "user", content: m.content });
      else if (m.role === "assistant") {
        const content: any[] = [];
        if (m.content) content.push({ type: "text", text: m.content });
        for (const c of m.toolCalls ?? []) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
        messages.push({ role: "assistant", content });
      } else {
        const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
        const prev = messages[messages.length - 1];
        if (prev?.role === "user" && Array.isArray(prev.content) && prev.content.every((b: any) => b.type === "tool_result")) prev.content.push(block);
        else messages.push({ role: "user", content: [block] });
      }
    }
    const body: any = { model: req.model, system: req.system, messages, max_tokens: req.maxTokens ?? 1024 };
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.tools.length) body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    const base = String(config.baseUrl || "https://api.anthropic.com");
    const d = await post(`${base}/v1/messages`, { "x-api-key": key, "anthropic-version": "2023-06-01" }, body, req.signal);
    const blocks: any[] = d.content ?? [];
    return {
      text: blocks.filter((b) => b.type === "text").map((b) => b.text).join(""),
      toolCalls: blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input ?? {} })),
      usage: d.usage ? { input: d.usage.input_tokens, output: d.usage.output_tokens } : undefined,
    };
  },
};

// ---------- OpenAI-compatible ----------

export const openai: Provider = {
  id: "openai",
  name: "OpenAI-compatible",
  async chat(req: ProviderRequest, config): Promise<ProviderResponse> {
    const base = String(config.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
    const headers: Record<string, string> = config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {};
    const messages: any[] = [{ role: "system", content: req.system }];
    for (const m of req.messages as ChatMessage[]) {
      if (m.role === "user") messages.push({ role: "user", content: m.content });
      else if (m.role === "assistant") messages.push({
        role: "assistant", content: m.content || null,
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
      });
      else messages.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    }
    const body: any = { model: req.model, messages };
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.maxTokens) body.max_tokens = req.maxTokens;
    if (req.tools.length) body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const d = await post(`${base}/chat/completions`, headers, body, req.signal);
    const msg = d.choices?.[0]?.message ?? {};
    return {
      text: msg.content ?? "",
      toolCalls: (msg.tool_calls ?? []).map((c: any) => {
        let args = {}; try { args = JSON.parse(c.function.arguments || "{}"); } catch { /* keep empty */ }
        return { id: c.id ?? callId(), name: c.function.name, args };
      }),
      usage: d.usage ? { input: d.usage.prompt_tokens, output: d.usage.completion_tokens } : undefined,
    };
  },
};

export const geminiModule: Module = {
  id: "gemini", name: "Gemini", description: "Google's Gemini models through the Gemini API.",
  settings: {
    apiKey: { label: "API key", type: "string", secret: true, env: "GEMINI_API_KEY" },
    thinkingLevel: { label: "Thinking level (minimal, low, medium, high; empty = model default)", type: "string", default: "" },
    baseUrl: { label: "API base URL", type: "string", default: "" },
  },
  providers: [gemini],
};

export const anthropicModule: Module = {
  id: "anthropic", name: "Anthropic", description: "Claude models through the Anthropic API.",
  settings: {
    apiKey: { label: "API key", type: "string", secret: true, env: "ANTHROPIC_API_KEY" },
    baseUrl: { label: "API base URL", type: "string", default: "" },
  },
  providers: [anthropic],
};

export const openaiModule: Module = {
  id: "openai", name: "OpenAI-compatible", description: "Any API that speaks OpenAI's chat completions: OpenAI, Ollama, LM Studio, vLLM, OpenRouter…",
  settings: {
    apiKey: { label: "API key (empty for local servers)", type: "string", secret: true, env: "OPENAI_API_KEY" },
    baseUrl: { label: "API base URL", type: "string", default: "https://api.openai.com/v1", env: "OPENAI_BASE_URL" },
  },
  providers: [openai],
};
