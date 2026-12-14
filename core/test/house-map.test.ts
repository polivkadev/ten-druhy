import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type App } from "../src/app.ts";
import { makeHandler } from "../src/server.ts";
import { createKey } from "../src/auth.ts";
import { resetDemoHouse } from "../src/modules/demo-house.ts";

let app: App, h: ReturnType<typeof makeHandler>, admin: string, map: string;
beforeEach(async () => {
  process.env.TD_DB = join(mkdtempSync(join(tmpdir(), "td-map-")), "td.db");
  app = await createApp({ db: process.env.TD_DB, demo: true }); resetDemoHouse();
  h = makeHandler(app); admin = createKey(app.db, "a", "admin"); map = createKey(app.db, "m", "channel", { channel: "map" });
});
afterEach(() => { app.db.close(); delete process.env.TD_DB; });
const call = (method: string, path: string, key: string, body?: unknown, type = "application/json") =>
  h(new Request(`http://mapa.example.com${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": type, host: "mapa.example.com" }, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body as BodyInit }));

test("demo house: config, live state, toggling a lamp", async () => {
  const cfg = await (await call("GET", "/v1/m/house-map/config", map)).json() as any;
  expect(cfg.house.floors[0].rooms.length).toBe(4);
  expect(cfg.canEdit).toBe(false);
  let st = await (await call("GET", "/v1/m/house-map/state", map)).json() as any;
  expect(st["lamp-kitchen"].on).toBe(false);
  expect((await call("POST", "/v1/m/house-map/action", map, { device: "lamp-kitchen", action: "toggle" })).status).toBe(200);
  st = await (await call("GET", "/v1/m/house-map/state", map)).json() as any;
  expect(st["lamp-kitchen"].on).toBe(true);
  expect((await call("POST", "/v1/m/house-map/action", map, { device: "not-on-map" })).status).toBe(400);
});

test("skin per host", async () => {
  app.settings.set("modules.house-map", { skinByHost: { "mapa.example.com": "parchment" } });
  expect((await (await call("GET", "/v1/m/house-map/config", map)).json() as any).skin).toBe("parchment");
});

test("editing needs an admin key; bad houses are refused; plan images round-trip", async () => {
  const house = app.settings.get("house", {} as any);
  expect((await call("PUT", "/v1/m/house-map/house", map, house)).status).toBe(403);
  expect((await call("PUT", "/v1/m/house-map/house", admin, { floors: [{ id: "x", name: "X", width: 10, height: 10, rooms: [{ id: "r", polygon: [[0, 0]] }], devices: [] }] })).status).toBe(400);
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  expect((await call("PUT", "/v1/m/house-map/floors/ground/image", admin, png, "image/png")).status).toBe(200);
  const img = await call("GET", "/v1/m/house-map/floors/ground/image", map);
  expect(new Uint8Array(await img.arrayBuffer())).toEqual(png);
});

test("asking on the map uses the map channel with the room as context", async () => {
  const r = await (await call("POST", "/v1/turn", map, { text: "turn on the bedroom light", context: { room: "Bedroom" } })).json() as any;
  expect(r.sessionId.startsWith("map:")).toBe(true);
  expect(r.answer).toBe("Done, the bedroom light is on.");
});
