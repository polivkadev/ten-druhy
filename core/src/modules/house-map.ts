// The house map: floors with an uploaded plan image, rooms drawn as polygons (linked to Home Assistant
// areas), and devices placed on the plan. Only devices on the map can be controlled from it.
// State comes from Home Assistant, or from the demo house (entities "demo:<room>").
// The web app is at /map/; skins are chosen per host (e.g. a parchment look for one domain).
import { mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { App } from "../app.ts";
import type { Module, RouteContext } from "../types.ts";
import { haClient } from "./home-assistant.ts";

let app: App | null = null;
let metaCache: { at: number; data: { night: boolean; events: string[] } } | null = null;

export interface Device {
  id: string; entity: string; x: number; y: number; kind: "light" | "switch" | "cover" | "sensor" | "media" | "vacuum" | "climate" | "appliance"; label?: string;
  /** more entities shown in the device's card (phase, progress, finish time, temperatures…) */
  extra?: string[];
  /** ask before an action (e.g. the garage door) */
  confirm?: boolean;
  /** an HA image entity shown in the card (e.g. the robot vacuum's floor map) */
  image?: string;
}
export interface Room { id: string; name: string; area?: string; polygon: [number, number][] }
export interface Floor { id: string; name: string; image?: string | null; width: number; height: number; rooms: Room[]; devices: Device[] }
export interface House { floors: Floor[] }

const json = (b: unknown, status = 200) => Response.json(b, { status });
const house = (): House => app!.settings.get("house", { floors: [] } as House);
const haOn = () => app!.settings.enabledModules().includes("home-assistant");
const ha = () => haClient(app!.registry.config(app!.registry.get("home-assistant")!));
const imageDir = () => join(dirname(process.env.TD_DB ?? "data/ten-druhy.db"), "house");

export function validateHouse(h: unknown): House {
  const fail = (m: string) => { throw new Error(m); };
  if (!h || typeof h !== "object" || !Array.isArray((h as House).floors)) fail("house needs floors");
  const ids = new Set<string>();
  for (const f of (h as House).floors) {
    if (!f.id || !f.name || !(f.width > 0) || !(f.height > 0)) fail("each floor needs id, name, width, height");
    for (const r of f.rooms ?? []) if (!r.id || !Array.isArray(r.polygon) || r.polygon.length < 3) fail(`room ${r.id ?? "?"} needs at least 3 points`);
    for (const d of f.devices ?? []) {
      if (!d.id || !d.entity || typeof d.x !== "number" || typeof d.y !== "number") fail("each device needs id, entity, x, y");
      if (ids.has(d.id)) fail(`device id ${d.id} used twice`);
      ids.add(d.id);
    }
  }
  return h as House;
}

const allDevices = () => house().floors.flatMap((f) => f.devices.map((d) => ({ ...d, floor: f.id })));

/** Current state of every device on the map */
async function states(): Promise<Record<string, Record<string, unknown>>> {
  const out: Record<string, Record<string, unknown>> = {};
  const devices = allDevices();
  const demo = devices.filter((d) => d.entity.startsWith("demo:"));
  if (demo.length) {
    const status = await app!.registry.runTool("house_status", {}, { user: null, channel: "map", sessionId: "map", lang: "en" }).catch(() => null) as any;
    for (const d of demo) {
      const r = status?.rooms?.find((x: any) => x.room === d.entity.slice(5));
      out[d.id] = r ? { state: r.light, on: r.light === "on", temperature: r.temperature } : { state: "unavailable" };
    }
  }
  const real = devices.filter((d) => !d.entity.startsWith("demo:"));
  if (real.length && haOn()) {
    const all = await ha().states().catch(() => []);
    const by = new Map(all.map((s) => [s.entity_id, s]));
    for (const d of real) {
      const s = by.get(d.entity);
      if (!s) { out[d.id] = { state: "unavailable" }; continue; }
      const extras = (d.extra ?? []).map((e) => by.get(e)).filter(Boolean).map((x) => ({
        entity: x!.entity_id, name: x!.attributes.friendly_name ?? x!.entity_id, state: x!.state, ...(x!.attributes.unit_of_measurement ? { unit: x!.attributes.unit_of_measurement } : {}),
      }));
      out[d.id] = {
        state: s.state, on: ["on", "open", "playing", "cleaning", "heat", "run", "running"].includes(String(s.state).toLowerCase()), name: s.attributes.friendly_name,
        ...(extras.length ? { extras } : {}),
        ...(s.attributes.brightness !== undefined ? { brightness: Math.round((s.attributes.brightness / 255) * 100) } : {}),
        ...(s.attributes.unit_of_measurement ? { unit: s.attributes.unit_of_measurement } : {}),
        ...(s.attributes.current_temperature !== undefined ? { temperature: s.attributes.current_temperature } : {}),
      };
    }
  }
  return out;
}

const SERVICES: Record<string, Record<string, [string, string]>> = {
  light: { toggle: ["light", "toggle"], on: ["light", "turn_on"], off: ["light", "turn_off"] },
  switch: { toggle: ["switch", "toggle"], on: ["switch", "turn_on"], off: ["switch", "turn_off"] },
  input_boolean: { toggle: ["input_boolean", "toggle"], on: ["input_boolean", "turn_on"], off: ["input_boolean", "turn_off"] },
  fan: { toggle: ["fan", "toggle"], on: ["fan", "turn_on"], off: ["fan", "turn_off"] },
  cover: { open: ["cover", "open_cover"], close: ["cover", "close_cover"], stop: ["cover", "stop_cover"], toggle: ["cover", "toggle"] },
  media_player: { toggle: ["media_player", "media_play_pause"], off: ["media_player", "turn_off"] },
  vacuum: { start: ["vacuum", "start"], stop: ["vacuum", "stop"], home: ["vacuum", "return_to_base"] },
};

async function act(deviceId: string, action: string, value?: number) {
  const d = allDevices().find((x) => x.id === deviceId);
  if (!d) throw new Error("that device isn't on the map");
  if (d.entity.startsWith("demo:")) {
    const cur = (await states())[d.id]?.on;
    const on = action === "toggle" ? !cur : action === "on";
    return app!.registry.runTool("set_light", { room: d.entity.slice(5), on }, { user: null, channel: "map", sessionId: "map", lang: "en" });
  }
  if (!haOn()) throw new Error("Home Assistant isn't enabled");
  const domain = d.entity.split(".")[0];
  if (action === "brightness" && domain === "light") {
    await ha().call("light", "turn_on", { entity_id: d.entity, brightness_pct: Math.max(1, Math.min(100, Math.round(Number(value) || 50))) });
    return { ok: true };
  }
  const svc = SERVICES[domain]?.[action];
  if (!svc) throw new Error(`can't ${action} a ${domain}`);
  await ha().call(svc[0], svc[1], { entity_id: d.entity });
  return { ok: true };
}

function skinFor(req: Request, config: Record<string, unknown>): string {
  const url = new URL(req.url);
  const asked = url.searchParams.get("skin");
  if (asked) return asked;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const byHost = (config.skinByHost ?? {}) as Record<string, string>;
  return byHost[host.split(":")[0]] ?? String(config.skin || "plain");
}

/** The sample house of the demo mode: one floor, the demo rooms, a lamp in each */
export const DEMO_HOUSE: House = {
  floors: [{
    id: "ground", name: "Ground floor", image: null, width: 1000, height: 640,
    rooms: [
      { id: "kitchen", name: "Kitchen", polygon: [[40, 40], [420, 40], [420, 300], [40, 300]] },
      { id: "living_room", name: "Living room", polygon: [[420, 40], [960, 40], [960, 360], [420, 360]] },
      { id: "office", name: "Office", polygon: [[40, 300], [420, 300], [420, 600], [40, 600]] },
      { id: "bedroom", name: "Bedroom", polygon: [[420, 360], [960, 360], [960, 600], [420, 600]] },
    ],
    devices: [
      { id: "lamp-kitchen", entity: "demo:kitchen", kind: "light", x: 230, y: 170, label: "Kitchen light" },
      { id: "lamp-living", entity: "demo:living_room", kind: "light", x: 690, y: 200, label: "Living room light" },
      { id: "lamp-office", entity: "demo:office", kind: "light", x: 230, y: 450, label: "Office light" },
      { id: "lamp-bedroom", entity: "demo:bedroom", kind: "light", x: 690, y: 480, label: "Bedroom light" },
    ],
  }],
};

async function readBody(req: Request) { try { return await req.json() as Record<string, unknown>; } catch { return null; } }

const houseMap: Module = {
  id: "house-map",
  name: "House map",
  description: "A live map of your home: upload a floor plan, draw rooms, place devices. View it, control what's on it, and ask the assistant about a room by text or voice. Skins per host.",
  settings: {
    skin: { label: "Default skin (plain, parchment)", type: "string", default: "plain" },
    skinByHost: { label: "Skin per host: {\"map.example.com\": \"parchment\"}", type: "json", default: {} },
    title: { label: "Title on the map", type: "string", default: "" },
    channel: { label: "Channel for questions asked on the map", type: "string", default: "map" },
    calendarScript: { label: "HA script that returns calendar events for the footer (optional)", type: "string", default: "" },
  },
  init(a) {
    app = a;
    if (!a.settings.get("house", null) && a.settings.enabledModules().includes("demo-house")) a.settings.set("house", DEMO_HOUSE);
  },
  routes: [
    {
      method: "GET", path: "/config", auth: "channel",
      handle: (req, ctx: RouteContext) => json({
        house: house(), skin: skinFor(req, ctx.config), title: ctx.config.title || "", channel: ctx.config.channel || "map",
        users: app!.settings.users().map(({ id, name }) => ({ id, name })),
        stt: app!.settings.enabledModules().includes("gemini"), canEdit: ctx.key?.role === "admin",
      }),
    },
    {
      method: "PUT", path: "/house", auth: "admin",
      async handle(req) {
        const b = await readBody(req);
        try { app!.settings.set("house", validateHouse(b)); } catch (e) { return json({ error: (e as Error).message }, 400); }
        return json({ ok: true });
      },
    },
    { method: "GET", path: "/state", auth: "channel", handle: async () => json(await states()) },
    {
      // night or day (sun.sun) and a calendar line (today, tomorrow) for the map's footer
      method: "GET", path: "/meta", auth: "channel",
      async handle(_req, ctx) {
        if (metaCache && Date.now() - metaCache.at < 300_000) return json(metaCache.data);
        let night = false, events: string[] = [];
        if (haOn()) {
          const sun = await ha().state("sun.sun").catch(() => null);
          night = sun?.state === "below_horizon";
          const script = ctx.config.calendarScript as string | undefined;
          if (script) {
            const r: any = await ha().callWithResponse("script", script.replace(/^script\./, ""), { start_in_days: 0, days: 2 }).catch(() => null);
            const list: any[] = r?.events ?? r?.udalosti ?? (Array.isArray(r) ? r : []);
            events = list.slice(0, 8).map((e) => `${e.start ? String(e.start).slice(11, 16).replace(/^$/, "") : ""} ${e.summary ?? e.nazev ?? e.title ?? ""}`.trim()).filter(Boolean);
          }
        } else {
          const h = new Date().getHours(); night = h < 7 || h >= 18;
        }
        metaCache = { at: Date.now(), data: { night, events } };
        return json(metaCache.data);
      },
    },
    {
      method: "POST", path: "/action", auth: "channel",
      async handle(req) {
        const b = await readBody(req);
        try { return json(await act(String(b?.device ?? ""), String(b?.action ?? "toggle"), typeof b?.value === "number" ? b.value : undefined)); }
        catch (e) { return json({ error: (e as Error).message }, 400); }
      },
    },
    {
      // a device's HA image (e.g. a vacuum's map), proxied so the browser needs no HA token
      method: "GET", path: "/devices/:id/image", auth: "channel",
      async handle(_req, ctx) {
        const d = allDevices().find((x) => x.id === ctx.params.id);
        if (!d?.image || !haOn()) return json({ error: "no image" }, 404);
        const c = app!.registry.config(app!.registry.get("home-assistant")!);
        const r = await fetch(`${String(c.url).replace(/\/$/, "")}/api/image_proxy/${encodeURIComponent(d.image)}`, { headers: { authorization: `Bearer ${c.token}` }, signal: AbortSignal.timeout(10_000) });
        if (!r.ok) return json({ error: `HA ${r.status}` }, 502);
        return new Response(r.body, { headers: { "content-type": r.headers.get("content-type") ?? "image/png", "cache-control": "no-store" } });
      },
    },
    {
      method: "PUT", path: "/floors/:id/image", auth: "admin",
      async handle(req, ctx) {
        const type = req.headers.get("content-type") ?? "";
        const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" }[type.split(";")[0]];
        if (!ext) return json({ error: "send a PNG, JPEG, WebP or SVG image" }, 400);
        const buf = await req.arrayBuffer();
        if (buf.byteLength > 15 * 1024 * 1024) return json({ error: "the image is larger than 15 MB" }, 413);
        const id = ctx.params.id.replace(/[^\w-]/g, "");
        mkdirSync(imageDir(), { recursive: true });
        await Bun.write(join(imageDir(), `${id}.${ext}`), buf);
        const h = house();
        const f = h.floors.find((x) => x.id === id);
        if (f) { f.image = `${id}.${ext}`; app!.settings.set("house", h); }
        return json({ ok: true, image: `${id}.${ext}` });
      },
    },
    {
      method: "GET", path: "/floors/:id/image", auth: "channel",
      async handle(_req, ctx) {
        const f = house().floors.find((x) => x.id === ctx.params.id);
        const file = f?.image ? join(imageDir(), f.image.replace(/[^\w.-]/g, "")) : "";
        if (!file || !existsSync(file)) return json({ error: "no image" }, 404);
        return new Response(Bun.file(file));
      },
    },
    {
      method: "GET", path: "/ha", auth: "admin",
      async handle() {
        if (!haOn()) return json({ areas: [], entities: [] });
        const [all, areas] = await Promise.all([ha().states(), ha().areas().catch(() => ({ byEntity: new Map<string, string>(), names: new Map<string, string>() }))]);
        return json({
          areas: [...new Set(areas.names.values())].sort(),
          entities: all.filter((s) => Object.keys(SERVICES).includes(s.entity_id.split(".")[0]) || s.entity_id.startsWith("sensor."))
            .map((s) => ({ entity_id: s.entity_id, name: s.attributes.friendly_name ?? s.entity_id, area: areas.byEntity.get(s.entity_id) ?? null })),
        });
      },
    },
  ],
};

export default houseMap;
