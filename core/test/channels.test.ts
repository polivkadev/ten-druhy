import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { makeHandler } from "../src/server.ts";
import { PRESETS, twilioSignature } from "../src/modules/endpoints.ts";
import { handleIncoming, askPerson, questionById } from "../src/modules/whatsapp.ts";
import { resetDemoHouse } from "../src/modules/demo-house.ts";

let app: App;
beforeEach(async () => { app = await createApp({ db: ":memory:", demo: true }); resetDemoHouse(); });
afterEach(() => app.db.close());

describe("custom endpoints", () => {
  const BASE = "https://td.example.com";
  const setup = (eps: any[], secrets: Record<string, string> = {}) => {
    app.settings.set("modules.enabled", [...app.settings.enabledModules(), "endpoints"]);
    app.settings.set("modules.endpoints", { endpoints: eps, secrets });
  };
  const post = (path: string, body: string, headers: Record<string, string>) => makeHandler(app)(new Request(`http://internal${path}`, { method: "POST", headers, body }));

  test("Twilio voice preset: signature, allowed callers, action, conversation", async () => {
    const ep = { ...PRESETS["twilio-voice"], id: "phone", auth: { ...PRESETS["twilio-voice"].auth, publicUrl: BASE }, users: { "+420111": "pavel" },
      action: { tool: "set_light", args: { room: "kitchen", on: true } } };
    setup([ep], { TWILIO_AUTH_TOKEN: "tok" });
    const form = async (p: Record<string, string>, sign = true) => post("/v1/hooks/phone", new URLSearchParams(p).toString(),
      { "content-type": "application/x-www-form-urlencoded", ...(sign ? { "x-twilio-signature": await twilioSignature("tok", `${BASE}/v1/hooks/phone`, p) } : {}) });
    expect((await form({ From: "+420111", CallSid: "c" }, false)).status).toBe(403);
    expect(await (await form({ From: "+420999", CallSid: "c" })).text()).toContain("<Reject/>");
    const first = await (await form({ From: "+420111", CallSid: "c1" })).text();
    expect(first).toContain("<Gather");
    expect(first).toContain("kitchen");   // the action's result
    const second = await (await form({ From: "+420111", CallSid: "c1", SpeechResult: "what's the weather" })).text();
    expect(second).toContain("cloudy");
  });

  test("WhatsApp Cloud preset: verification, HMAC, reply through the outbound call", async () => {
    const sent: any[] = [];
    const fake = Bun.serve({ port: 0, async fetch(r) { sent.push({ url: r.url, auth: r.headers.get("authorization"), body: await r.json() }); return Response.json({}); } });
    const ep = { ...PRESETS["whatsapp-cloud"], id: "wa", users: { "420777": null },
      outbound: { ...PRESETS["whatsapp-cloud"].outbound!, url: `http://localhost:${fake.port}/{{secret.WA_PHONE_NUMBER_ID}}/messages` } };
    setup([ep], { WA_APP_SECRET: "appsecret", WA_VERIFY_TOKEN: "vt", WA_TOKEN: "bearer", WA_PHONE_NUMBER_ID: "123" });
    const h = makeHandler(app);
    expect(await (await h(new Request("http://x/v1/hooks/wa?hub.verify_token=vt&hub.challenge=42"))).text()).toBe("42");
    expect((await h(new Request("http://x/v1/hooks/wa?hub.verify_token=no&hub.challenge=42"))).status).toBe(403);
    const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: "420777", text: { body: "turn on the office light" } }] } }] }] });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("appsecret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = "sha256=" + Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))).toString("hex");
    expect((await post("/v1/hooks/wa", body, { "content-type": "application/json", "x-hub-signature-256": "sha256=bad" })).status).toBe(403);
    expect(await (await post("/v1/hooks/wa", body, { "content-type": "application/json", "x-hub-signature-256": sig })).text()).toBe("ok");
    for (let i = 0; i < 20 && !sent.length; i++) await Bun.sleep(50);
    expect(sent[0]).toMatchObject({ url: `http://localhost:${fake.port}/123/messages`, auth: "Bearer bearer", body: { to: "420777", text: { body: "Done, the office light is on." } } });
    fake.stop();
  });

  test("late answers go out through the outbound call", async () => {
    const sent: any[] = [];
    const fake = Bun.serve({ port: 0, async fetch(r) { sent.push(Object.fromEntries(new URLSearchParams(await r.text()))); return Response.json({}); } });
    const ep = { ...PRESETS["twilio-messages"], id: "sms", auth: { type: "none" }, users: {}, wait: 0,
      outbound: { ...PRESETS["twilio-messages"].outbound!, url: `http://localhost:${fake.port}/m` } };
    setup([ep], { TWILIO_SID: "AC1", TWILIO_AUTH_TOKEN: "t" });
    const r = await (await post("/v1/hooks/sms", new URLSearchParams({ From: "+1", To: "+2", Body: "remember the dentist" }).toString(), { "content-type": "application/x-www-form-urlencoded" })).text();
    expect(r).toContain("<Response/>");   // nothing yet: the deep agent answers later
    await Promise.allSettled([...app.engine.background]);
    for (let i = 0; i < 20 && !sent.length; i++) await Bun.sleep(50);
    expect(sent[0]).toMatchObject({ From: "+2", To: "+1" });
    expect(sent[0].Body).toContain("Demo deep agent");
    fake.stop();
  });

  test("simple JSON with a shared secret", async () => {
    setup([{ ...PRESETS["simple-json"], id: "api" }], { HOOK_TOKEN: "s3cret" });
    const ok = await post("/v1/hooks/api", JSON.stringify({ text: "what time is it" }), { "content-type": "application/json", authorization: "Bearer s3cret" });
    expect((await ok.json() as any).answer).toStartWith("It's");
    expect((await post("/v1/hooks/api", "{}", { "content-type": "application/json", authorization: "Bearer nope" })).status).toBe(403);
  });
});

