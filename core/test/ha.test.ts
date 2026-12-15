import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { makeHandler } from "../src/server.ts";
import { createKey } from "../src/auth.ts";
import { notify, notificationLog } from "../src/modules/notifications.ts";

// A fake Home Assistant: states, areas (template API) and service calls
const calls: { path: string; body: any }[] = [];
const states: Record<string, any> = {
  "light.kitchen": { entity_id: "light.kitchen", state: "off", attributes: { friendly_name: "Kuchyň strop" } },
  "light.echo_ring": { entity_id: "light.echo_ring", state: "off", attributes: { friendly_name: "Echo ring" } },
  "lock.front": { entity_id: "lock.front", state: "locked", attributes: { friendly_name: "Front door" } },
  "binary_sensor.office": { entity_id: "binary_sensor.office", state: "on", attributes: { friendly_name: "Someone in the office" } },
};
let ha: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  ha = Bun.serve({ port: 0, async fetch(req) {
    const u = new URL(req.url);
    if (req.headers.get("authorization") !== "Bearer t") return new Response("no", { status: 401 });
    if (u.pathname === "/api/states") return Response.json(Object.values(states));
    if (u.pathname.startsWith("/api/states/")) return Response.json(states[decodeURIComponent(u.pathname.slice(12))] ?? null, { status: states[decodeURIComponent(u.pathname.slice(12))] ? 200 : 404 });
    if (u.pathname === "/api/template") return new Response(JSON.stringify([["kitchen", "Kuchyň", ["light.kitchen"]], ["office", "Pracovna", ["light.echo_ring"]]]));
    if (u.pathname === "/api/services/script/weather" && u.search.includes("return_response")) return Response.json({ changed_states: [], service_response: { now: "cloudy", high: 7 } });
    if (u.pathname.startsWith("/api/services/")) {
      const body = await req.json() as any; calls.push({ path: u.pathname, body });
      if (u.pathname === "/api/services/light/turn_on" && states[body.entity_id]) states[body.entity_id].state = "on";
      return Response.json([]);
    }
    return new Response("?", { status: 404 });
  } });
});
afterAll(() => ha.stop());

let app: App;
beforeEach(async () => {
  calls.length = 0; notificationLog.length = 0;
  app = await createApp({ db: ":memory:", demo: true });
  app.settings.set("modules.enabled", [...app.settings.enabledModules(), "home-assistant"]);
  app.settings.set("modules.home-assistant", { url: `http://localhost:${ha.port}`, token: "t" });
});
afterEach(() => app.db.close());

describe("home assistant tools", () => {
  test("ha_find matches Czech names and areas without accents", async () => {
    const r: any = await app.registry.runTool("ha_find", { query: "kuchyn" }, { user: null, channel: "t", sessionId: "s", lang: "cs" });
    expect(r.entities.map((e: any) => e.entity_id)).toEqual(["light.kitchen"]);
    const byArea: any = await app.registry.runTool("ha_find", { area: "pracovna" }, { user: null, channel: "t", sessionId: "s", lang: "cs" });
    expect(byArea.entities[0]).toMatchObject({ entity_id: "light.echo_ring", area: "Pracovna" });
  });
  test("ha_call obeys the allow list", async () => {
    const ok: any = await app.registry.runTool("ha_call", { domain: "light", service: "turn_on", entity_id: "light.kitchen" }, { user: null, channel: "t", sessionId: "s", lang: "en" });
    expect(ok).toEqual({ ok: true, entity_id: "light.kitchen", state: "on" });
    await expect(app.registry.runTool("ha_call", { domain: "lock", service: "unlock", entity_id: "lock.front" }, { user: null, channel: "t", sessionId: "s", lang: "en" })).rejects.toThrow("isn't allowed");
  });
});

