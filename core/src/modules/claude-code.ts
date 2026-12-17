// The deep agent: Claude Code (the `claude` CLI, e.g. on a Claude subscription) as a provider.
// Claude Code runs its own tool loop. It gets Ten druhý's tools through a small MCP server that
// this process starts on 127.0.0.1 (one secret URL per run), so allow lists, confirmations and
// traces work as with any other agent. Its own built-in tools are off unless you allow them
// (e.g. Read, Grep, Glob, Edit in a notes folder). Conversations continue with --resume.
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "../app.ts";
import type { AgentRuntime, Module, Provider, ProviderRequest, ProviderResponse } from "../types.ts";

let app: App | null = null;

// ---------- the in-process MCP server (streamable HTTP, JSON responses) ----------

const runs = new Map<string, AgentRuntime>();
let mcp: ReturnType<typeof Bun.serve> | null = null;

function rpc(id: unknown, result: unknown) { return Response.json({ jsonrpc: "2.0", id, result }); }
function rpcError(id: unknown, code: number, message: string) { return Response.json({ jsonrpc: "2.0", id, error: { code, message } }); }

function mcpServer() {
  if (mcp) return mcp;
  mcp = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const token = new URL(req.url).pathname.split("/")[2] ?? "";
      const run = runs.get(token);
      if (!run) return new Response("unknown run", { status: 404 });
      if (req.method === "GET") return new Response(null, { status: 405 }); // no server-initiated stream
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      let msg: any;
      try { msg = await req.json(); } catch { return rpcError(null, -32700, "parse error"); }
      if (Array.isArray(msg)) return rpcError(null, -32600, "batches not supported");
      if (msg.id === undefined) return new Response(null, { status: 202 }); // a notification
      switch (msg.method) {
        case "initialize":
          return rpc(msg.id, {
            protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "ten-druhy", version: "0.1.0" },
            instructions: "Ten druhý's tools for this home. Tools marked 'needs confirmation' only run after the user says yes.",
          });
        case "ping": return rpc(msg.id, {});
        case "tools/list":
          return rpc(msg.id, { tools: run.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) });
        case "tools/call": {
          const text = await run.call(String(msg.params?.name), (msg.params?.arguments ?? {}) as Record<string, unknown>);
          return rpc(msg.id, { content: [{ type: "text", text }], isError: text.startsWith("error:") });
        }
        default: return rpcError(msg.id, -32601, `method ${msg.method} not found`);
      }
    },
  });
  return mcp;
}

// ---------- the provider ----------

const sessionKey = (agent: string, session: string) => `${agent}|${session}`;

function claudeSessions(): Record<string, string> { return app?.settings.get("claude-code.sessions", {} as Record<string, string>) ?? {}; }
function saveClaudeSession(key: string, id: string | null) {
  if (!app) return;
  const all = claudeSessions();
  if (id) all[key] = id; else delete all[key];
  app.settings.set("claude-code.sessions", all);
}

const list = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];