describe("whatsapp", () => {
  const sent: { jid: string; text: string }[] = [];
  const sock = { sendMessage: async (jid: string, c: { text: string }) => { sent.push({ jid, text: c.text }); } };
  const config = { allowed: { "420777123456": null } };
  const msg = (jid: string, text: string, fromMe = false) => ({ key: { remoteJid: jid, fromMe }, message: { conversation: text } });
  beforeEach(() => { sent.length = 0; });

  test("answers allowed numbers only", async () => {
    await handleIncoming(app, sock, config, msg("420999@s.whatsapp.net", "hi"));
    await handleIncoming(app, sock, config, msg("420777123456@s.whatsapp.net", "hi", true));
    expect(sent.length).toBe(0);
    await handleIncoming(app, sock, config, msg("420777123456@s.whatsapp.net", "turn on the office light"));
    expect(sent).toEqual([{ jid: "420777123456@s.whatsapp.net", text: "Done, the office light is on." }]);
    await handleIncoming(app, sock, config, { key: { remoteJid: "9988@lid", remoteJidAlt: "420777123456@s.whatsapp.net" }, message: { conversation: "what time is it" } });
    expect(sent[1].jid).toBe("9988@lid");
  });
  test("a question asked from outside: the reply is kept as the answer, not chatted with", async () => {
    const cfg = { allowed: { "420777123456": "pavel" } };
    const s2 = { sendMessage: async (jid: string, c: { text: string }) => { sent.push({ jid, text: c.text }); return { key: { id: `M${sent.length}` } }; } };
    const { id } = await askPerson(app, s2, cfg, "pavel", "Deploy now or tomorrow?");
    expect(sent[0].jid).toBe("420777123456@s.whatsapp.net");
    expect(sent[0].text).toContain("Deploy now or tomorrow?");
    const turnsBefore = (app.engine.listTurns(100) as any[]).length;
    // a reply quoting the question
    await handleIncoming(app, s2, cfg, { key: { remoteJid: "420777123456@s.whatsapp.net" }, message: { extendedTextMessage: { text: "tomorrow", contextInfo: { stanzaId: "M1" } } } });
    expect(questionById(app, id)).toMatchObject({ answer: "tomorrow" });
    expect(sent.at(-1)!.text).toContain("Předám");
    expect((app.engine.listTurns(100) as any[]).length).toBe(turnsBefore);
    // with nothing open, messages go to the assistant again
    await handleIncoming(app, s2, cfg, msg("420777123456@s.whatsapp.net", "what time is it"));
    expect((app.engine.listTurns(100) as any[]).length).toBe(turnsBefore + 1);
    // a second question answered by just writing back
    const q2 = await askPerson(app, s2, cfg, "420777123456", "Coffee?");
    await handleIncoming(app, s2, cfg, msg("420777123456@s.whatsapp.net", "yes please"));
    expect(questionById(app, q2.id)!.answer).toBe("yes please");
  });
  test("late answers come back through the engine's listeners", async () => {
    const got: any[] = [];
    app.engine.listeners.add((p) => { got.push(p); });
    const res = await handleIncoming(app, sock, config, msg("420777123456@s.whatsapp.net", "remember the dentist on Monday"));
    expect(res?.status).toBe("pending");
    await Promise.allSettled([...app.engine.background]);
    expect(got[0]).toMatchObject({ channel: "whatsapp", status: "done", context: { jid: "420777123456@s.whatsapp.net" } });
  });
});

describe("whatsapp media and /new", () => {
  test("photos are saved for the agents, /new clears the conversation", async () => {
    const sent: any[] = [];
    const sock = { sendMessage: async (jid: string, c: { text: string }) => { sent.push(c.text); } };
    const dir = (await import("node:fs")).mkdtempSync("/tmp/td-wa-");
    const config = { allowed: { "420777": null }, mediaDir: dir };
    await handleIncoming(app, sock, config, { key: { remoteJid: "420777@s.whatsapp.net", id: "ABC123" }, message: { imageMessage: { caption: "what time is it", mimetype: "image/jpeg" } } }, async () => new Uint8Array([1, 2, 3]));
    const files = (await import("node:fs")).readdirSync(dir);
    expect(files.length).toBe(1);
    expect(sent[0]).toStartWith("It's");
    await handleIncoming(app, sock, config, { key: { remoteJid: "420777@s.whatsapp.net" }, message: { conversation: "/new" } });
    expect(sent.at(-1)).toBe("🧹 New conversation.");
    expect((app.engine.getSession("whatsapp:420777") as any).messages.length).toBe(0);
  });
});