describe("info scripts", () => {
  test("ha_info runs only listed scripts and returns their response", async () => {
    app.settings.set("modules.home-assistant", { url: `http://localhost:${ha.port}`, token: "t", infoScripts: [{ entity: "script.weather", description: "forecast" }] });
    const r: any = await app.registry.runTool("ha_info", { script: "script.weather" }, { user: null, channel: "t", sessionId: "s", lang: "en" });
    expect(r).toEqual({ now: "cloudy", high: 7 });
    await expect(app.registry.runTool("ha_info", { script: "script.other" }, { user: null, channel: "t", sessionId: "s", lang: "en" })).rejects.toThrow("isn't one of");
  });
});

describe("notifications", () => {
  beforeEach(() => app.settings.set("modules.notifications", {
    ring: "light.echo_ring", satellite: "assist_satellite.echo", presence: { entity: "binary_sensor.office", state: "on" },
    away: { notify: "notify.mobile_app_watch", title: "Home" }, quietHours: [0, 0],
  }));

  test("show: ring colour + announcement when someone is in the room", async () => {
    const r: any = await notify("show", "dishwasher");
    expect(r.spoken).toBe("announced");
    expect(calls.map((c) => c.path)).toEqual(["/api/services/light/turn_on", "/api/services/assist_satellite/announce"]);
    expect(calls[0].body.rgb_color).toEqual([40, 90, 255]);
  });
  test("away: push instead; clear falls back to the previous colour, then off", async () => {
    states["binary_sensor.office"].state = "off";
    await notify("show", "washer");
    expect(calls.at(-1)).toMatchObject({ path: "/api/services/notify/mobile_app_watch", body: { message: "The washer is done.", title: "Home" } });
    expect((await notify("show", "message", "Message from Niky") as any).spoken).toBe("ring only");
    await notify("clear", "message");
    expect(calls.at(-1)!.body.rgb_color).toEqual([255, 170, 0]);
    await notify("clear", "all");
    expect(calls.at(-1)!.path).toBe("/api/services/light/turn_off");
    states["binary_sensor.office"].state = "on";
  });
  test("quiet hours keep it silent; remind lists only chores", async () => {
    app.settings.set("modules.notifications", { ...app.settings.get("modules.notifications", {}), quietHours: [0, 24] });
    expect((await notify("show", "dishwasher") as any).spoken).toBe("quiet");
    app.settings.set("modules.notifications", { ...app.settings.get("modules.notifications", {}), quietHours: [0, 0] });
    await notify("show", "message", "Ahoj", false);
    const r: any = await notify("remind", "");
    expect(r.spoken).toBe("announced");
    expect(calls.at(-1)!.body.message).toBe("Still waiting: The dishwasher is done.");
  });
  test("over HTTP with a channel key", async () => {
    const h = makeHandler(app);
    const k = createKey(app.db, "ha", "channel", { channel: "voice" });
    const r = await h(new Request("http://x/v1/notifications", { method: "POST", headers: { authorization: `Bearer ${k}` }, body: JSON.stringify({ kind: "washer", action: "show", announce: false }) }));
    expect(r.status).toBe(200);
    const g = await (await h(new Request("http://x/v1/notifications", { headers: { authorization: `Bearer ${k}` } }))).json() as any;
    expect(g.active.map((a: any) => a.kind)).toEqual(["washer"]);
  });
});

describe("announce", () => {
  test("plain and remark", async () => {
    const h = makeHandler(app);
    const k = createKey(app.db, "ha", "channel", { channel: "voice" });
    const post = (b: unknown) => h(new Request("http://x/v1/announce", { method: "POST", headers: { authorization: `Bearer ${k}` }, body: JSON.stringify(b) })).then((r) => r.json()) as Promise<any>;
    expect(await post({ event: "garage door opening", mode: "plain" })).toEqual({ text: "garage door opening", mode: "plain" });
    expect((await post({ event: "garage door opening" })).text).toBe("Garage door opening.");
  });
});

