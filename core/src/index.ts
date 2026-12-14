// Starts the API server.  TD_DB, TD_PORT, TD_PLUGINS_DIR, TD_ADMIN_KEY, TD_DEMO=1
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createApp, VERSION } from "./app.ts";
import { createKey, keyCount } from "./auth.ts";
import { makeHandler } from "./server.ts";

const app = await createApp({ demo: process.env.TD_DEMO === "1" });
const port = Number(process.env.TD_PORT ?? 8787);
const dbPath = process.env.TD_DB ?? "data/ten-druhy.db";

// First start without TD_ADMIN_KEY: create an admin key, print it once, keep a copy next to the database (mode 600)
if (!process.env.TD_ADMIN_KEY && keyCount(app.db) === 0) {
  const key = createKey(app.db, "first admin", "admin");
  const file = join(dirname(dbPath), "admin-key.txt");
  writeFileSync(file, key + "\n", { mode: 0o600 });
  console.log(`\nAdmin API key (also in ${file}):\n  ${key}\n`);
}

const server = Bun.serve({ port, hostname: process.env.TD_HOST ?? "0.0.0.0", fetch: makeHandler(app, { adminKey: process.env.TD_ADMIN_KEY }) });
console.log(`Ten druhý ${VERSION} on http://${server.hostname}:${server.port}  ·  modules: ${app.registry.enabled().map((m) => m.id).join(", ")}${app.plugins.length ? `  ·  plugins: ${app.plugins.join(", ")}` : ""}`);

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, async () => {
  server.stop();
  await Promise.allSettled([...app.engine.background]);
  app.db.close();
  process.exit(0);
});
