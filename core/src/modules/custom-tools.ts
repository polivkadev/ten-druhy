// Custom tools: build tools in the admin UI without writing code, and plug in any MCP server.
//   http    — call an API (templates with {{args.x}} and {{secret.NAME}})
//   ha      — run a Home Assistant service or script (configured by you, not chosen by the model)
//   command — run a program on the server, one argv element per argument (no shell, no injection)
// MCP servers (HTTP or a local command) add all their tools, prefixed with the server id.
import type { App } from "../app.ts";
import type { JSONSchema, Module, Tool, ToolKind } from "../types.ts";
import { render, pick } from "./endpoints.ts";
import { haClient } from "./home-assistant.ts";

let app: App | null = null;

export interface CustomTool {
  name: string;
  description: string;
  kind: ToolKind;
  parameters?: JSONSchema;
  /** for confirm tools: what the user is asked, e.g. "print {{args.file}}" */
  summary?: string;
  type: "http" | "ha" | "command";
  http?: { url: string; method?: string; headers?: Record<string, string>; body?: string; bodyType?: "json" | "form"; result?: string };
  ha?: { service: string; data?: Record<string, unknown> };
  command?: { argv: string[]; cwd?: string; timeoutMs?: number; env?: Record<string, string>; envFile?: string };
}

export interface McpServer { id: string; url?: string; headers?: Record<string, string>; command?: string[]; env?: Record<string, string>; envFile?: string; kinds?: Record<string, ToolKind>; defaultKind?: ToolKind; only?: string[] }

const cfg = () => app!.registry.config(app!.registry.get("custom-tools")!);

/** KEY=VALUE lines (comments and blanks skipped), e.g. a service's env file */
async function envFrom(file?: string, extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (file) {
    const path = file.replace(/^~(?=\/)/, process.env.HOME ?? "~");
    for (const line of (await Bun.file(path).text()).split("\n")) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return { ...out, ...extra };
}
const secrets = () => (cfg().secrets as Record<string, string> | undefined) ?? {};

/** Fills templates inside any JSON value */
function fill(v: unknown, vars: Record<string, unknown>, type: "json" | "text" = "text"): unknown {
  if (typeof v === "string") return render(v, vars, type === "json" ? "text" : "text");
  if (Array.isArray(v)) return v.map((x) => fill(x, vars));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)]));
  return v;
}

