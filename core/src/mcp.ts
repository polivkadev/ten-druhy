// Ten druhý as an MCP server (streamable HTTP, JSON responses) at /v1/mcp, for setting it up from an AI
// coding agent such as Claude Code:
//   claude mcp add --transport http ten-druhy https://your.server/v1/mcp --header "Authorization: Bearer td_…"
// Every tool is a thin wrapper over the admin API, called with the client's own credentials, so validation,
// secrets handling and permissions stay in one place. Needs an admin key.

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any; text: string }>;
interface McpTool { name: string; description: string; inputSchema: Record<string, unknown>; run(args: any, call: Call): Promise<unknown> }

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });
const ok = async (r: ReturnType<Call>) => { const x = await r; if (x.status >= 400) throw new Error(x.data?.error ?? `HTTP ${x.status}`); return x.data; };

const INSTRUCTIONS = `Ten druhý is a home assistant brain: every channel (voice through Home Assistant, WhatsApp, the house map, phone calls, webhooks) sends requests to one server; routing rules pick an agent (a model with instructions, tools and a time limit); agents use tools; answers go back through the channel.

How to set it up well:
1. Start with ten_druhy_status, then docs_read("getting-started.md"). Read docs_read("modules.md") before configuring modules.
2. Models first: turn on a model module (gemini, anthropic, openai, claude-code) with module_enable + module_configure, then point the agents at it with settings_set("agents", …). A fast agent answers in about a second; a deep one (e.g. claude-code, mode "async") answers later.
3. Connect the house: the home-assistant module (url + long-lived token), then turn off demo-house and demo-ai.
4. Decide who answers what with settings_set("rules", …) and verify every rule with router_test. Then try real sentences with ask and read turn_trace when something is off.
5. Channel modules (whatsapp, endpoints) and web apps start their connections at server start: tell the person a restart is needed after enabling them.
Secrets come back as "<secret>"; sending "<secret>" back keeps the stored value. Never print keys or tokens to the person unless they ask. Ask before anything that acts on the real house (ask with commands like "open the garage", house_plan_set, deleting things).`;

