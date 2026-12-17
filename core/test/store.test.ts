import { afterEach, beforeEach, expect, test } from "bun:test";
import { createApp, type App } from "../src/app.ts";

let app: App;
beforeEach(async () => { app = await createApp({ db: ":memory:", demo: true, plugins: "/nonexistent" }); });
afterEach(() => app.db.close());

test("module store: records per module and collection, replace, prune, not in backups", async () => {
  const a = app.store("packages"), b = app.store("other");
  a.put("items", "x", { n: 1 }); a.put("items", "y", { n: 2 }); b.put("items", "x", { n: 9 });
  expect(a.get<any>("items", "x")).toEqual({ n: 1 });
  expect(b.get<any>("items", "x")).toEqual({ n: 9 });
  expect(a.count("items")).toBe(2);
  a.replace("items", [["z", { n: 3 }]]);
  expect(a.values("items")).toEqual([{ n: 3 }]);
  for (let i = 0; i < 5; i++) a.put("mail", String(i), i);
  a.prune("mail", { keep: 2 });
  expect(a.count("mail")).toBe(2);
  const profile = app.settings.exportProfile(new Set()) as any;
  expect(JSON.stringify(profile)).not.toContain("\"n\":3");
});

test("package data from settings moves into the store and out of settings", async () => {
  app.settings.set("packages.items", [{ key: "k1", shop: "bonprix", status: "shipped", updated: "2026-12-16T00:00:00Z" }]);
  app.settings.set("packages.mailCache", { "601": "mail text" });
  // the module's init migrates (it runs at every start)
  const mod = app.registry.get("packages")!;
  await mod.init!(app);
  expect(app.settings.get("packages.items", null)).toBe(null);
  expect(app.store("packages").values<any>("items")[0].shop).toBe("bonprix");
  expect(app.store("packages").get<string>("mail", "601")).toBe("mail text");
});
