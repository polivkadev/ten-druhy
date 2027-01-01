// Settings: one key-value table of JSON values. Everything configurable lives here,
// so a whole setup can be exported as one profile file and imported elsewhere.
import type { DB } from "./db.ts";
import type { AgentConfig, ChannelConfig, Persona, Rule, SettingSpec, User } from "./types.ts";

type Row = { id: string; name: string; lang: string | null; role: string | null; scope: string | null; about: string | null };
const toUser = (r: Row): User => ({ id: r.id, name: r.name, ...(r.lang ? { lang: r.lang } : {}), ...(r.role ? { role: r.role as User["role"] } : {}), ...(r.scope ? { scope: JSON.parse(r.scope) } : {}), ...(r.about ? { about: r.about } : {}) });

/** Is a tool within a person's scope? No person or no scope = everything. */
export function inScope(scope: User["scope"] | undefined, tool: string, module: string): boolean {
  if (!scope) return true;
  const hit = (list: string[]) => list.some((x) => x === "*" || x === tool || x === `module:${module}` || (x.endsWith("*") && tool.startsWith(x.slice(0, -1))));
  if (scope.deny && hit(scope.deny)) return false;
  return !scope.tools || hit(scope.tools);
}

export class Settings {
  constructor(private db: DB) {}

  get<T>(key: string, fallback: T): T {
    const row = this.db.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }

  set(key: string, value: unknown) {
    if (value === undefined || value === null) this.db.query("DELETE FROM settings WHERE key = ?").run(key);
    else this.db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
  }

  all(): Record<string, unknown> {
    const rows = this.db.query("SELECT key, value FROM settings ORDER BY key").all() as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  }

  // Typed accessors for the core's own settings
  agents(): AgentConfig[] { return this.get("agents", [] as AgentConfig[]); }
  agent(id: string): AgentConfig | undefined { return this.agents().find((a) => a.id === id); }
  rules(): Rule[] { return this.get("rules", [] as Rule[]); }
  personas(): Persona[] { return this.get("personas", [] as Persona[]); }
  defaultAgent(): string { return this.get("router.defaultAgent", "fast"); }
  enabledModules(): string[] { return this.get("modules.enabled", [] as string[]); }
  channel(id: string): ChannelConfig { return this.get(`channels.${id}`, { style: "chat" } as ChannelConfig); }
  lang(): string { return this.get("lang", "en"); }
  historyLimit(): number { return this.get("sessions.historyLimit", 20); }
  sessionIdleMinutes(): number { return this.get("sessions.idleMinutes", 30); }

  /** A module's settings, with defaults and environment variables filled in */
  moduleConfig(id: string, specs: Record<string, SettingSpec> = {}): Record<string, unknown> {
    const stored = this.get(`modules.${id}`, {} as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    for (const [k, spec] of Object.entries(specs)) {
      const v = stored[k];
      out[k] = v !== undefined && v !== "" ? v : spec.env && process.env[spec.env] ? process.env[spec.env] : spec.default;
    }
    for (const [k, v] of Object.entries(stored)) if (!(k in out)) out[k] = v;
    return out;
  }

  users(): User[] { return (this.db.query("SELECT id, name, lang, role, scope, about FROM users ORDER BY id").all() as Row[]).map(toUser); }
  user(id: string | null | undefined): User | null {
    if (!id) return null;
    const r = this.db.query("SELECT id, name, lang, role, scope, about FROM users WHERE id = ?").get(id) as Row | null;
    return r ? toUser(r) : null;
  }
  upsertUser(u: User) {
    const cur = this.user(u.id);
    const role = u.role ?? cur?.role ?? null, scope = u.scope ?? cur?.scope, about = u.about ?? cur?.about ?? null;
    this.db.query("INSERT INTO users (id, name, lang, role, scope, about) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, lang = excluded.lang, role = excluded.role, scope = excluded.scope, about = excluded.about")
      .run(u.id, u.name, u.lang ?? null, role, scope ? JSON.stringify(scope) : null, about || null);
  }

  /** Everything that describes a setup, without API keys. Secrets are redacted unless asked for. */
  exportProfile(secretKeys: Set<string>, withSecrets = false) {
    const settings = this.all();
    if (!withSecrets) {
      for (const [k, v] of Object.entries(settings)) {
        if (!k.startsWith("modules.") || typeof v !== "object" || !v) continue;
        const copy = { ...(v as Record<string, unknown>) };
        for (const s of Object.keys(copy)) if (secretKeys.has(`${k}.${s}`) && copy[s]) copy[s] = "<secret>";
        settings[k] = copy;
      }
    }
    return { format: "ten-druhy-profile", version: 1, exported: new Date().toISOString(), settings, users: this.users() };
  }

  importProfile(p: { format?: string; settings?: Record<string, unknown>; users?: User[] }) {
    if (p.format !== "ten-druhy-profile") throw new Error("not a ten-druhy profile");
    const tx = this.db.transaction(() => {
      for (const [k, v] of Object.entries(p.settings ?? {})) {
        if (k.startsWith("modules.") && v && typeof v === "object") {
          // keep secrets we already have when the profile carries a redacted placeholder
          const current = this.get(k, {} as Record<string, unknown>);
          const next = { ...(v as Record<string, unknown>) };
          for (const [s, sv] of Object.entries(next)) if (sv === "<secret>") next[s] = current[s];
          this.set(k, next);
        } else this.set(k, v);
      }
      for (const u of p.users ?? []) this.upsertUser(u);
    });
    tx();
  }
}
