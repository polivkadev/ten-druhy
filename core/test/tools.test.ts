import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { tick } from "../src/modules/reminders.ts";

let app: App;
const ctx = { user: null, channel: "chat", sessionId: "chat:x", lang: "en" };
beforeEach(async () => { app = await createApp({ db: ":memory:", demo: true }); });
afterEach(() => app.db.close());

describe("custom tools", () => {
  test("http, command and confirm summary", async () => {
    const api = Bun.serve({ port: 0, async fetch(r) { return Response.json({ got: await r.json(), auth: r.headers.get("authorization") }); } });
    app.settings.set("modules.custom-tools", { secrets: { TOKEN: "t1" }, tools: [
      { name: "echo_api", description: "d", kind: "read", type: "http", http: { url: `http://localhost:${api.port}/x`, headers: { authorization: "Bearer {{secret.TOKEN}}" }, body: '{"q": {{args.q|json}}}', result: "got.q" } },
      { name: "say_hi", description: "d", kind: "write", type: "command", command: { argv: ["echo", "hi {{args.name}}; rm -rf /"] } },
      { name: "print_doc", description: "d", kind: "confirm", summary: "print {{args.file}}", type: "command", command: { argv: ["true"] } },
    ] });
    expect(await app.registry.runTool("echo_api", { q: 'a "quoted" q' }, ctx)).toBe('a "quoted" q');
    expect(String(await app.registry.runTool("say_hi", { name: "Sam" }, ctx)).trim()).toBe("hi Sam; rm -rf /"); // one argv element, no shell
    expect(app.registry.tool("print_doc")!.tool.summarize!({ file: "a.pdf" }, { ...ctx, config: {} })).toBe("print a.pdf");
    api.stop();
  });
});

describe("reminders", () => {
  test("set, list, fire and repeat; delivered back to the channel", async () => {
    const got: any[] = [];
    app.engine.listeners.add((p) => { got.push(p); });
    await app.registry.runTool("reminder_set", { at: new Date(Date.now() - 1000).toISOString(), text: "take out the bins", repeat: "weekly" },
      { ...ctx, turn: { context: { jid: "123@s.whatsapp.net" } } });
    expect((await app.registry.runTool("reminders_list", {}, ctx) as any[]).length).toBe(1);
    expect(await tick()).toBe(1);
    expect(got[0]).toMatchObject({ channel: "chat", answer: "⏰ take out the bins", context: { jid: "123@s.whatsapp.net" } });
    const left = app.settings.get("reminders", [] as any[]);
    expect(left.length).toBe(1);                               // weekly: still there
    expect(Date.parse(left[0].at)).toBeGreaterThan(Date.now() + 6 * 86400_000);
  });
});

describe("MCP servers", () => {
  test("a stdio server's tools become tools, with env from a file", async () => {
    const dir = (await import("node:fs")).mkdtempSync("/tmp/td-mcp-");
    await Bun.write(`${dir}/env`, "# test\nFAKE_GREETING=ahoj\n");
    app.settings.set("modules.custom-tools", { mcpServers: [{ id: "fake", command: ["bun", new URL("./fixtures/fake-mcp.ts", import.meta.url).pathname], envFile: `${dir}/env`, kinds: { shout: "read" } }] });
    const { refreshMcp } = await import("../src/modules/custom-tools.ts");
    const h = (await import("../src/server.ts")).makeHandler(app);
    const key = (await import("../src/auth.ts")).createKey(app.db, "a", "admin");
    const st = await (await h(new Request("http://x/v1/m/custom-tools/mcp/refresh", { method: "POST", headers: { authorization: `Bearer ${key}` } }))).json() as any;
    expect(st.fake).toBe("1 tools");
    const t = app.registry.tool("fake_shout")!;
    expect(t.tool.kind).toBe("read");
    expect(await app.registry.runTool("fake_shout", { t: "hej" }, ctx)).toBe("HEJ ahoj");
    void refreshMcp;
  });
});

describe("speech (Hlas)", () => {
  test("tts, public clips", async () => {
    const hlas = Bun.serve({ port: 0, async fetch(r) {
      if (r.headers.get("authorization") !== "Bearer h") return new Response("no", { status: 401 });
      const b = await r.json() as any; return new Response(new TextEncoder().encode(`WAV:${b.input}:${b.voice}`));
    } });
    app.settings.set("modules.enabled", [...app.settings.enabledModules(), "speech-hlas"]);
    app.settings.set("modules.speech-hlas", { url: `http://localhost:${hlas.port}`, token: "h", voice: "gemini-charon", publicUrl: "https://td.example" });
    const { clipUrl } = await import("../src/modules/speech-hlas.ts");
    const url = clipUrl("Garáž se otvírá.");
    expect(url).toStartWith("https://td.example/v1/clips/");
    const h = (await import("../src/server.ts")).makeHandler(app);
    const r = await h(new Request(`http://x${new URL(url).pathname}`));
    expect(await r.text()).toBe("WAV:Garáž se otvírá.:gemini-charon");
    expect((await h(new Request("http://x/v1/clips/nope.wav"))).status).toBe(404);
    hlas.stop();
  });
});
