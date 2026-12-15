import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type App } from "../src/app.ts";
import { route } from "../src/router.ts";
import { createKey } from "../src/auth.ts";
import { makeHandler } from "../src/server.ts";
import { demoSent, resetDemoHouse } from "../src/modules/demo-house.ts";
import { yesNo, fold } from "../src/text.ts";
import type { Rule } from "../src/types.ts";

let app: App;
const settle = () => Promise.allSettled([...app.engine.background]);

beforeEach(async () => {
  delete process.env.GEMINI_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  app = await createApp({ db: ":memory:", demo: true, plugins: "/nonexistent" });
  resetDemoHouse();
});
afterEach(() => app.db.close());

describe("text", () => {
  test("fold drops accents and punctuation", () => expect(fold("Rozsviť v Kuchyni!")).toBe("rozsvit v kuchyni"));
  test("yes / no in both languages", () => {
    expect(yesNo("Ano")).toBe("yes"); expect(yesNo("jo, pošli to")).toBe("yes"); expect(yesNo("yes please")).toBe("yes");
    expect(yesNo("ne")).toBe("no"); expect(yesNo("no, cancel")).toBe("no");
    expect(yesNo("what's the weather like tomorrow in Prague")).toBe(null);
  });
});

describe("router", () => {
  const rules: Rule[] = [
    { id: "off", name: "", enabled: false, agent: "x", match: {} },
    { id: "night", name: "", enabled: true, agent: "quiet", match: { channels: ["voice"], hours: [22, 7] } },
    { id: "notes", name: "", enabled: true, agent: "deep", match: { keywords: ["poznámky"] } },
    { id: "bad", name: "", enabled: true, agent: "x", match: { regex: "(" } },
  ];
  const r = (text: string, extra: Partial<{ channel: string; hour: number }> = {}) =>
    route(rules, "fast", { channel: extra.channel ?? "chat", user: null, text, hour: extra.hour ?? 12 });

  test("first match wins, disabled rules are skipped", () => expect(r("co mám v POZNAMKY?").rule?.id).toBe("notes"));
  test("hours wrap midnight", () => {
    expect(r("hi", { channel: "voice", hour: 23 }).agent).toBe("quiet");
    expect(r("hi", { channel: "voice", hour: 6 }).agent).toBe("quiet");
    expect(r("hi", { channel: "voice", hour: 12 }).agent).toBe("fast");
  });
  test("invalid regex never matches, default agent otherwise", () => {
    const res = r("hello");
    expect(res.agent).toBe("fast");
    expect(res.checked.find((c) => c.rule === "bad")?.why).toBe("invalid regex");
  });
});

