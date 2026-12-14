import { afterEach, beforeEach, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { demoSent, resetDemoHouse } from "../src/modules/demo-house.ts";

let app: App;
const fake = new URL("./fixtures/fake-claude.ts", import.meta.url).pathname;
beforeEach(async () => {
  app = await createApp({ db: ":memory:", demo: true });
  resetDemoHouse();
  app.settings.set("modules.enabled", [...app.settings.enabledModules(), "claude-code"]);
  app.settings.set("modules.claude-code", { bin: fake, allowedTools: ["Read", "Grep"] });
  const agents = app.settings.agents().map((a) => a.id === "deep" ? { ...a, provider: "claude-code", model: "default", mode: "sync" as const } : a);
  app.settings.set("agents", agents);
  app.settings.set("rules", [{ id: "all-deep", name: "", enabled: true, agent: "deep", match: {} }]);
});
afterEach(() => app.db.close());

test("Claude Code gets Ten druhý's tools over MCP and resumes its session", async () => {
  const first = await app.engine.turn({ channel: "chat", session: "c", text: "what can you do" });
  expect(first.answer).toContain("set_light");
  expect(first.answer).toContain("resumed: no");
  expect(first.answer).toContain("allowed: mcp__td,Read,Grep");
  const second = await app.engine.turn({ channel: "chat", session: "c", text: "and now?" });
  expect(second.answer).toContain("resumed: sess-new");
});

test("its tool calls run through the engine (trace, confirmations)", async () => {
  const r = await app.engine.turn({ channel: "chat", session: "d", text: 'call set_light {"room":"office","on":true}' });
  expect(JSON.parse(r.answer!)).toEqual({ room: "office", cs: "pracovna", light: "on" });
  const t = app.engine.getTurn(r.turnId) as any;
  expect(t.trace.some((s: any) => s.type === "tool" && s.name === "set_light")).toBe(true);

  const ask = await app.engine.turn({ channel: "chat", session: "d", text: 'call send_message {"to":"Sam","text":"hi"}' });
  expect(ask.confirmation?.summary).toBe('send Sam the message "hi"');
  expect(demoSent.length).toBe(0);
  app.settings.set("agents", app.settings.agents().map((a) => a.id === "deep" ? { ...a, provider: "demo" } : a));
  await app.engine.turn({ channel: "chat", session: "d", text: "yes" });
  expect(demoSent.length).toBe(1);
});