const TOOLS: McpTool[] = [
  { name: "ten_druhy_status", description: "Overview of the setup: modules (on, off, needs setup, failed plugins), agents, routing rules, channels, and today's requests and failures. Start here.",
    inputSchema: obj(), async run(_a, call) {
      const [mods, s, turns, ch] = await Promise.all([ok(call("GET", "/v1/modules")), ok(call("GET", "/v1/settings")), ok(call("GET", "/v1/turns?limit=200")), ok(call("GET", "/v1/channels")).catch(() => [])]);
      const day = new Date(); day.setHours(0, 0, 0, 0);
      const today = (turns as any[]).filter((t) => new Date(t.created) >= day);
      return {
        modules: (mods as any[]).map((m) => ({ id: m.id, name: m.name, source: m.source, enabled: m.enabled, needsSetup: m.enabled && m.missing?.length ? m.missing : undefined, error: m.error })),
        agents: (s.agents ?? []).map((a: any) => ({ id: a.id, name: a.name, provider: a.provider, model: a.model, mode: a.mode, tools: a.tools })),
        rules: (s.rules ?? []).map((r: any) => ({ id: r.id, name: r.name, enabled: r.enabled, agent: r.agent, match: r.match })),
        defaultAgent: s["router.defaultAgent"],
        channels: (ch as any[]).map((c) => ({ name: c.name, style: c.style, requests: c.requests })),
        today: { requests: today.length, failed: today.filter((t) => t.status === "error").map((t) => ({ id: t.id, text: t.text.slice(0, 120) })) },
      };
    } },
  { name: "docs_list", description: "The documentation pages (getting started, modules and plugins, channels, Home Assistant, the deep agent, API…).",
    inputSchema: obj({ lang: str("en or cs") }), run: (a, call) => ok(call("GET", `/v1/docs${a.lang === "cs" ? "?lang=cs" : ""}`)) },
  { name: "docs_read", description: "Read one documentation page as Markdown, e.g. getting-started.md, modules.md, channels.md, home-assistant.md.",
    inputSchema: obj({ name: str("file name, e.g. modules.md"), lang: str("en or cs") }, ["name"]),
    async run(a, call) { const r = await call("GET", `/v1/docs/${encodeURIComponent(a.name)}${a.lang === "cs" ? "?lang=cs" : ""}`); if (r.status >= 400) throw new Error("no such doc"); return r.text; } },
  { name: "modules_list", description: "Every module with what it does, whether it's on, what's missing, its settings (type, help, required, secret, environment variable) and the tools it adds.",
    inputSchema: obj(), async run(_a, call) {
      return (await ok(call("GET", "/v1/modules")) as any[]).map((m) => ({ id: m.id, name: m.name, category: m.category, source: m.source, enabled: m.enabled, missing: m.missing, error: m.error,
        help: m.help ?? m.description, docs: m.docs, tools: m.tools?.map((t: any) => t.name), providers: m.providers?.map((p: any) => p.id),
        settings: Object.fromEntries(Object.entries(m.settings ?? {}).map(([k, sp]: [string, any]) => [k, { label: sp.label, type: sp.type, help: sp.help, required: sp.required, secret: sp.secret, env: sp.env, setByEnv: m.envSet?.[k] || undefined, default: sp.default }])) }));
    } },
  { name: "module_enable", description: "Turn a module on or off. Tools and model providers change at once; channel modules and web apps that open connections need a server restart.",
    inputSchema: obj({ id: str("module id"), enabled: { type: "boolean" } }, ["id", "enabled"]), async run(a, call) {
      const s = await ok(call("GET", "/v1/settings")); const on = new Set<string>(s["modules.enabled"] ?? []);
      a.enabled ? on.add(a.id) : on.delete(a.id);
      await ok(call("PUT", "/v1/settings/modules.enabled", { value: [...on] }));
      return { enabled: [...on] };
    } },
  { name: "module_configure", description: "Set some settings of a module, keeping the others. Secrets you don't change stay stored. See modules_list for each setting's meaning.",
    inputSchema: obj({ id: str("module id"), values: { type: "object", description: "setting → value" } }, ["id", "values"]), async run(a, call) {
      const s = await ok(call("GET", "/v1/settings"));
      const value = { ...(s[`modules.${a.id}`] ?? {}), ...(a.values ?? {}) };
      await ok(call("PUT", `/v1/settings/modules.${encodeURIComponent(a.id)}`, { value }));
      return { saved: Object.keys(a.values ?? {}) };
    } },
  { name: "settings_get", description: "Read settings (secrets hidden as \"<secret>\"). Without a key: all of them. Useful keys: agents, rules, router.defaultAgent, personas, personas.default, channels.<name>, announce.styles, modules.enabled, modules.<id>.",
    inputSchema: obj({ key: str("optional setting key") }), async run(a, call) { const s = await ok(call("GET", "/v1/settings")); return a.key ? (s[a.key] ?? null) : s; } },
  { name: "settings_set", description: "Replace one setting. agents: [{id, name, provider, model, persona?, handoffTo?, mode: sync|async, memory: session|none, tools: [\"*\"] or names, instructions?, maxSteps, timeoutMs, temperature?, maxTokens?}]. rules: [{id, name, enabled, agent, match: {channels?, users?, keywords?, regex?, hours?: [from, to]}}], checked from the top. personas: [{id, name, text, styles: {voice, chat, written}}]. channels.<name>: {style: voice|chat|written, announce?: {audio, facts, budgetMs, style}}. announce.styles: {name: {text, fallback: event|none}}. Read the current value first and change only what you need.",
    inputSchema: obj({ key: str("setting key"), value: { description: "the new value (JSON)" } }, ["key", "value"]),
    async run(a, call) { await ok(call("PUT", `/v1/settings/${encodeURIComponent(a.key)}`, { value: a.value })); return { saved: a.key }; } },
  { name: "router_test", description: "Which agent would answer this sentence on this channel, which rule fires and why. Tests the saved rules.",
    inputSchema: obj({ text: str("what someone would say"), channel: str("voice, whatsapp, map, chat, phone…"), user: str("optional user id"), hour: { type: "number", description: "optional hour 0–23" } }, ["text"]),
    run: (a, call) => ok(call("POST", "/v1/router/test", { text: a.text, channel: a.channel ?? "chat", user: a.user, hour: a.hour })) },
  { name: "ask", description: "Send a request to the assistant as a channel would and get the answer, the agent, the rule and the turn id (for turn_trace). This runs for real: tools may act on the house.",
    inputSchema: obj({ text: str("the request"), channel: str("default chat"), session: str("conversation id, default mcp"), user: str("optional user id"), wait: { type: "number", description: "ms to wait for a slow agent, default 60000" } }, ["text"]),
    run: (a, call) => ok(call("POST", "/v1/turn", { text: a.text, channel: a.channel ?? "chat", session: a.session ?? "mcp", user: a.user, wait: a.wait ?? 60000 })) },
  { name: "turns_recent", description: "Recent requests with their answers, agent, rule, time and status.",
    inputSchema: obj({ limit: { type: "number" }, channel: str("optional channel"), status: str("optional: done, pending, error") }), async run(a, call) {
      const rows = await ok(call("GET", `/v1/turns?limit=${Math.min(Number(a.limit) || 30, 300)}${a.channel ? `&channel=${encodeURIComponent(a.channel)}` : ""}`)) as any[];
      return rows.filter((t) => !a.status || t.status === a.status).map((t) => ({ id: t.id, created: t.created, channel: t.channel, user: t.user_id, text: t.text.slice(0, 300), answer: (t.answer ?? "").slice(0, 300), agent: t.agent, rule: t.rule, ms: t.ms, status: t.status }));
    } },
  { name: "turn_trace", description: "Everything that happened in one request: the rule check, each model call, each tool call with arguments and result, hand-overs, errors.",
    inputSchema: obj({ id: str("turn id") }, ["id"]), run: (a, call) => ok(call("GET", `/v1/turns/${encodeURIComponent(a.id)}`)) },
  { name: "tools_list", description: "Every tool the agents can use, with its module, kind (read, write, confirm) and description.",
    inputSchema: obj(), async run(_a, call) { return (await ok(call("GET", "/v1/tools")) as any[]).map((t) => ({ name: t.name, module: t.module, kind: t.kind, description: t.description })); } },
  { name: "custom_tool_test", description: "Run a custom tool definition (http, ha or command type, see docs) once with arguments, without saving it. Save tools with module_configure on custom-tools (values.tools).",
    inputSchema: obj({ tool: { type: "object" }, args: { type: "object" } }, ["tool"]), run: (a, call) => ok(call("POST", "/v1/m/custom-tools/test", { tool: a.tool, args: a.args ?? {} })) },
  { name: "channels_list", description: "Every channel requests come from, with its answer style, announcement settings, usage, and the rules and webhooks that use it.",
    inputSchema: obj(), run: (_a, call) => ok(call("GET", "/v1/channels")) },
  { name: "house_plan_get", description: "The house plan the map draws: floors, rooms (rect, Home Assistant areas, lights with positions, covers, switches), people, appliances, the robot vacuum.",
    inputSchema: obj(), run: (_a, call) => ok(call("GET", "/v1/m/house-map/house")) },
  { name: "house_plan_set", description: "Replace the house plan (needs W, H, FLOORS and INFO). Read it first and change only what you need.",
    inputSchema: obj({ plan: { type: "object" } }, ["plan"]), run: (a, call) => ok(call("PUT", "/v1/m/house-map/house", a.plan)) },
  { name: "notifications_status", description: "Notifications: the kinds, what's waiting now, and what was sent to Home Assistant recently. Kinds and their triggers are set with module_configure on notifications (values.kinds).",
    inputSchema: obj(), run: (_a, call) => ok(call("GET", "/v1/notifications")) },
  { name: "users_list", description: "The people the assistant knows.", inputSchema: obj(), run: (_a, call) => ok(call("GET", "/v1/users")) },
  { name: "user_set", description: "Add or update a person.", inputSchema: obj({ id: str("user id"), name: str("name"), lang: str("cs or en") }, ["id"]),
    run: (a, call) => ok(call("PUT", `/v1/users/${encodeURIComponent(a.id)}`, { name: a.name, lang: a.lang })) },
  { name: "channel_key_create", description: "Create an API key for one channel (e.g. Home Assistant voice uses channel \"voice\"). It can only send requests as that channel. The key is returned once: hand it to the person or the service, don't store it elsewhere.",
    inputSchema: obj({ name: str("what it's for"), channel: str("channel name"), user: str("optional user id it speaks for") }, ["name", "channel"]),
    run: (a, call) => ok(call("POST", "/v1/keys", { name: a.name, role: "channel", channel: a.channel, user: a.user })) },
  { name: "message_person", description: "Send a person a WhatsApp message (they must be in the WhatsApp allowed list; give their user id, e.g. pavel, or number). One-way: for questions use ask_person.",
    inputSchema: obj({ to: str("user id or phone number"), text: str("the message") }, ["to", "text"]),
    run: (a, call) => ok(call("POST", "/v1/m/whatsapp/send", { to: a.to, text: a.text })) },
  { name: "ask_person", description: "Ask a person something on WhatsApp and wait for their answer (they reply to the message, or just write back). Use it when you're blocked on their decision and they're away. Returns the answer, or answered=false with an id for get_answer if it takes longer than wait_seconds.",
    inputSchema: obj({ to: str("user id or phone number"), question: str("short and self-contained: they see only this"), from: str("who is asking, default Claude Code"), wait_seconds: { type: "number", description: "how long to wait now, default 45, at most 90; then keep calling get_answer" } }, ["to", "question"]),
    async run(a, call) {
      const q = await ok(call("POST", "/v1/m/whatsapp/ask", { to: a.to, text: a.question, from: a.from }));
      return ok(call("GET", `/v1/m/whatsapp/answer/${q.id}?wait=${Math.min(Number(a.wait_seconds ?? 45), 90)}`));
    } },
  { name: "get_answer", description: "The answer to a question asked with ask_person; waits up to wait_seconds for it.",
    inputSchema: obj({ id: str("question id"), wait_seconds: { type: "number", description: "default 45, at most 90" } }, ["id"]),
    run: (a, call) => ok(call("GET", `/v1/m/whatsapp/answer/${encodeURIComponent(a.id)}?wait=${Math.min(Number(a.wait_seconds ?? 45), 90)}`)) },
  { name: "profile_export", description: "The whole setup as one JSON (without secrets), for a backup or to compare.",
    inputSchema: obj(), run: (_a, call) => ok(call("GET", "/v1/profile")) },
];