describe("engine", () => {
  test("fast agent calls a tool and traces every step", async () => {
    const res = await app.engine.turn({ channel: "cli", text: "turn on the kitchen light" });
    expect(res.status).toBe("done");
    expect(res.answer).toBe("Done, the kitchen light is on.");
    const t = app.engine.getTurn(res.turnId) as any;
    expect(t.trace.map((s: any) => s.type)).toEqual(["route", "model", "tool", "model"]);
    expect(t.trace[2]).toMatchObject({ name: "set_light", kind: "write", args: { room: "kitchen", on: true } });
  });

  test("Czech request gets a Czech answer", async () => {
    const res = await app.engine.turn({ channel: "cli", text: "zhasni v obýváku" });
    expect(res.answer).toBe("Hotovo, obývák: světlo zhasnuté.");
  });

  test("confirm tools wait for yes", async () => {
    const ask = await app.engine.turn({ channel: "chat", session: "s1", text: "send a message to Sam that dinner is ready" });
    expect(ask.confirmation?.summary).toBe('send Sam the message "dinner is ready"');
    expect(demoSent.length).toBe(0);
    const yes = await app.engine.turn({ channel: "chat", session: "s1", text: "yes" });
    expect(yes.answer).toBe("Done.");
    expect(demoSent).toMatchObject([{ to: "Sam", text: "dinner is ready" }]);
  });

  test("no cancels, anything else lets it expire", async () => {
    await app.engine.turn({ channel: "chat", session: "s2", text: "pošli zprávu pro Sam že jdu domů" });
    const no = await app.engine.turn({ channel: "chat", session: "s2", text: "ne" });
    expect(no.answer).toBe("Zrušeno.");
    await app.engine.turn({ channel: "chat", session: "s2", text: "send a message to Sam that hi" });
    const other = await app.engine.turn({ channel: "chat", session: "s2", text: "what's the weather" });
    expect(other.answer).toContain("cloudy");
    const later = await app.engine.turn({ channel: "chat", session: "s2", text: "yes" });
    expect(demoSent.length).toBe(0);
    expect(later.confirmation).toBeUndefined();
  });

  test("a rule sends a turn to the async agent; the answer arrives later", async () => {
    const res = await app.engine.turn({ channel: "chat", text: "remember the boiler service is on Friday" });
    expect(res).toMatchObject({ status: "pending", agent: "deep", rule: "deep-topics", answer: null });
    await settle();
    const t = app.engine.getTurn(res.turnId) as any;
    expect(t.status).toBe("done");
    expect(t.answer).toContain("Demo deep agent");
  });

  test("the fast agent hands off to the deep one", async () => {
    app.settings.set("rules", []);
    const res = await app.engine.turn({ channel: "chat", text: "what's in my notes about the boiler?" });
    expect(res.answer).toBe("One moment, I'll look into it.");
    expect(res.followUp).toBeTruthy();
    await settle();
    expect((app.engine.getTurn(res.followUp!) as any).status).toBe("done");
  });

  test("session memory keeps both sides", async () => {
    await app.engine.turn({ channel: "chat", session: "m", text: "what time is it?" });
    const s = app.engine.getSession("chat:m") as any;
    expect(s.messages.map((m: any) => m.role)).toEqual(["user", "assistant"]);
  });

  test("a missing provider is a clean error", async () => {
    app.settings.set("agents", [{ ...app.settings.agent("fast")!, provider: "nope" }, app.settings.agent("deep")!]);
    const res = await app.engine.turn({ channel: "chat", text: "hi" });
    expect(res.status).toBe("error");
    expect(res.error).toContain('provider "nope"');
  });
});

describe("profiles", () => {
  test("export redacts secrets, import keeps the stored ones", async () => {
    app.settings.set("modules.gemini", { apiKey: "real-key", thinkingLevel: "low" });
    const p = app.settings.exportProfile(app.registry.secretKeys());
    expect((p.settings["modules.gemini"] as any).apiKey).toBe("<secret>");
    app.settings.set("lang", "cs");
    app.settings.importProfile(p as any);
    expect(app.settings.get("modules.gemini", {} as any).apiKey).toBe("real-key");
    expect(app.settings.lang()).toBe("en");
  });
});

describe("plugins", () => {
  test("a folder plugin adds a tool once enabled", async () => {
    const dir = mkdtempSync(join(tmpdir(), "td-plugins-"));
    mkdirSync(join(dir, "greeter"));
    writeFileSync(join(dir, "greeter", "index.ts"), `export default { id: "greeter", name: "Greeter", description: "test",
      tools: () => [{ name: "greet", description: "Say hi", kind: "read", parameters: { type: "object", properties: {} }, run: async () => "hi" }] };`);
    const a = await createApp({ db: ":memory:", demo: true, plugins: dir });
    expect(a.plugins).toEqual(["greeter"]);
    expect(a.registry.tool("greet")).toBeUndefined();
    a.settings.set("modules.enabled", [...a.settings.enabledModules(), "greeter"]);
    expect(a.registry.tool("greet")?.module).toBe("greeter");
    a.db.close();
  });
});

