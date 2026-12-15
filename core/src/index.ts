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

const handler = makeHandler(app, { adminKey: process.env.TD_ADMIN_KEY });
/** A module that serves this request's hostname (hostApp), if any */
function hostAppFor(req: Request) {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0];
  for (const m of app.registry.enabled()) if (m.hostApp && m.hostApp.hosts(app.registry.config(m)).includes(host)) return m;
  return null;
}
const server = Bun.serve({
  port, hostname: process.env.TD_HOST ?? "0.0.0.0",
  async fetch(req, srv) {
    const m = hostAppFor(req);
    if (m) {
      const secret = process.env.TD_PROXY_SECRET;
      if (!secret || req.headers.get("x-td-proxy") !== secret) return new Response("forbidden", { status: 403 });
      return (await m.hostApp!.fetch(req, srv)) as Response;
    }
    return handler(req);
  },
  websocket: {
    open(ws) { (ws.data as any)?.app?.hostApp?.websocket?.open?.(ws); },
    close(ws) { (ws.data as any)?.app?.hostApp?.websocket?.close?.(ws); },
    message(ws, msg) { (ws.data as any)?.app?.hostApp?.websocket?.message?.(ws, msg); },
  },
});
console.log(`Ten druhý ${VERSION} on http://${server.hostname}:${server.port}  ·  modules: ${app.registry.enabled().map((m) => m.id).join(", ")}${app.plugins.length ? `  ·  plugins: ${app.plugins.join(", ")}` : ""}`);

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, async () => {
  server.stop();
  await Promise.allSettled([...app.engine.background]);
  app.db.close();
  process.exit(0);
});
