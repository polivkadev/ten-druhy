import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { makeHandler } from "../src/server.ts";
import { twilioSignature } from "../src/modules/twilio.ts";
import { handleIncoming } from "../src/modules/whatsapp.ts";
import { resetDemoHouse } from "../src/modules/demo-house.ts";

let app: App;
beforeEach(async () => { app = await createApp({ db: ":memory:", demo: true }); resetDemoHouse(); });
afterEach(() => app.db.close());

describe("twilio", () => {
  const TOKEN = "secret", BASE = "https://td.example.com";
  beforeEach(() => {
    app.settings.set("modules.enabled", [...app.settings.enabledModules(), "twilio"]);
    app.settings.set("modules.twilio", { authToken: TOKEN, publicUrl: BASE, language: "en-US",
      callers: { "+420111": { user: "pavel", name: "Pavel", action: { tool: "set_light", args: { room: "kitchen", on: true }, event: "The kitchen light is on" } }, "+420222": { name: "Niky" } } });
  });
  const post = async (path: string, params: Record<string, string>, sign = true) => {
    const h = makeHandler(app);
    const sig = await twilioSignature(TOKEN, `${BASE}${path}`, params);
    return h(new Request(`http://internal${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...(sign ? { "x-twilio-signature": sig } : {}) }, body: new URLSearchParams(params) }));
  };

  test("unsigned or unknown callers are refused", async () => {
    expect((await post("/v1/twilio/voice", { From: "+420111", CallSid: "c" }, false)).status).toBe(403);
    expect(await (await post("/v1/twilio/voice", { From: "+420999", CallSid: "c" })).text()).toContain("<Reject");
  });
  test("a call runs the caller's action, says it, then listens", async () => {
    const xml = await (await post("/v1/twilio/voice", { From: "+420111", CallSid: "c1" })).text();
    expect(xml).toContain("<Gather input=\"speech\"");
    expect(xml).toContain("The kitchen light is on.");
    const answer = await (await post("/v1/twilio/gather", { From: "+420111", CallSid: "c1", SpeechResult: "what's the weather" })).text();
    expect(answer).toContain("cloudy");
  });
  test("no action: the greeting", async () => {
    expect(await (await post("/v1/twilio/voice", { From: "+420222", CallSid: "c2" })).text()).toContain("Hello, what can I do?");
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
  test("late answers come back through the engine's listeners", async () => {
    const got: any[] = [];
    app.engine.listeners.add((p) => { got.push(p); });
    const res = await handleIncoming(app, sock, config, msg("420777123456@s.whatsapp.net", "remember the dentist on Monday"));
    expect(res?.status).toBe("pending");
    await Promise.allSettled([...app.engine.background]);
    expect(got[0]).toMatchObject({ channel: "whatsapp", status: "done", context: { jid: "420777123456@s.whatsapp.net" } });
  });
});
