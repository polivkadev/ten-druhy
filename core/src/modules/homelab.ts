// Homelab status: fixed, read-only checks (web addresses, ports, disk space, Docker containers, Home Assistant
// states) run every few minutes; "běží všechno?" answers from them, and when something breaks (twice in a row)
// or comes back, the people in alertTo get a WhatsApp message. It can't report its own server being down:
// that needs a watchdog somewhere else.
import { connect } from "node:net";
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

export interface Check {
  name: string;
  type: "http" | "tcp" | "disk" | "docker" | "ha";
  url?: string; contains?: string; status?: number[];          // http
  host?: string; port?: number;                                 // tcp
  path?: string; maxPercent?: number;                           // disk (on this server)
  containers?: string[];                                        // docker (on this server)
  entity?: string; ok?: string[]; maxAgeHours?: number;          // ha: state one of ok, or (a timestamp) not older than maxAgeHours
}
export interface Result { name: string; ok: boolean; detail: string; at: string }

let app: App | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let last: Result[] = [];
let lastRun = 0;
const fails = new Map<string, number>();

const run = async (argv: string[]) => {
  const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe" });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  if (code !== 0) throw new Error(`${argv[0]} exited ${code}`);
  return out;
};

export async function runCheck(c: Check): Promise<Result> {
  const at = new Date().toISOString();
  const res = (ok: boolean, detail: string) => ({ name: c.name, ok, detail, at });
  try {
    if (c.type === "http") {
      const t0 = Date.now();
      const r = await fetch(c.url!, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
      const good = c.status?.length ? c.status.includes(r.status) : r.status < 400;
      const body = c.contains ? await r.text() : "";
      if (!good) return res(false, `HTTP ${r.status}`);
      if (c.contains && !body.includes(c.contains)) return res(false, `doesn't contain "${c.contains}"`);
      return res(true, `HTTP ${r.status}, ${Date.now() - t0} ms`);
    }
    if (c.type === "tcp") {
      await new Promise<void>((ok, bad) => {
        const s = connect({ host: c.host!, port: c.port! });
        const t = setTimeout(() => { s.destroy(); bad(new Error("timeout")); }, 5000);
        s.once("connect", () => { clearTimeout(t); s.end(); ok(); });
        s.once("error", (e) => { clearTimeout(t); bad(e); });
      });
      return res(true, `port ${c.port} open`);
    }
    if (c.type === "disk") {
      const out = await run(["df", "-P", c.path || "/"]);
      const pct = Number(out.trim().split("\n").at(-1)!.split(/\s+/)[4]?.replace("%", ""));
      const max = c.maxPercent ?? 90;
      return res(pct <= max, `${pct} % full (limit ${max} %)`);
    }
    if (c.type === "docker") {
      const out = await run(["docker", "ps", "--format", "{{.Names}}\t{{.Status}}"]);
      const rows = new Map(out.trim().split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string]));
      const down = (c.containers ?? []).filter((n) => !rows.has(n) || /unhealthy|restarting/i.test(rows.get(n)!));
      return down.length ? res(false, `not running or unhealthy: ${down.join(", ")}`) : res(true, `${c.containers?.length ?? 0} containers up`);
    }
    if (c.type === "ha") {
      const m = app?.registry.get("home-assistant");
      if (!m) return res(false, "Home Assistant module isn't loaded");
      const { haClient } = await import("./home-assistant.ts");
      const st = await haClient(app!.registry.config(m)).state(c.entity!);
      if (c.maxAgeHours) {
        const t = Date.parse(st.state);
        if (isNaN(t)) return res(false, `${c.entity} = ${st.state} (not a time)`);
        const hours = (Date.now() - t) / 3600e3;
        return res(hours <= c.maxAgeHours, `${Math.round(hours)} h ago (limit ${c.maxAgeHours} h)`);
      }
      const ok = c.ok?.length ? c.ok.includes(st.state) : !["unavailable", "unknown", "off", "problem"].includes(st.state);
      return res(ok, `${c.entity} = ${st.state}`);
    }
    return res(false, `unknown check type ${c.type}`);
  } catch (e) { return res(false, (e as Error).message.slice(0, 160)); }
}

const cfg = () => app!.registry.config(app!.registry.get("homelab")!);