describe("http", () => {
  const call = (h: ReturnType<typeof makeHandler>, method: string, path: string, key?: string, body?: unknown) =>
    h(new Request(`http://x${path}`, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));

  test("auth, channel keys and admin endpoints", async () => {
    const h = makeHandler(app);
    const adminKey = createKey(app.db, "admin", "admin");
    const voiceKey = createKey(app.db, "echo", "channel", { channel: "voice" });

    expect((await call(h, "GET", "/health")).status).toBe(200);
    expect((await call(h, "POST", "/v1/turn", undefined, { text: "hi" })).status).toBe(401);

    const r = await (await call(h, "POST", "/v1/turn", voiceKey, { channel: "chat", text: "turn off the kitchen light" })).json() as any;
    expect(r.sessionId).toBe("voice:default"); // the key's channel wins
    expect((await call(h, "GET", `/v1/turns/${r.turnId}`, voiceKey)).status).toBe(200);
    expect((await call(h, "GET", "/v1/settings", voiceKey)).status).toBe(403);

    const bad = await call(h, "PUT", "/v1/settings/rules", adminKey, { value: [{ id: "x", agent: "ghost", match: {} }] });
    expect(bad.status).toBe(400);
    const tested = await (await call(h, "POST", "/v1/router/test", adminKey, { text: "check my notes" })).json() as any;
    expect(tested.rule.id).toBe("deep-topics");

    const waited = await (await call(h, "POST", "/v1/turn", adminKey, { channel: "chat", text: "remember to buy milk", wait: 5000 })).json() as any;
    expect(waited.status).toBe("done");

    const newKey = await (await call(h, "POST", "/v1/keys", adminKey, { name: "wa", channel: "whatsapp" })).json() as any;
    expect(newKey.key).toStartWith("td_");
  });
});

describe("providers", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });
  const capture = (reply: unknown) => {
    const seen: { url: string; body: any; headers: any }[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      seen.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      return new Response(JSON.stringify(reply), { status: 200 });
    }) as typeof fetch;
    return seen;
  };
  const req = {
    model: "m", system: "sys",
    messages: [
      { role: "user" as const, content: "hi" },
      { role: "assistant" as const, content: "", toolCalls: [{ id: "c1", name: "t", args: { a: 1 }, meta: { thoughtSignature: "sig" } }] },
      { role: "tool" as const, toolCallId: "c1", name: "t", content: "ok" },
    ],
    tools: [{ name: "t", description: "d", parameters: { type: "object", properties: {} } }],
  };

  test("gemini", async () => {
    const { gemini } = await import("../src/modules/providers.ts");
    const seen = capture({ candidates: [{ content: { parts: [{ text: "x", thought: true }, { functionCall: { name: "t", args: { b: 2 } }, thoughtSignature: "s2" }] } }] });
    const res = await gemini.chat(req, { apiKey: "k" });
    expect(seen[0].url).toContain("/models/m:generateContent");
    expect(seen[0].body.contents[1].parts[0]).toMatchObject({ functionCall: { name: "t" }, thoughtSignature: "sig" });
    expect(seen[0].body.contents[2].parts[0].functionResponse.name).toBe("t");
    expect(res).toMatchObject({ text: "", toolCalls: [{ name: "t", args: { b: 2 }, meta: { thoughtSignature: "s2" } }] });
  });

  test("anthropic", async () => {
    const { anthropic } = await import("../src/modules/providers.ts");
    const seen = capture({ content: [{ type: "text", text: "ok" }, { type: "tool_use", id: "u1", name: "t", input: {} }], usage: { input_tokens: 3, output_tokens: 4 } });
    const res = await anthropic.chat(req, { apiKey: "k" });
    expect(seen[0].body.messages[2].content[0]).toEqual({ type: "tool_result", tool_use_id: "c1", content: "ok" });
    expect(res).toMatchObject({ text: "ok", toolCalls: [{ id: "u1", name: "t" }], usage: { input: 3, output: 4 } });
  });

  test("openai-compatible", async () => {
    const { openai } = await import("../src/modules/providers.ts");
    const seen = capture({ choices: [{ message: { content: null, tool_calls: [{ id: "x", function: { name: "t", arguments: "{\"q\":1}" } }] } }] });
    const res = await openai.chat(req, { baseUrl: "http://localhost:11434/v1" });
    expect(seen[0].url).toBe("http://localhost:11434/v1/chat/completions");
    expect(seen[0].body.messages[0]).toEqual({ role: "system", content: "sys" });
    expect(seen[0].body.messages[3]).toEqual({ role: "tool", tool_call_id: "c1", content: "ok" });
    expect(res.toolCalls[0]).toEqual({ id: "x", name: "t", args: { q: 1 } });
  });
});

