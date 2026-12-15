import { afterEach, beforeEach, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { createKey } from "../src/auth.ts";
import { makeHandler } from "../src/server.ts";

let app: App, h: (r: Request) => Promise<Response>, admin: string, chan: string;
beforeEach(async () => {
  app = await createApp({ db: ":memory:", demo: true, plugins: "/nonexistent" });
  h = makeHandler(app);
  admin = createKey(app.db, "test", "admin"); chan = createKey(app.db, "voice", "channel", { channel: "voice" });
});
afterEach(() => app.db.close());

const rpc = async (key: string, method: string, params?: unknown, id = 1) => {
  const r = await h(new Request("http://x/v1/mcp", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }));
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const tool = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await rpc(admin, "tools/call", { name, arguments: args });
  const text = r.body.result.content[0].text as string;
  return { error: !!r.body.result.isError, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

test("initialize and list tools; admin keys only", async () => {
  const init = await rpc(admin, "initialize", { protocolVersion: "2025-06-18" });
  expect(init.body.result.serverInfo.name).toBe("ten-druhy");
  expect(init.body.result.instructions).toContain("router_test");
  const list = await rpc(admin, "tools/list");
  const names = list.body.result.tools.map((t: any) => t.name);
  for (const n of ["ten_druhy_status", "module_configure", "settings_set", "router_test", "ask", "turn_trace"]) expect(names).toContain(n);
  expect((await rpc(chan, "tools/list")).status).toBe(403);
});

test("set up through the tools: status, rules, router test, ask, trace", async () => {
  const st = await tool("ten_druhy_status");
  expect(st.json.agents.length).toBeGreaterThan(0);
  await tool("settings_set", { key: "rules", value: [{ id: "notes", name: "Notes", enabled: true, agent: "deep", match: { keywords: ["notes"] } }] });
  const rt = await tool("router_test", { text: "read my notes", channel: "voice" });
  expect(rt.json.agent).toBe("deep");
  const a = await tool("ask", { text: "turn on the kitchen light", channel: "chat" });
  expect(a.json.status).toBe("done");
  const tr = await tool("turn_trace", { id: a.json.turnId });
  expect(tr.json.trace.some((s: any) => s.type === "tool")).toBe(true);
  const doc = await tool("docs_read", { name: "getting-started.md" });
  expect(doc.text).toContain("# Getting started");
  const bad = await tool("docs_read", { name: "nope.md" });
  expect(bad.error).toBe(true);
});

test("module_configure keeps other settings and stored secrets", async () => {
  await tool("module_configure", { id: "gemini", values: { apiKey: "k-123", thinkingLevel: "low" } });
  await tool("module_configure", { id: "gemini", values: { thinkingLevel: "medium" } });
  const cfg = app.settings.get("modules.gemini", {} as any);
  expect(cfg.thinkingLevel).toBe("medium");
  expect(cfg.apiKey).toBe("k-123");
});
