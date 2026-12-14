#!/usr/bin/env bun
// Pretends to be `claude -p … --output-format json`: talks MCP to the given server,
// lists tools, calls the one named in the prompt ("call <tool> <json args>"), and prints a result.
const args = process.argv.slice(2);
const get = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const prompt = get("-p") ?? "";
const cfg = JSON.parse(await Bun.file(get("--mcp-config")!).text());
const url = cfg.mcpServers.td.url;
let id = 0;
const rpc = async (method: string, params: unknown = {}) => (await (await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) })).json() as any);
await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } });
await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
const tools = (await rpc("tools/list")).result.tools.map((t: any) => t.name);
let result = `tools: ${tools.join(",")}; resumed: ${get("--resume") ?? "no"}; allowed: ${get("--allowedTools")}`;
const m = prompt.match(/call (\w+) (\{.*\})/);
if (m) result = (await rpc("tools/call", { name: m[1], arguments: JSON.parse(m[2]) })).result.content[0].text;
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result, session_id: "sess-" + (get("--resume") ?? "new"), usage: { input_tokens: 10, output_tokens: 5 } }));
export {};