describe("proxy login", () => {
  test("Remote-User is trusted only with the proxy secret", async () => {
    process.env.TD_PROXY_SECRET = "s";
    const h = makeHandler(app);
    const get = (headers: Record<string, string>) => h(new Request("http://x/v1/whoami", { headers }));
    expect((await get({ "remote-user": "pavel", "remote-groups": "admins,family" })).status).toBe(401);
    expect(await (await get({ "x-td-proxy": "s", "remote-user": "pavel", "remote-groups": "admins,family" })).json()).toMatchObject({ role: "admin" });
    expect(await (await get({ "x-td-proxy": "s", "remote-user": "niky", "remote-groups": "family" })).json()).toMatchObject({ role: "channel", channel: "map" });
    expect((await get({ "x-td-proxy": "s", "remote-user": "x", "remote-groups": "guests" })).status).toBe(401);
    delete process.env.TD_PROXY_SECRET;
  });
});

describe("web app API prefix", () => {
  test("/admin/api/* is the same API as /v1/*", async () => {
    process.env.TD_PROXY_SECRET = "s";
    const h = makeHandler(app);
    const r = await h(new Request("http://x/admin/api/whoami", { headers: { "x-td-proxy": "s", "remote-user": "pavel", "remote-groups": "admins" } }));
    expect(await r.json()).toMatchObject({ role: "admin" });
    expect((await h(new Request("http://x/map/api/whoami"))).status).toBe(401);
    delete process.env.TD_PROXY_SECRET;
  });
});

describe("prefs", () => {
  test("stored per user", async () => {
    const h = makeHandler(app);
    const k = createKey(app.db, "u", "channel", { channel: "map", user: "pavel" });
    await h(new Request("http://x/v1/prefs", { method: "PUT", headers: { authorization: `Bearer ${k}` }, body: JSON.stringify({ lang: "cs" }) }));
    expect(await (await h(new Request("http://x/v1/prefs", { headers: { authorization: `Bearer ${k}` } }))).json()).toEqual({ lang: "cs" });
  });
});

describe("announce", () => {
  test("styles, channel defaults and the time-limit fallback", async () => {
    const { announce } = await import("../src/announce.ts");
    app.settings.set("announce.styles", { after: { text: "Say what else is happening.", fallback: "none" }, first: { text: "Say the event first." } });
    // the demo model answers announcer prompts at once
    const r1 = await announce(app, { event: "garage door opening", channel: "voice", mode: "first" });
    expect(r1.mode).toBe("remark");
    expect(String(r1.text).length).toBeGreaterThan(0);
    // plain: the event as is, no model
    expect((await announce(app, { event: "garage door opening", channel: "voice", mode: "plain" })).text).toBe("garage door opening");
    // a channel with a time limit too short: the style's fallback decides
    app.settings.set("channels.phone", { style: "voice", announce: { budgetMs: 1, style: "after" } });
    const slow = app.engine.turn.bind(app.engine);
    app.engine.turn = (async (...a: Parameters<typeof slow>) => { await Bun.sleep(50); return slow(...a); }) as typeof slow;
    expect((await announce(app, { event: "garage door opening", channel: "phone" })).text).toBe("");
    expect((await announce(app, { event: "garage door opening", channel: "phone", mode: "first" })).text).toBe("Garage door opening.");
    app.engine.turn = slow;
  });
});

describe("plugins", () => {
  test("a broken plugin is skipped and reported, the rest still load", async () => {
    const dir = mkdtempSync(join(tmpdir(), "td-plugins-"));
    mkdirSync(join(dir, "broken")); writeFileSync(join(dir, "broken", "index.ts"), "const a = 1; const a = 2; export default {};");
    mkdirSync(join(dir, "good")); writeFileSync(join(dir, "good", "index.ts"), "export default { id: 'good', name: 'Good', description: 'ok' };");
    const a2 = await createApp({ db: ":memory:", demo: true, plugins: dir });
    expect(a2.plugins).toEqual(["good"]);
    expect(a2.registry.pluginErrors.map((e) => e.name)).toEqual(["broken"]);
    a2.db.close();
  });
});