export async function runAll(alert = true) {
  const c = cfg();
  const checks = (c.checks ?? []) as Check[];
  const results = await Promise.all(checks.map(runCheck));
  const failAfter = Number(c.failAfter ?? 2);
  const changes: string[] = [];
  for (const r of results) {
    const before = fails.get(r.name) ?? 0;
    const now = r.ok ? 0 : before + 1;
    fails.set(r.name, now);
    if (!r.ok && now === failAfter) changes.push(`⚠️ ${r.name}: ${r.detail}`);
    if (r.ok && before >= failAfter) changes.push(`✅ ${r.name} zase běží`);
  }
  last = results; lastRun = Date.now();
  // remembered across restarts: a failure that started before a restart still alerts at the right time
  app!.store("homelab").put("state", "fails", Object.fromEntries(fails));
  app!.store("homelab").put("state", "last", { results, at: lastRun });
  if (alert && changes.length) {
    const to = ((c.alertTo ?? []) as string[]);
    const { messagePerson, whatsappReady } = await import("./whatsapp.ts");
    if (whatsappReady()) for (const p of to) await messagePerson(p, `Homelab:\n${changes.join("\n")}`).catch((e) => console.error("homelab alert:", (e as Error).message));
    else console.warn("homelab: WhatsApp isn't connected; alerts not sent:", changes.join(" | "));
  }
  return results;
}

const homelab: Module = {
  id: "homelab",
  name: "Homelab",
  description: "Checks your servers and services and messages you on WhatsApp when something breaks.",
  category: "tools",
  help: "Fixed, read-only checks of your servers and services: web addresses, open ports, disk space and Docker containers on this server, Home Assistant states (e.g. backups). They run every few minutes; \"běží všechno?\" answers from them, and when something fails twice in a row (or comes back) the people in alertTo get a WhatsApp message. It can't tell you when this server itself is down: for that you need a watchdog somewhere else.",
  settings: {
    checks: { label: "Checks", type: "json", default: [], help: "[{\"name\": \"Home Assistant\", \"type\": \"http\", \"url\": \"http://ha:8123\"}, {\"name\": \"NAS\", \"type\": \"tcp\", \"host\": \"nas\", \"port\": 22}, {\"name\": \"Disk /\", \"type\": \"disk\", \"path\": \"/\", \"maxPercent\": 90}, {\"name\": \"Containers\", \"type\": \"docker\", \"containers\": [\"jellyfin\"]}, {\"name\": \"Backup\", \"type\": \"ha\", \"entity\": \"sensor.backup_last_successful_automatic_backup\", \"maxAgeHours\": 30}]" },
    intervalMinutes: { label: "Check every … minutes", type: "number", default: 5 },
    failAfter: { label: "Alert after … failures in a row", type: "number", default: 2 },
    alertTo: { label: "Who gets alerts on WhatsApp (user ids)", type: "json", default: [] },
  },
  init(a) {
    app = a;
    const saved = a.store("homelab").get<Record<string, number>>("state", "fails");
    if (saved) for (const [k, v] of Object.entries(saved)) fails.set(k, v);
    const prev = a.store("homelab").get<{ results: Result[]; at: number }>("state", "last");
    if (prev) { last = prev.results; lastRun = prev.at; }
    if (timer || process.env.NODE_ENV === "test") return;
    const tick = () => { if (a.settings.enabledModules().includes("homelab") && Date.now() - lastRun >= Number(cfg().intervalMinutes ?? 5) * 60e3 - 5000) runAll().catch((e) => console.error("homelab:", e)); };
    timer = setInterval(tick, 60_000); (timer as any).unref?.();
    setTimeout(tick, 20_000);
  },
  tools: (): Tool[] => [{
    name: "homelab_status",
    description: "Is everything in the homelab running? Servers, services, disks, containers, backups: what's OK and what's broken, with details.",
    kind: "read",
    parameters: { type: "object", properties: { fresh: { type: "boolean", description: "run the checks now instead of using the last results" } } },
    async run(args) {
      const results = args.fresh || Date.now() - lastRun > 10 * 60e3 ? await runAll(false) : last;
      const broken = results.filter((r) => !r.ok);
      return { allOk: !broken.length, broken, ok: results.filter((r) => r.ok).map((r) => r.name), checkedAt: results[0]?.at ?? null };
    },
  }],
  routes: [{ method: "GET", path: "/status", auth: "admin", handle: async () => Response.json({ results: last.length ? last : await runAll(false), lastRun }) }],
};

export default homelab;
