import { afterEach, beforeEach, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { makeHandler } from "../src/server.ts";
import { createKey } from "../src/auth.ts";
import houseMap, { allowedActions, mergeLayout, watchedEntities, DEMO_HOUSE } from "../src/modules/house-map.ts";

let app: App;
beforeEach(async () => { app = await createApp({ db: ":memory:", demo: true }); });
afterEach(() => app.db.close());

const fakeServer = { upgrade: () => false } as any;
const serve = (path: string, init?: RequestInit, base = "/map") => houseMap.webApp!.fetch(new Request(`http://x${path}`, init), fakeServer, base) as Promise<Response>;

test("the demo house is served as the map's data and page", async () => {
  const js = await (await serve("/map/house.js")).text();
  expect(js).toContain("export const FLOORS");
  expect(js).toContain("Living room");
  const html = await (await serve("/map/?skin=plain")).text();
  expect(html).toContain('data-skin="plain"');
  expect((await serve("/map")).status).toBe(302);
  expect((await serve("/app.js", undefined, "")).status).toBe(200); // own host: mounted at /
});

test("only actions the house allows; new lights from HA areas get a spot", () => {
  const allowed = allowedActions(DEMO_HOUSE);
  expect(allowed["light.toggle"]).toContain("light.kitchen");
  expect(allowed["lock.unlock"]).toBeUndefined();
  const merged = mergeLayout(DEMO_HOUSE, [{ entity_id: "light.kitchen_strip", area_id: "kitchen" }, { entity_id: "light.attic", area_id: "attic" }]);
  expect(merged.floors[0].rooms[0].lights.some((l: any) => l.id === "light.kitchen_strip" && l.auto)).toBe(true);
  expect(merged.unplaced).toEqual(["light.attic"]);
  expect(watchedEntities(DEMO_HOUSE).has("sun.sun")).toBe(true);
});

test("editing the house needs an admin key and a valid shape", async () => {
  const h = makeHandler(app);
  const admin = createKey(app.db, "a", "admin"), ch = createKey(app.db, "c", "channel", { channel: "map" });
  const put = (key: string, body: unknown) => h(new Request("http://x/v1/m/house-map/house", { method: "PUT", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }));
  expect((await put(ch, DEMO_HOUSE)).status).toBe(403);
  expect((await put(admin, { W: 1, H: 1, INFO: {}, FLOORS: [{ rooms: [{ id: "x" }] }] })).status).toBe(400);
  expect((await put(admin, DEMO_HOUSE)).status).toBe(200);
});