async function runCustom(t: CustomTool, args: Record<string, unknown>, ctx: { user: { id: string } | null; channel: string }) {
  const vars = { args, secret: secrets(), user: ctx.user?.id ?? null, channel: ctx.channel };
  if (t.type === "http" && t.http) {
    const h = t.http;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(h.headers ?? {})) headers[k] = render(v, vars);
    let body: string | undefined;
    if (h.body) {
      if (h.bodyType === "form") { body = new URLSearchParams(JSON.parse(render(h.body, vars, "text")) as Record<string, string>).toString(); headers["content-type"] = "application/x-www-form-urlencoded"; }
      else { body = render(h.body, vars, "json"); headers["content-type"] ??= "application/json"; }
    }
    const r = await fetch(render(h.url, vars, "text"), { method: h.method ?? (body ? "POST" : "GET"), headers, body, signal: AbortSignal.timeout(20_000) });
    const text = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 300)}`);
    if (h.result) { try { return pick(JSON.parse(text), h.result); } catch { return text; } }
    return text.slice(0, 8000);
  }
  if (t.type === "ha" && t.ha) {
    const haMod = app!.registry.get("home-assistant");
    if (!haMod || !app!.settings.enabledModules().includes("home-assistant")) throw new Error("Home Assistant isn't enabled");
    const [domain, service] = t.ha.service.split(".");
    const data = fill(t.ha.data ?? {}, vars) as Record<string, unknown>;
    const client = haClient(app!.registry.config(haMod));
    return domain === "script" ? client.callWithResponse(domain, service, data) : (await client.call(domain, service, data), { ok: true });
  }
  if (t.type === "command" && t.command) {
    const argv = t.command.argv.map((a) => render(a, vars, "text"));
    const env = { ...process.env, ...(await envFrom(t.command.envFile, t.command.env)) };
    const proc = Bun.spawn(argv, { cwd: t.command.cwd || undefined, env, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const timer = setTimeout(() => proc.kill(), t.command.timeoutMs ?? 60_000);
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    clearTimeout(timer);
    if (code !== 0) throw new Error(`exit ${code}: ${(err || out).slice(0, 400)}`);
    return out.slice(0, 8000) || "ok";
  }
  throw new Error(`tool ${t.name} is missing its ${t.type} settings`);
}

// ---------- MCP client (HTTP streamable / stdio) ----------

interface McpConn { tools: { name: string; description?: string; inputSchema?: JSONSchema }[]; call(name: string, args: unknown): Promise<string> }
const conns = new Map<string, Promise<McpConn>>();

function parseRpc(text: string, contentType: string): any {
  if (contentType.includes("text/event-stream")) {
    const datas = text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    for (const d of datas.reverse()) { try { const j = JSON.parse(d); if (j.result || j.error) return j; } catch { /* next */ } }
    throw new Error("no JSON-RPC result in the event stream");
  }
  return JSON.parse(text);
}

async function connectHttp(s: McpServer): Promise<McpConn> {
  let session: string | null = null, id = 0;
  const vars = { secret: secrets() };
  const headers = () => ({ "content-type": "application/json", accept: "application/json, text/event-stream", ...Object.fromEntries(Object.entries(s.headers ?? {}).map(([k, v]) => [k, render(v, vars)])), ...(session ? { "mcp-session-id": session } : {}) });
  const rpc = async (method: string, params: unknown = {}, notify = false) => {
    const r = await fetch(s.url!, { method: "POST", headers: headers(), body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++id, method, params }), signal: AbortSignal.timeout(60_000) });
    session = r.headers.get("mcp-session-id") ?? session;
    if (notify) return null;
    const j = parseRpc(await r.text(), r.headers.get("content-type") ?? "");
    if (j.error) throw new Error(`${s.id}: ${j.error.message}`);
    return j.result;
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ten-druhy", version: "0.1.0" } });
  await rpc("notifications/initialized", {}, true);
  const tools = (await rpc("tools/list")).tools ?? [];
  return { tools, call: async (name, args) => resultText(await rpc("tools/call", { name, arguments: args })) };
}

async function connectStdio(s: McpServer): Promise<McpConn> {
  const proc = Bun.spawn(s.command!, { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, ...(await envFrom(s.envFile, s.env)) } });
  const pending = new Map<number, (v: any) => void>();
  let id = 0, buf = "";
  (async () => {
    const reader = proc.stdout.getReader(); const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value);
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line) continue;
        try { const m = JSON.parse(line); if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } } catch { /* log lines */ }
      }
    }
  })();
  const send = (o: unknown) => { proc.stdin.write(JSON.stringify(o) + "\n"); proc.stdin.flush(); };
  const rpc = (method: string, params: unknown = {}) => new Promise<any>((res, rej) => {
    const i = ++id; const t = setTimeout(() => { pending.delete(i); rej(new Error(`${s.id}: ${method} timed out`)); }, 60_000);
    pending.set(i, (m) => { clearTimeout(t); m.error ? rej(new Error(`${s.id}: ${m.error.message}`)) : res(m.result); });
    send({ jsonrpc: "2.0", id: i, method, params });
  });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ten-druhy", version: "0.1.0" } });
  send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
  const tools = (await rpc("tools/list")).tools ?? [];
  return { tools, call: async (name, args) => resultText(await rpc("tools/call", { name, arguments: args })) };
}

function resultText(r: any): string {
  const text = (r?.content ?? []).map((c: any) => c.type === "text" ? c.text : `[${c.type}]`).join("\n") || JSON.stringify(r?.structuredContent ?? r ?? "");
  if (r?.isError) throw new Error(text.slice(0, 500));
  return text;
}

function connect(s: McpServer): Promise<McpConn> {
  if (!conns.has(s.id)) {
    const p = (s.url ? connectHttp(s) : connectStdio(s)).catch((e) => { conns.delete(s.id); throw e; });
    conns.set(s.id, p);
  }
  return conns.get(s.id)!;
}

/** Connects to all MCP servers in the background so their tools show up; call again after changing the list */
export async function refreshMcp(): Promise<Record<string, string>> {
  conns.clear();
  const status: Record<string, string> = {};
  for (const s of ((cfg().mcpServers as McpServer[] | undefined) ?? [])) {
    try { const c = await connect(s); status[s.id] = `${c.tools.length} tools`; } catch (e) { status[s.id] = `error: ${(e as Error).message}`; }
  }
  mcpStatus = status;
  return status;
}
let mcpStatus: Record<string, string> = {};
const loaded = new Map<string, McpConn>();

const customTools: Module = {
  id: "custom-tools",
  name: "Custom tools",
  description: "Build your own tools without code (HTTP calls, Home Assistant services, commands on the server) and plug in MCP servers; all agents and channels can use them.",
  category: "tools",
  help: 'Build tools without code: call an API, run a Home Assistant service, or run a program on the server; or plug in any MCP server and use all its tools. Each tool says whether it only reads, changes something, or needs a “yes” first. Edit them on the Custom tools page.',
  settings: {
    tools: { label: "Tools (edit them in the admin UI → Custom tools)", type: "json", default: [] },
    mcpServers: { label: "MCP servers: [{id, url, headers} or {id, command: [\"…\"], env}, kinds: {tool: read|write|confirm}, defaultKind, only: [tool names]]", type: "json", default: [] },
    secrets: { label: "Secrets the templates use as {{secret.NAME}}", type: "json", secret: true, default: {} },
  },
  async init(a) {
    app = a;
    if (a.settings.enabledModules().includes("custom-tools")) {
      await refreshMcp().catch(() => {});
      for (const s of ((cfg().mcpServers as McpServer[] | undefined) ?? [])) { const c = await conns.get(s.id)?.catch(() => null); if (c) loaded.set(s.id, c); }
    }
  },
  tools: (config): Tool[] => {
    const own = ((config.tools as CustomTool[] | undefined) ?? []).map((t): Tool => ({
      name: t.name, description: t.description, kind: t.kind, parameters: t.parameters ?? { type: "object", properties: {} },
      summarize: t.summary ? (args) => render(t.summary!, { args }, "text") : undefined,
      run: (args, ctx) => runCustom(t, args, ctx),
    }));
    const mcp: Tool[] = [];
    for (const s of ((config.mcpServers as McpServer[] | undefined) ?? [])) {
      const c = loaded.get(s.id);
      if (!c) continue;
      for (const t of c.tools) {
        if (s.only?.length && !s.only.includes(t.name)) continue;
        mcp.push({
          name: `${s.id}_${t.name}`.replace(/[^\w-]/g, "_").slice(0, 64), description: t.description ?? t.name,
          kind: s.kinds?.[t.name] ?? s.defaultKind ?? "write",
          parameters: (t.inputSchema as JSONSchema) ?? { type: "object", properties: {} },
          run: async (args) => (await connect(s)).call(t.name, args),
        });
      }
    }
    return [...own, ...mcp];
  },
  routes: [
    { method: "POST", path: "/test", auth: "admin", async handle(req) {
      const b = await req.json().catch(() => ({})) as { tool?: CustomTool; args?: Record<string, unknown> };
      if (!b.tool) return Response.json({ error: "send {tool, args}" }, { status: 400 });
      try { return Response.json({ result: await runCustom(b.tool, b.args ?? {}, { user: null, channel: "admin" }) }); }
      catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
    } },
    { method: "POST", path: "/mcp/refresh", auth: "admin", async handle() {
      const status = await refreshMcp();
      loaded.clear();
      for (const s of ((cfg().mcpServers as McpServer[] | undefined) ?? [])) { const c = await conns.get(s.id)?.catch(() => null); if (c) loaded.set(s.id, c); }
      return Response.json(status);
    } },
    { method: "GET", path: "/mcp/status", auth: "admin", handle: () => Response.json(mcpStatus) },
  ],
};

export default customTools;