const rpc = (id: unknown, result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
const rpcError = (id: unknown, code: number, message: string) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });

export async function handleMcp(req: Request, self: (r: Request) => Promise<Response>, version: string): Promise<Response> {
  if (req.method === "GET") return new Response(null, { status: 405 }); // no server-initiated stream
  if (req.method === "DELETE") return new Response(null, { status: 200 });
  let msg: any;
  try { msg = await req.json(); } catch { return rpcError(null, -32700, "parse error"); }
  if (Array.isArray(msg)) return rpcError(null, -32600, "batches not supported");
  if (msg.id === undefined) return new Response(null, { status: 202 });
  // calls go through the normal API with the client's own credentials
  const pass = ["authorization", "x-td-proxy", "remote-user", "remote-groups", "remote-name"];
  const call: Call = async (method, path, body) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    for (const h of pass) { const v = req.headers.get(h); if (v) headers[h] = v; }
    const r = await self(new Request(new URL(path, req.url), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    const text = await r.text();
    let data: any = null; try { data = JSON.parse(text); } catch { /* markdown, audio… */ }
    return { status: r.status, data, text };
  };
  switch (msg.method) {
    case "initialize":
      return rpc(msg.id, { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ten-druhy", version }, instructions: INSTRUCTIONS });
    case "ping": return rpc(msg.id, {});
    case "tools/list": return rpc(msg.id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, `unknown tool ${msg.params?.name}`);
      try {
        const out = await tool.run(msg.params?.arguments ?? {}, call);
        return rpc(msg.id, { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out, null, 2) }] });
      } catch (e) { return rpc(msg.id, { content: [{ type: "text", text: `error: ${(e as Error).message}` }], isError: true }); }
    }
    default: return rpcError(msg.id, -32601, `method ${msg.method} not found`);
  }
}
