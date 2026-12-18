// Home Assistant: find devices, read states, call services, within an allow list.
// Other modules (notifications, house map) use the same client through haClient().
import type { Module, Tool } from "../types.ts";
import { fold } from "../text.ts";

export interface HaState { entity_id: string; state: string; attributes: Record<string, any>; last_changed?: string }

export class HaClient {
  private areaCache: { at: number; byEntity: Map<string, string>; names: Map<string, string> } | null = null;
  constructor(private url: string, private token: string) {}

  private async req(method: string, path: string, body?: unknown) {
    const r = await fetch(`${this.url.replace(/\/$/, "")}${path}`, {
      method, headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`Home Assistant ${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }

  states(): Promise<HaState[]> { return this.req("GET", "/api/states"); }
  req2(path: string) { return this.req("GET", path); }
  state(id: string): Promise<HaState> { return this.req("GET", `/api/states/${encodeURIComponent(id)}`); }
  call(domain: string, service: string, data: Record<string, unknown>) { return this.req("POST", `/api/services/${domain}/${service}`, data); }
  /** A service that returns data (scripts with a response, weather.get_forecasts, calendar.get_events) */
  async callWithResponse(domain: string, service: string, data: Record<string, unknown>) {
    const r = await this.req("POST", `/api/services/${domain}/${service}?return_response`, data);
    return r?.service_response ?? r;
  }

  /** entity → area name, from HA's template API (cached 5 minutes) */
  async areas(): Promise<{ byEntity: Map<string, string>; names: Map<string, string> }> {
    if (this.areaCache && Date.now() - this.areaCache.at < 300_000) return this.areaCache;
    const tpl = "{% set ns = namespace(out=[]) %}{% for a in areas() %}{% set ns.out = ns.out + [[a, area_name(a), area_entities(a) + (area_devices(a) | map('device_entities') | sum(start=[]))]] %}{% endfor %}{{ ns.out | tojson }}";
    const r = await fetch(`${this.url.replace(/\/$/, "")}/api/template`, {
      method: "POST", headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ template: tpl }), signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`Home Assistant areas: HTTP ${r.status}`);
    const rows = JSON.parse(await r.text()) as [string, string, string[]][];
    const byEntity = new Map<string, string>(), names = new Map<string, string>();
    for (const [id, name, ents] of rows) { names.set(id, name); for (const e of ents) byEntity.set(e, name); }
    this.areaCache = { at: Date.now(), byEntity, names };
    return this.areaCache;
  }
}

/** Live state changes from Home Assistant (one WebSocket, reconnects by itself). Returns a function that stops it. */
export function haStateStream(config: Record<string, unknown>, onChange: (entity: string, oldState: string | null, newState: string | null) => void): () => void {
  const url = String(config.url ?? ""), token = String(config.token ?? "");
  if (!url || !token) return () => {};
  let ws: WebSocket | null = null, stopped = false, backoff = 1000;
  const connect = () => {
    if (stopped) return;
    ws = new WebSocket(url.replace(/^http/, "ws").replace(/\/$/, "") + "/api/websocket");
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "auth_required") ws!.send(JSON.stringify({ type: "auth", access_token: token }));
      else if (m.type === "auth_ok") { backoff = 1000; ws!.send(JSON.stringify({ id: 1, type: "subscribe_events", event_type: "state_changed" })); }
      else if (m.type === "event" && m.event?.event_type === "state_changed") {
        const d = m.event.data;
        onChange(d.entity_id, d.old_state?.state ?? null, d.new_state?.state ?? null);
      }
    };
    ws.onclose = () => { if (!stopped) setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 30_000); };
    ws.onerror = () => {};
  };
  connect();
  return () => { stopped = true; ws?.close(); };
}

/** Create a calendar event through Home Assistant (calendar.create_event); used by calendar_add and other modules */
export async function addCalendarEvent(config: Record<string, unknown>, e: { title: string; start: string; end?: string; description?: string; location?: string; calendar?: string }) {
  const cal = e.calendar || String(config.defaultCalendar || "");
  if (!cal) throw new Error("no calendar set (Home Assistant module → Calendar for new events)");
  const allowedCals = [String(config.defaultCalendar || ""), ...((config.writableCalendars as string[] | undefined) ?? [])].filter(Boolean);
  if (!allowedCals.includes(cal)) throw new Error(`${cal} isn't a calendar agents may add to`);
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(e.start);
  const data: Record<string, unknown> = { entity_id: cal, summary: e.title };
  if (allDay) {
    const endDay = e.end && /^\d{4}-\d{2}-\d{2}$/.test(e.end) ? e.end : e.start;
    const next = new Date(`${endDay}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    Object.assign(data, { start_date: e.start, end_date: next.toISOString().slice(0, 10) }); // HA's end date is exclusive
  } else {
    const start = new Date(e.start);
    if (isNaN(start.getTime())) throw new Error("start must be an ISO date or date-time");
    const end = e.end ? new Date(e.end) : new Date(start.getTime() + 3600e3);
    const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 19);
    Object.assign(data, { start_date_time: /[zZ]|[+-]\d{2}:?\d{2}$/.test(e.start) ? e.start : local(start), end_date_time: e.end && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(e.end) ? e.end : local(end) });
    if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(e.start)) data.start_date_time = e.start;
  }
  if (e.description) data.description = e.description;
  if (e.location) data.location = e.location;
  await haClient(config).call("calendar", "create_event", data);
  return { added: true, calendar: cal, title: e.title, start: e.start, allDay };
}

/** One call over Home Assistant's WebSocket API (for commands REST doesn't have, like deleting a calendar event) */
export function haWsCall(config: Record<string, unknown>, msg: Record<string, unknown>): Promise<any> {
  const url = String(config.url ?? "").replace(/^http/, "ws").replace(/\/$/, "") + "/api/websocket";
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => { ws.close(); reject(new Error("Home Assistant didn't answer")); }, 15_000);
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "auth_required") ws.send(JSON.stringify({ type: "auth", access_token: config.token }));
      else if (m.type === "auth_invalid") { clearTimeout(t); ws.close(); reject(new Error("Home Assistant token rejected")); }
      else if (m.type === "auth_ok") ws.send(JSON.stringify({ id: 1, ...msg }));
      else if (m.id === 1) { clearTimeout(t); ws.close(); m.success ? resolve(m.result) : reject(new Error(m.error?.message ?? "failed")); }
    };
    ws.onerror = () => { clearTimeout(t); reject(new Error("can't reach Home Assistant")); };
  });
}

/** Delete events on one day whose title starts with the given text; returns how many */
export async function deleteCalendarEvents(config: Record<string, unknown>, calendar: string, day: string, titleStart: string) {
  const next = new Date(`${day}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const evs = await haClient(config).req2(`/api/calendars/${calendar}?start=${day}T00:00:00&end=${next.toISOString().slice(0, 10)}T00:00:00`) as any[];
  let n = 0;
  for (const e of evs ?? []) if (String(e.summary ?? "").startsWith(titleStart) && e.uid) { await haWsCall(config, { type: "calendar/event/delete", entity_id: calendar, uid: e.uid }); n++; }
  return n;
}

const clients = new Map<string, HaClient>();
export function haClient(config: Record<string, unknown>): HaClient {
  const url = String(config.url ?? ""), token = String(config.token ?? "");
  if (!url || !token) throw new Error("Home Assistant isn't configured (url and token)");
  const k = `${url}|${token}`;
  if (!clients.has(k)) clients.set(k, new HaClient(url, token));
  return clients.get(k)!;
}

const list = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];

export function allowed(config: Record<string, unknown>, entityId: string): boolean {
  const domain = entityId.split(".")[0];
  const deny = list(config.denyEntities), allow = list(config.allowEntities), domains = list(config.domains);
  if (deny.includes(entityId)) return false;
  if (allow.length) return allow.includes(entityId);
  return domains.includes(domain);
}

const brief = (s: HaState, area?: string) => ({
  entity_id: s.entity_id, name: s.attributes.friendly_name ?? s.entity_id, state: s.state, ...(area ? { area } : {}),
  ...(s.attributes.unit_of_measurement ? { unit: s.attributes.unit_of_measurement } : {}),
});

const homeAssistant: Module = {
  id: "home-assistant",
  name: "Home Assistant",
  description: "Control and read your Home Assistant: find devices by name, room or type, read states, call services. Only domains and entities you allow.",
  category: "home",
  help: 'Connects to your Home Assistant with a long-lived access token. Agents can then find devices by name or room, read their state and call services, but only in the domains you allow. `infoScripts` lets them ask HA scripts that return data (weather, calendars, house status). The notifications module and the house map use the same connection.',
  docs: "home-assistant.md",
  settings: {
    url: { label: "Home Assistant URL", type: "string", env: "HA_URL", default: "", required: true, help: "e.g. http://homeassistant.local:8123" },
    token: { label: "Long-lived access token", type: "string", secret: true, env: "HA_TOKEN", required: true, help: "In Home Assistant: your profile → Security → Long-lived access tokens → Create token." },
    domains: { label: "Domains the agents may control", type: "json", default: ["light", "switch", "cover", "fan", "media_player", "vacuum", "scene", "script", "climate", "input_boolean"] },
    allowEntities: { label: "Only these entities (empty = all in the allowed domains)", type: "json", default: [] },
    denyEntities: { label: "Never these entities", type: "json", default: [] },
    defaultCalendar: { label: "Calendar for new events", type: "string", default: "", help: "e.g. calendar.family. calendar_add writes here unless another allowed calendar is named." },
    writableCalendars: { label: "Other calendars agents may add to", type: "json", default: [] },
    infoScripts: { label: "Scripts that answer questions (read-only): [{\"entity\": \"script.weather\", \"description\": \"…\"}]", type: "json", default: [], help: "Add \"announce\": true (and \"variables\") to give a script's answer to announcements as house facts." },
  },
  tools: (config): Tool[] => [
    ...(config.defaultCalendar ? [{
      name: "calendar_add",
      description: `Add an event to the family calendar (${config.defaultCalendar}${(config.writableCalendars as string[] | undefined)?.length ? `, or one of: ${(config.writableCalendars as string[]).join(", ")}` : ""}). Times are local ISO date-times (2026-12-18T16:30:00) or, for all-day events, dates (2026-12-18).`,
      kind: "write" as const,
      parameters: { type: "object", properties: {
        title: { type: "string", description: "what it is, short" },
        start: { type: "string", description: "ISO date-time, or a date for all-day" },
        end: { type: "string", description: "optional; default one hour later, or the same day for all-day" },
        description: { type: "string" }, location: { type: "string" },
        calendar: { type: "string", description: "optional calendar entity, default the family calendar" },
      }, required: ["title", "start"] },
      async run(args: Record<string, unknown>) { return addCalendarEvent(config, args as any); },
    }] : []),
    ...((config.infoScripts as { entity: string; description?: string }[] | undefined)?.length ? [{
      name: "ha_info",
      description: "Ask Home Assistant for information through one of these read-only scripts (pass their fields in variables): "
        + (config.infoScripts as { entity: string; description?: string }[]).map((x) => `${x.entity}: ${x.description ?? ""}`).join(" | "),
      kind: "read" as const,
      parameters: { type: "object", properties: {
        script: { type: "string", enum: (config.infoScripts as { entity: string }[]).map((x) => x.entity) },
        variables: { type: "object", description: "the script's fields, e.g. {start_in_days: 0, days: 1}" },
      }, required: ["script"] },
      async run(args: Record<string, unknown>) {
        const list = (config.infoScripts as { entity: string }[]).map((x) => x.entity);
        const entity = String(args.script);
        if (!list.includes(entity)) throw new Error(`${entity} isn't one of the info scripts`);
        return haClient(config).callWithResponse("script", entity.replace(/^script\./, ""), (args.variables as Record<string, unknown>) ?? {});
      },
    }] : []),
    {
      name: "ha_find",
      description: "Find Home Assistant entities by name, room (area) and/or domain, with their current state. Use before controlling or reporting on something.",
      kind: "read",
      parameters: { type: "object", properties: {
        query: { type: "string", description: "words from the name, e.g. 'kitchen light' or 'pračka'" },
        area: { type: "string", description: "room/area name" },
        domain: { type: "string", description: "e.g. light, sensor, cover, media_player" },
      } },
      async run(args) {
        const ha = haClient(config);
        const [states, areas] = await Promise.all([ha.states(), ha.areas().catch(() => ({ byEntity: new Map<string, string>(), names: new Map() }))]);
        const q = fold(String(args.query ?? "")).split(" ").filter(Boolean);
        const area = args.area ? fold(String(args.area)) : "";
        const out = states.filter((s) => {
          if (args.domain && !s.entity_id.startsWith(`${args.domain}.`)) return false;
          const a = areas.byEntity.get(s.entity_id) ?? "";
          if (area && !fold(a).includes(area)) return false;
          const hay = fold(`${s.entity_id.replace(/[._]/g, " ")} ${s.attributes.friendly_name ?? ""} ${a}`);
          return q.every((w) => hay.includes(w.length > 4 ? w.slice(0, -1) : w));
        }).slice(0, 40).map((s) => brief(s, areas.byEntity.get(s.entity_id)));
        return { count: out.length, entities: out };
      },
    },
    {
      name: "ha_state",
      description: "The full state and attributes of one Home Assistant entity.",
      kind: "read",
      parameters: { type: "object", properties: { entity_id: { type: "string" } }, required: ["entity_id"] },
      async run(args) {
        const s = await haClient(config).state(String(args.entity_id));
        const { entity_picture: _p, ...attributes } = s.attributes;
        return { ...brief(s), attributes, last_changed: s.last_changed };
      },
    },
    {
      name: "ha_call",
      description: "Call a Home Assistant service on one entity, e.g. domain light, service turn_on, entity_id light.kitchen, data {brightness_pct: 50}. Only allowed entities.",
      kind: "write",
      parameters: { type: "object", properties: {
        domain: { type: "string" }, service: { type: "string" }, entity_id: { type: "string" },
        data: { type: "object", description: "extra service data" },
      }, required: ["domain", "service", "entity_id"] },
      async run(args) {
        const entity = String(args.entity_id);
        if (!allowed(config, entity)) throw new Error(`${entity} isn't allowed`);
        if (String(args.domain) !== entity.split(".")[0] && !["homeassistant"].includes(String(args.domain))) throw new Error("the service domain must match the entity");
        const data = { ...(typeof args.data === "object" && args.data ? args.data as object : {}), entity_id: entity };
        if (entity.startsWith("script.") && String(args.domain) === "script") {
          const id = entity.slice(7);
          const response = await haClient(config).callWithResponse("script", id, (data as any).variables ?? {});
          return { ok: true, entity_id: entity, response };
        }
        await haClient(config).call(String(args.domain), String(args.service), data);
        const after = await haClient(config).state(entity).catch(() => null);
        return { ok: true, entity_id: entity, state: after?.state };
      },
    },
  ],
  routes: [{
    // for entity pickers in the admin: every entity (or of some domains) with its name and state
    method: "GET", path: "/entities", auth: "admin", async handle(req, ctx) {
      const domains = (new URL(req.url).searchParams.get("domains") ?? "").split(",").filter(Boolean);
      const states = await haClient(ctx.config).states();
      return Response.json(states.filter((s) => !domains.length || domains.includes(s.entity_id.split(".")[0]))
        .map((s) => ({ entity_id: s.entity_id, name: s.attributes.friendly_name ?? s.entity_id, state: s.state }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), "cs")));
    },
  }],
};

export default homeAssistant;
