import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { makeHandler } from "../src/server.ts";
import { inScope } from "../src/settings.ts";
import { problemsFromErrors } from "../src/modules/health.ts";

let app: App;
let h: (r: Request) => Promise<Response>;
const ADMIN = "test-admin";
const req = (path: string, init: RequestInit & { key?: string | null } = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.key !== null) headers.authorization = `Bearer ${init.key ?? ADMIN}`;
  return h(new Request(`http://x${path}`, { ...init, headers }));
};

beforeEach(async () => {
  delete process.env.GEMINI_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  app = await createApp({ db: ":memory:", demo: true, plugins: "/nonexistent" });
  h = makeHandler(app, { adminKey: ADMIN });
  app.settings.upsertUser({ id: "anna", name: "Anna", role: "adult", scope: { deny: ["module:homelab"], handoff: false } });
});
afterEach(() => app.db.close());

describe("scopes", () => {
  test("no scope = everything; deny wins; allow list limits", () => {
    expect(inScope(undefined, "a", "m")).toBe(true);
    expect(inScope({ deny: ["module:homelab"] }, "homelab_status", "homelab")).toBe(false);
    expect(inScope({ deny: ["module:homelab"] }, "clock_now", "clock")).toBe(true);
    expect(inScope({ tools: ["module:clock"] }, "x", "clock")).toBe(true);
    expect(inScope({ tools: ["module:clock"] }, "x", "house")).toBe(false);
    expect(inScope({ deny: ["mail_*"] }, "mail_search_messages", "custom-tools")).toBe(false);
    expect(inScope({ deny: ["mail_*"] }, "print_file", "custom-tools")).toBe(true);
  });
  test("role and scope are stored and survive a name change", () => {
    app.settings.upsertUser({ id: "anna", name: "Ania" });
    expect(app.settings.user("anna")).toEqual({ id: "anna", name: "Ania", role: "adult", scope: { deny: ["module:homelab"], handoff: false } });
    app.settings.upsertUser({ id: "anna", name: "Ania", about: "Her notes go in Anna/." });
    expect(app.settings.user("anna")?.about).toBe("Her notes go in Anna/.");
    expect(app.settings.user("anna")?.role).toBe("adult");
  });
});

describe("pairing", () => {
  test("a code becomes a device key once, bound to the person and the app channel", async () => {
    const r = await (await req("/v1/devices/pair", { method: "POST", body: JSON.stringify({ user: "anna" }) })).json() as any;
    expect(r.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(r.qr).toContain(`code=${r.code}`);
    const pair = await req("/v1/pair", { method: "POST", key: null, body: JSON.stringify({ code: r.code.toLowerCase(), name: "iPhone", platform: "ios" }) });
    expect(pair.status).toBe(201);
    const { key, user } = await pair.json() as any;
    expect(user.id).toBe("anna");
    const again = await req("/v1/pair", { method: "POST", key: null, body: JSON.stringify({ code: r.code }) });
    expect(again.status).toBe(403);
    const me = await (await req("/v1/me", { key })).json() as any;
    expect(me.user.name).toBe("Anna");
    expect(me.device).toBe("iPhone");
    // the device can talk (as the app channel) but not read settings
    const t = await (await req("/v1/turn", { method: "POST", key, body: JSON.stringify({ text: "kolik je hodin" }) })).json() as any;
    expect(t.sessionId).toBe("app:anna");
    expect((await req("/v1/settings", { key })).status).toBe(403);
    // push registration is validated
    expect((await req("/v1/me/push", { method: "PUT", key, body: JSON.stringify({ token: "nope" }) })).status).toBe(400);
    expect((await req("/v1/me/push", { method: "PUT", key, body: JSON.stringify({ token: "ExponentPushToken[abc]" }) })).status).toBe(200);
    const devices = await (await req("/v1/devices")).json() as any[];
    expect(devices).toMatchObject([{ name: "iPhone", user: "anna", platform: "ios", push: "expo" }]);
    expect((await (await req(`/v1/devices/${devices[0].id}`, { method: "DELETE" })).json() as any).ok).toBe(true);
    expect((await req("/v1/me", { key })).status).toBe(401);
  });
  test("pairing needs a known user", async () => {
    expect((await req("/v1/devices/pair", { method: "POST", body: JSON.stringify({ user: "nobody" }) })).status).toBe(400);
  });
});

describe("health", () => {
  test("credit and auth errors are problems at once; timeouts only when repeated", () => {
    const p = problemsFromErrors([
      { agent: "fast", error: "gemini 402: Your prepayment credits are depleted" },
      { agent: "deep", error: "OAuth session expired" },
      { agent: "deep", error: "agent \"deep\" timed out after 180000 ms" },
      { agent: "fast", error: "something else" },
    ]);
    expect(p.map((x) => x.id).sort()).toEqual(["auth:deep", "credit:fast"]);
  });
});
