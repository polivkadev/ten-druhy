import { afterEach, beforeEach, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";
import { merge } from "../src/modules/packages.ts";
import { parseMenu } from "../src/modules/school-lunch.ts";
import { runCheck } from "../src/modules/homelab.ts";
import { addCalendarEvent } from "../src/modules/home-assistant.ts";

let app: App;
beforeEach(async () => { app = await createApp({ db: ":memory:", demo: true, plugins: "/nonexistent" }); });
afterEach(() => app.db.close());

test("packages: each reading replaces the list; matches keep what was already done, duplicates fold", () => {
  const a = merge([], [{ shop: "Alza", what: "kabel", carrier: "Alzabox", tracking: "AB 123", status: "shipped", expected: "2026-12-18" }], "2026-12-16T10:00:00Z");
  a[0].calendarDay = "2026-12-18";
  const b = merge(a, [{ shop: "Alza", tracking: "AB123", status: "ready_for_pickup", pickupPlace: "Alzabox Hlavní", expected: "2026-12-18" } as any], "2026-12-17T10:00:00Z");
  expect(b).toHaveLength(1);
  expect(b[0]).toMatchObject({ shop: "Alza", status: "ready_for_pickup", pickupPlace: "Alzabox Hlavní", calendarDay: "2026-12-18" });
  // no tracking number: the same shop with overlapping contents is the same package, even described differently
  const c = merge([{ key: "x", shop: "bonprix", what: "mikinové šaty, kabát", status: "shipped", updated: "", pickupNotified: true }],
    [{ shop: "bonprix", what: "Mikinové šaty oversize, prošívaný kabát", status: "shipped" }, { shop: "bonprix", what: "mikinové šaty", status: "shipped" }] as any);
  expect(c).toHaveLength(1);
  expect(c[0].pickupNotified).toBe(true);
});

test("school lunch: Strava.cz tables become days with meals", () => {
  const days = parseMenu({ table0: [
    { datum: "16.12.2026", druh_popis: "Polévka", nazev: "Hovězí vývar", pocet: 0, alergeny: "1,9" },
    { datum: "16.12.2026", druh_popis: "Oběd 1", nazev: "Svíčková", pocet: 1, alergeny: "1,3,7" },
    { datum: "17.12.2026", druh_popis: "Oběd 1", nazev: "", pocet: 0, alergeny: "" },
  ], uzivatel: {} });
  expect(days).toEqual([{ date: "2026-12-16", meals: [
    { type: "Polévka", name: "Hovězí vývar", ordered: false, allergens: "1,9" },
    { type: "Oběd 1", name: "Svíčková", ordered: true, allergens: "1,3,7" }] }]);
});

test("homelab: http, tcp and disk checks", async () => {
  const srv = Bun.serve({ port: 0, fetch: (r) => new URL(r.url).pathname === "/ok" ? new Response("all good") : new Response("no", { status: 503 }) });
  expect((await runCheck({ name: "web", type: "http", url: `http://127.0.0.1:${srv.port}/ok`, contains: "good" })).ok).toBe(true);
  expect((await runCheck({ name: "web", type: "http", url: `http://127.0.0.1:${srv.port}/bad` })).detail).toBe("HTTP 503");
  expect((await runCheck({ name: "port", type: "tcp", host: "127.0.0.1", port: srv.port })).ok).toBe(true);
  srv.stop(true);
  expect((await runCheck({ name: "port", type: "tcp", host: "127.0.0.1", port: srv.port })).ok).toBe(false);
  const d = await runCheck({ name: "disk", type: "disk", path: "/", maxPercent: 100 });
  expect(d.ok).toBe(true); expect(d.detail).toMatch(/% full/);
});

test("calendar_add: all-day and timed events through Home Assistant, only to allowed calendars", async () => {
  const calls: any[] = [];
  const ha = Bun.serve({ port: 0, async fetch(r) { calls.push({ path: new URL(r.url).pathname, body: await r.json() }); return Response.json([]); } });
  const cfg = { url: `http://127.0.0.1:${ha.port}`, token: "t", defaultCalendar: "calendar.family" };
  await addCalendarEvent(cfg, { title: "📦 Alza", start: "2026-12-18" });
  await addCalendarEvent(cfg, { title: "Gymnastika", start: "2026-12-19T16:30:00" });
  expect(calls[0]).toEqual({ path: "/api/services/calendar/create_event", body: { entity_id: "calendar.family", summary: "📦 Alza", start_date: "2026-12-18", end_date: "2026-12-19" } });
  expect(calls[1].body).toMatchObject({ summary: "Gymnastika", start_date_time: "2026-12-19T16:30:00", end_date_time: "2026-12-19T17:30:00" });
  await expect(addCalendarEvent(cfg, { title: "x", start: "2026-12-18", calendar: "calendar.work" })).rejects.toThrow("isn't a calendar");
  ha.stop(true);
});

test("packages: past pickups and old expected days count as done", async () => {
  const { isPast } = await import("../src/modules/packages.ts");
  const base = { key: "k", updated: "2026-12-16T00:00:00Z" };
  expect(isPast({ ...base, status: "ready_for_pickup", pickupUntil: "2026-12-11" }, "2026-12-16")).toBe(true);
  expect(isPast({ ...base, status: "ready_for_pickup", pickupUntil: "2026-12-18" }, "2026-12-16")).toBe(false);
  expect(isPast({ ...base, status: "shipped", expected: "2026-12-12" }, "2026-12-16")).toBe(true);
  expect(isPast({ ...base, status: "shipped", expected: "2026-12-15" }, "2026-12-16")).toBe(false);
});

test("packages: marked picked up by hand stays done in later readings", async () => {
  const { merge } = await import("../src/modules/packages.ts");
  const done = [{ shop: "bonprix", what: "mikinové šaty, kabát", at: new Date().toISOString() }];
  const list = merge([], [{ shop: "bonprix", what: "Mikinové šaty, prošívaný kabát", status: "shipped", tracking: "" }, { shop: "Alza.cz", what: "Hitster", status: "shipped" }] as any, undefined, done);
  expect(list.find((p) => p.shop === "bonprix")).toMatchObject({ status: "delivered", pickedUpByHand: true });
  expect(list.find((p) => p.shop === "Alza.cz")!.status).toBe("shipped");
});