describe("notification triggers", () => {
  test("show and clear from HA state changes, ignoring restarts and waiting `for`", async () => {
    const { onStateChange, matches } = await import("../src/modules/notifications.ts");
    app.settings.set("modules.notifications", { ring: "light.echo_ring", quietHours: [0, 0], kinds: [
      { id: "susicka", name: "Sušička", color: [170, 0, 255], message: "Sušička dosušila.", chore: true, announce: false,
        show: [{ entity: "sensor.susicka_stav_prace", to: "finished" }], clear: [{ entity: "binary_sensor.susicka_vykon", to: "off", for: 0.05 }] },
    ] });
    expect(matches({ entity: "x", to: "on" }, "x", "unavailable", "on")).toBe(false); // HA restart
    onStateChange("sensor.susicka_stav_prace", "run", "finished");
    await Bun.sleep(30);
    expect(app.settings.get("notifications.active", [] as any[]).map((a: any) => a.kind)).toEqual(["susicka"]);
    onStateChange("binary_sensor.susicka_vykon", "on", "off");
    onStateChange("binary_sensor.susicka_vykon", "off", "on"); // back on before `for` ran out: cancelled
    await Bun.sleep(100);
    expect(app.settings.get("notifications.active", [] as any[]).length).toBe(1);
    onStateChange("binary_sensor.susicka_vykon", "on", "off");
    await Bun.sleep(100);
    expect(app.settings.get("notifications.active", [] as any[]).length).toBe(0);
  });
});

describe("vacuum rooms by voice", () => {
  test("names as said map to the rooms of the loaded floor", async () => {
    const { resolveRooms } = await import("../src/modules/house-map.ts");
    const house: any = { W: 10, H: 10, ROBOT: { vacuum: "vacuum.r", cleanable: { dole: ["living_room", "chodba_dole", "koupelna_pro_hosty"], nahore: ["office", "pokojicek", "bedroom", "koupelna", "chodba_nahore"] } },
      FLOORS: [
        { id: "dole", name: "Přízemí", rooms: [
          { id: "obyvak", name: "Obývák s kuchyní", robot: "Obývák", areas: ["living_room", "kitchen"] },
          { id: "chodba_dole", name: "Chodba", robot: "Chodba", areas: ["chodba_dole"] },
          { id: "wc", name: "Koupelna pro hosty", robot: "Koupelna", areas: ["koupelna_pro_hosty"] },
          { id: "garaz", name: "Garáž", areas: ["garage"] }] },
        { id: "nahore", name: "Patro", rooms: [
          { id: "elenka", name: "Elenka", robot: "Elenka", areas: ["pokojicek"] },
          { id: "chodba_nahore", name: "Chodba", robot: "Chodba", areas: ["chodba_nahore"] },
          { id: "koupelna", name: "Koupelna", areas: ["koupelna"] },
          { id: "loznice", name: "Ložnice", robot: "Hlavní ložnice", areas: ["bedroom"] },
          { id: "pracovna", name: "Pracovna", areas: ["office"] }] }] };
    const down = resolveRooms(house, "Přízemí", ["obyvaku", "chodbě", "koupelně"]);
    expect(down.areas.sort()).toEqual(["chodba_dole", "koupelna_pro_hosty", "living_room"]);
    const up = resolveRooms(house, "Patro", ["u Elenky", "na chodbě", "v ložnici"]);
    expect(up.areas.sort()).toEqual(["bedroom", "chodba_nahore", "pokojicek"]);
    const wrong = resolveRooms(house, "Patro", ["obývák", "pracovna"]);
    expect(wrong.elsewhere).toEqual([{ word: "obývák", floor: "Přízemí" }]);
    expect(wrong.areas).toEqual(["office"]);
    expect(resolveRooms(house, "Přízemí", ["garáž"]).unknown).toEqual(["garáž"]);
    expect(resolveRooms(house, "Přízemí", ["kouplene"]).areas).toEqual(["koupelna_pro_hosty"]);
    expect(resolveRooms(house, "Patro", ["kouplene"]).areas).toEqual(["koupelna"]);
  });
});