export const claudeCode: Provider = {
  id: "claude-code",
  name: "Claude Code (CLI)",
  async chat(req: ProviderRequest, config): Promise<ProviderResponse> {
    const rt = req.runtime;
    if (!rt) throw new Error("claude-code needs the agent runtime");
    const lastUser = [...req.messages].reverse().find((m) => m.role === "user");
    const prompt = lastUser?.content ?? "";

    const token = crypto.randomUUID().replace(/-/g, "");
    runs.set(token, rt);
    const server = mcpServer();
    const dir = mkdtempSync(join(tmpdir(), "td-cc-"));
    const mcpFile = join(dir, "mcp.json");
    writeFileSync(mcpFile, JSON.stringify({ mcpServers: { td: { type: "http", url: `http://127.0.0.1:${server.port}/mcp/${token}` } } }));

    const memory = config.resume !== false;
    const key = sessionKey(rt.agent, rt.sessionId);
    const resume = memory ? claudeSessions()[key] : undefined;
    const allowed = ["mcp__td", ...list(config.allowedTools)];
    const args = [
      "-p", prompt, "--output-format", "json",
      "--mcp-config", mcpFile, "--strict-mcp-config",
      "--allowedTools", allowed.join(","),
      "--disallowedTools", (list(config.disallowedTools).length ? list(config.disallowedTools) : ["Bash", "WebFetch", "WebSearch", "Task"]).join(","),
      "--append-system-prompt", req.system,
      ...(req.model && req.model !== "default" ? ["--model", req.model] : []),
      ...(config.permissionMode ? ["--permission-mode", String(config.permissionMode)] : []),
      // folders outside the working directory it may read, e.g. where WhatsApp photos and files are saved
      ...list(config.addDirs).flatMap((d) => ["--add-dir", d]),
      ...(resume ? ["--resume", resume] : []),
    ];
    const bin = String(config.bin || "claude");
    try {
      const proc = Bun.spawn([bin, ...args], {
        cwd: String(config.cwd || process.cwd()), stdout: "pipe", stderr: "pipe", stdin: "ignore",
        env: { ...process.env, ...(config.env && typeof config.env === "object" ? config.env as Record<string, string> : {}) },
      });
      const onAbort = () => proc.kill();
      req.signal?.addEventListener("abort", onAbort);
      const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      req.signal?.removeEventListener("abort", onAbort);
      let d: any = null;
      try { d = JSON.parse(out.trim().split("\n").filter(Boolean).at(-1) ?? ""); } catch { /* below */ }
      if (!d) throw new Error(`claude exited ${code}: ${(err || out).replace(/\s+/g, " ").slice(0, 300)}`);
      if (d.is_error) {
        if (resume && /session|conversation/i.test(String(d.result ?? ""))) saveClaudeSession(key, null); // stale session: start fresh next time
        throw new Error(`claude: ${String(d.result ?? d.subtype).slice(0, 300)}`);
      }
      if (memory && d.session_id) saveClaudeSession(key, d.session_id);
      return {
        text: String(d.result ?? ""), toolCalls: [],
        usage: d.usage ? { input: (d.usage.input_tokens ?? 0) + (d.usage.cache_read_input_tokens ?? 0), output: d.usage.output_tokens ?? 0 } : undefined,
      };
    } finally {
      runs.delete(token);
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

const claudeCodeModule: Module = {
  id: "claude-code",
  name: "Claude Code",
  description: "Claude Code (the claude CLI, works with a Claude subscription) as an agent. It gets Ten druhý's tools over MCP; its own file tools only if you allow them.",
  category: "models",
  help: "Runs Claude Code (the `claude` command, works with a Claude subscription) as an agent. Use it for the slow, thorough agent. It gets Ten druhý's tools over MCP; its own file tools only if you allow them, e.g. Read and Edit in your notes folder.",
  docs: "deep-agent.md",
  settings: {
    bin: { label: "Path to the claude binary", type: "string", default: "claude", env: "TD_CLAUDE_BIN" },
    cwd: { label: "Working directory (e.g. your notes folder)", type: "string", default: "" },
    allowedTools: { label: "Claude Code's own tools it may use (e.g. Read, Grep, Glob, Edit)", type: "json", default: [] },
    disallowedTools: { label: "Tools it may never use", type: "json", default: ["Bash", "WebFetch", "WebSearch", "Task"] },
    permissionMode: { label: "Permission mode (e.g. acceptEdits)", type: "string", default: "" },
    addDirs: { label: "Other folders it may read", type: "json", default: [], help: "e.g. the WhatsApp module's folder for received photos and files, so it can look at what people send." },
    resume: { label: "Continue the conversation per session (--resume)", type: "boolean", default: true },
    env: { label: "Extra environment variables", type: "json", default: {} },
  },
  init(a) { app = a; },
  providers: [claudeCode],
};

export default claudeCodeModule;
