import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";

// Every script of the web apps must at least parse (they have no build step to catch it)
test("admin and map scripts parse", () => {
  const t = new Bun.Transpiler({ loader: "js" });
  for (const dir of ["admin", "map"]) {
    for (const f of readdirSync(new URL(`../web/${dir}/`, import.meta.url)).filter((x) => x.endsWith(".js"))) {
      const code = require("node:fs").readFileSync(new URL(`../web/${dir}/${f}`, import.meta.url), "utf8");
      expect(() => t.transformSync(code), `${dir}/${f}`).not.toThrow();
    }
  }
});

test("Czech texts load and cover the navigation", async () => {
  // @ts-ignore: plain JS module of the admin UI
  const { CS } = await import("../web/admin/i18n.js");
  for (const k of ["Overview", "Modules", "Docs", "Agents", "Routing rules"]) expect(CS[k]).toBeTruthy();
});
