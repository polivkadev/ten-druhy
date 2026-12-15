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

// ---------- speech to text (for the house map's microphone) ----------

const STT_PROMPT = `Transcribe the speech in the attached audio exactly as spoken, in the language it is spoken in (usually Czech or English). Never translate. Output only the transcript, with normal punctuation.
Write only words clearly spoken by a person. If there is no clear speech (silence, noise, music, tapping, speech too faint or garbled), output exactly [none] and nothing else. Never guess or invent a command.`;

const fold = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function similar(a: string, b: string) {
  const x = fold(a), y = fold(b);
  if (!x || !y) return x === y;
  const grams = (s: string) => { const g = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) g.set(s.slice(i, i + 2), (g.get(s.slice(i, i + 2)) ?? 0) + 1); return g; };
  const gx = grams(x), gy = grams(y); let common = 0;
  for (const [k, v] of gx) common += Math.min(v, gy.get(k) ?? 0);
  return (2 * common) / (Math.max(1, x.length - 1) + Math.max(1, y.length - 1)) >= 0.8;
}

/** Transcribes twice in parallel; returns "" unless both runs agree (made-up text differs between runs, real speech doesn't) */
export async function transcribe(audio: ArrayBuffer, mime: string, config: Record<string, unknown>): Promise<{ text: string; runs: string[] }> {
  const key = need(config, "apiKey", "Gemini");
  const base = String(config.baseUrl || "https://generativelanguage.googleapis.com/v1beta");
  const model = String(config.sttModel || "gemini-3.5-flash");
  const data = Buffer.from(audio).toString("base64");
  const once = async () => {
    const d = await post(`${base}/models/${model}:generateContent`, { "x-goog-api-key": key }, {
      contents: [{ parts: [{ text: STT_PROMPT }, { inline_data: { mime_type: mime, data } }] }],
      generationConfig: { temperature: 0, thinkingConfig: { thinkingLevel: "low" } },
    }, AbortSignal.timeout(15_000));
    const t = (d.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("");
    return t.replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace("[none]", "").trim();
  };
  const runs = await Promise.all([once(), once()]);
  return { text: similar(runs[0], runs[1]) ? runs[0] : "", runs };
}

export const geminiModule: Module = {
  id: "gemini", name: "Gemini", description: "Google's Gemini models through the Gemini API. Also speech-to-text for the house map's microphone (POST /v1/stt).", category: "models", help: "Google's Gemini models. Get an API key in Google AI Studio. Also gives the house map's microphone speech-to-text (each recording transcribed twice, used only when both agree).",
  routes: [
    { method: "GET", path: "//v1/stt", auth: "channel", handle: () => Response.json({ available: true }) },
    {
      method: "POST", path: "//v1/stt", auth: "channel",
      async handle(req, ctx) {
        const mime = (req.headers.get("content-type") ?? "audio/wav").split(";")[0];
        if (!/^audio\//.test(mime)) return Response.json({ error: "send audio (e.g. audio/wav)" }, { status: 400 });
        const buf = await req.arrayBuffer();
        if (buf.byteLength > 4 * 1024 * 1024) return Response.json({ error: "audio too long" }, { status: 413 });
        try { return Response.json(await transcribe(buf, mime, ctx.config)); }
        catch (e) { return Response.json({ error: (e as Error).message }, { status: 502 }); }
      },
    },
  ],
  settings: {
    apiKey: { label: "API key", type: "string", secret: true, env: "GEMINI_API_KEY", required: true, help: "From Google AI Studio (aistudio.google.com → Get API key)." },
    thinkingLevel: { label: "Thinking level (minimal, low, medium, high; empty = model default)", type: "string", default: "" },
    sttModel: { label: "Model for speech-to-text", type: "string", default: "gemini-3.5-flash" },
    baseUrl: { label: "API base URL", type: "string", default: "" },
  },
  providers: [gemini],
};

export const anthropicModule: Module = {
  id: "anthropic", name: "Anthropic", description: "Claude models through the Anthropic API.", category: "models", help: 'Claude models through the Anthropic API (pay per use). For Claude on a subscription, use the Claude Code module instead.',
  settings: {
    apiKey: { label: "API key", type: "string", secret: true, env: "ANTHROPIC_API_KEY", required: true, help: "From console.anthropic.com → API keys." },
    baseUrl: { label: "API base URL", type: "string", default: "" },
  },
  providers: [anthropic],
};

export const openaiModule: Module = {
  id: "openai", name: "OpenAI-compatible", description: "Any API that speaks OpenAI's chat completions: OpenAI, Ollama, LM Studio, vLLM, OpenRouter…", category: "models", help: "Any API that speaks OpenAI's chat completions: OpenAI itself, or local models through Ollama, LM Studio or vLLM (set the base URL, no key needed).",
  settings: {
    apiKey: { label: "API key (empty for local servers)", type: "string", secret: true, env: "OPENAI_API_KEY" },
    baseUrl: { label: "API base URL", type: "string", default: "https://api.openai.com/v1", env: "OPENAI_BASE_URL" },
  },
  providers: [openai],
};
