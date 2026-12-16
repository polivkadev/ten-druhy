// School lunch from Strava.cz (the canteen system most Czech schools use): the menu by day, what's ordered and
// the allergens. Strava.cz has no official API; this uses the same calls as its web app (app.strava.cz/api),
// like the community library strava-cz-python. Canteen number, login and password are settings.
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

export interface Meal { type: string; name: string; ordered: boolean; allergens: string }
export interface MenuDay { date: string; meals: Meal[] }

let app: App | null = null;
let cache: { at: number; days: MenuDay[]; key: string } | null = null;
const BASE = "https://app.strava.cz";
const headers = { "content-type": "text/plain;charset=UTF-8", accept: "*/*", origin: BASE, referer: `${BASE}/en/prihlasit-se?jidelna`,
  "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36" };

async function post(path: string, body: unknown) {
  const r = await fetch(`${BASE}/api/${path}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Strava.cz ${path}: ${d.message ?? `HTTP ${r.status}`}`);
  return d;
}

/** "15.12.2026" → "2026-12-15" */
const iso = (d: string) => { const m = String(d).match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : String(d); };

export function parseMenu(data: Record<string, any>): MenuDay[] {
  const byDate = new Map<string, Meal[]>();
  for (const [k, rows] of Object.entries(data)) {
    if (!k.startsWith("table") || !Array.isArray(rows)) continue;
    for (const m of rows) {
      if (!m?.nazev) continue;
      const day = iso(m.datum);
      if (!byDate.has(day)) byDate.set(day, []);
      byDate.get(day)!.push({ type: String(m.druh_popis ?? ""), name: String(m.nazev).trim(), ordered: Number(m.pocet) === 1, allergens: String(m.alergeny ?? "") });
    }
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, meals]) => ({ date, meals }));
}

export async function menu(config: Record<string, unknown>): Promise<MenuDay[]> {
  const canteen = String(config.canteen || ""), user = String(config.username || ""), pass = String(config.password || "");
  if (!canteen || !user || !pass) throw new Error("set the canteen number, login and password (Modules → School lunch)");
  const key = `${canteen}|${user}`;
  if (cache && cache.key === key && Date.now() - cache.at < Number(config.cacheHours ?? 3) * 3600e3) return cache.days;
  const login = await post("login", { cislo: canteen, jmeno: user, heslo: pass, zustatPrihlasen: false, environment: "W", lang: "EN" });
  const data = await post("objednavky", { cislo: canteen, sid: login.sid, s5url: login.s5url, lang: "EN", konto: login.uzivatel?.konto ?? 0, podminka: "", ignoreCert: false });
  await post("logOut", { sid: login.sid, cislo: canteen, url: login.s5url, lang: "EN", ignoreCert: "false" }).catch(() => {});
  const days = parseMenu(data);
  cache = { at: Date.now(), days, key };
  return days;
}

const dayOf = (when: string | undefined) => {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  const w = (when ?? "today").toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return w;
  if (/tomorrow|zítra|zitra/.test(w)) d.setDate(d.getDate() + 1);
  if (/day after|pozítří|pozitri/.test(w)) d.setDate(d.getDate() + 2);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
};

const schoolLunch: Module = {
  id: "school-lunch",
  name: "School lunch",
  description: "The school canteen menu from Strava.cz: what's for lunch, what's ordered, allergens.",
  category: "tools",
  help: "Reads the school canteen's menu from Strava.cz, the system most Czech school canteens use: \"co je dnes k obědu?\", \"co má zítra ve škole?\". It shows what's ordered and the allergens. Strava.cz has no official API; this uses the same calls as its web app, so it can break if they change it. Needs the canteen number and the login you use on strava.cz.",
  settings: {
    canteen: { label: "Canteen number", type: "string", default: "", required: true, help: "The four-digit number of the canteen (zařízení) you log in with on strava.cz." },
    username: { label: "Login (user name)", type: "string", default: "", required: true },
    password: { label: "Password", type: "string", secret: true, required: true },
    who: { label: "Whose lunch it is", type: "string", default: "", help: "A name the assistant can use, e.g. the child's." },
    cacheHours: { label: "Keep the menu for … hours", type: "number", default: 3 },
  },
  init(a) { app = a; },
  tools: (config): Tool[] => [{
    name: "school_lunch",
    description: `What's for lunch at school${config.who ? ` (${config.who})` : ""} on a day: the meals, which one is ordered, allergens. day: today, tomorrow or YYYY-MM-DD; or "week" for the coming days.`,
    kind: "read",
    parameters: { type: "object", properties: { day: { type: "string", description: "today (default), tomorrow, a date, or week" } } },
    async run(args) {
      const days = await menu(config);
      if (String(args.day ?? "") === "week") { const today = dayOf("today"); return days.filter((d) => d.date >= today).slice(0, 7); }
      const day = dayOf(args.day as string | undefined);
      const found = days.find((d) => d.date === day);
      return found ? { who: config.who || undefined, ...found } : { day, meals: [], note: "no menu for that day (weekend, holiday, or not published yet)" };
    },
  }],
};

export default schoolLunch;
void app;
