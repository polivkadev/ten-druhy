// A tiny stdio MCP server for tests: one tool "shout" that upper-cases, and reports an env var
const dec = new TextDecoder(); let buf = "";
const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
for await (const chunk of Bun.stdin.stream()) {
  buf += dec.decode(chunk);
  let nl; while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1); if (!line.trim()) continue;
    const m = JSON.parse(line); if (m.id === undefined) continue;
    if (m.method === "initialize") out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
    else if (m.method === "tools/list") out({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "shout", description: "upper-case", inputSchema: { type: "object", properties: { t: { type: "string" } } } }] } });
    else if (m.method === "tools/call") out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `${String(m.params.arguments.t).toUpperCase()} ${process.env.FAKE_GREETING ?? ""}`.trim() }] } });
  }
}
export {};
