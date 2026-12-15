// Modules: built-in ones ship with the core; plugins are loaded from TD_PLUGINS_DIR
// (each subfolder with an index.ts/index.js that default-exports a Module).
import { readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Module, Provider, Tool, ToolContext } from "./types.ts";
import type { Settings } from "./settings.ts";

export class Registry {
  private modules = new Map<string, Module & { source: "builtin" | "plugin"; path?: string }>();

  constructor(private settings: Settings) {}

  add(m: Module, source: "builtin" | "plugin" = "builtin", path?: string) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(m.id)) throw new Error(`bad module id "${m.id}"`);
    if (this.modules.has(m.id)) throw new Error(`module "${m.id}" registered twice`);
    this.modules.set(m.id, { ...m, source, path });
  }

  /** plugins that failed to load, shown in the admin */
  pluginErrors: { folder: string; name: string; error: string }[] = [];

  async loadPlugins(dir: string | undefined) {
    if (!dir || !existsSync(dir)) return [];
    const loaded: string[] = [];
    for (const name of readdirSync(dir).sort()) {
      const folder = join(dir, name);
      if (!statSync(folder).isDirectory()) continue;
      const entry = ["index.ts", "index.js"].map((f) => join(folder, f)).find(existsSync);
      if (!entry) continue;
      // a broken plugin is skipped and reported; it never takes the whole server down
      try {
        const mod = (await import(entry)).default as Module;
        if (!mod?.id) throw new Error("index doesn't export a module with an id");
        this.add(mod, "plugin", folder);
        loaded.push(mod.id);
      } catch (e) {
        const error = String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300);
        this.pluginErrors.push({ folder, name, error });
        console.error(`plugin ${name} failed to load: ${error}`);
      }
    }
    return loaded;
  }

  list() { return [...this.modules.values()]; }
  get(id: string) { return this.modules.get(id); }

  enabled(): Module[] {
    const on = new Set(this.settings.enabledModules());
    return this.list().filter((m) => on.has(m.id));
  }

  config(m: Module) { return this.settings.moduleConfig(m.id, m.settings); }

  /** Required settings that are still empty (neither stored nor from the environment) */
  missing(m: Module): string[] {
    const c = this.config(m);
    return Object.entries(m.settings ?? {}).filter(([k, s]) => s.required && (c[k] === undefined || c[k] === null || c[k] === "")).map(([k]) => k);
  }

  /** Setting paths that hold secrets, e.g. "modules.gemini.apiKey" */
  secretKeys(): Set<string> {
    const out = new Set<string>();
    for (const m of this.list()) for (const [k, s] of Object.entries(m.settings ?? {})) if (s.secret) out.add(`modules.${m.id}.${k}`);
    return out;
  }

  /** All tools of enabled modules, with the config they need */
  tools(): { tool: Tool; module: string; config: Record<string, unknown> }[] {
    const out: { tool: Tool; module: string; config: Record<string, unknown> }[] = [];
    const seen = new Set<string>();
    for (const m of this.enabled()) {
      if (!m.tools) continue;
      const config = this.config(m);
      for (const tool of m.tools(config)) {
        if (seen.has(tool.name)) throw new Error(`tool "${tool.name}" is defined by two modules`);
        seen.add(tool.name);
        out.push({ tool, module: m.id, config });
      }
    }
    return out;
  }

  tool(name: string) { return this.tools().find((t) => t.tool.name === name); }

  provider(id: string): { provider: Provider; config: Record<string, unknown> } | undefined {
    for (const m of this.enabled()) {
      const p = m.providers?.find((x) => x.id === id);
      if (p) return { provider: p, config: this.config(m) };
    }
    return undefined;
  }

  async context(input: Parameters<NonNullable<Module["context"]>>[0]): Promise<string[]> {
    const lines: string[] = [];
    for (const m of this.enabled()) {
      if (!m.context) continue;
      try {
        const line = await m.context(input, this.config(m));
        if (line) lines.push(line);
      } catch (e) {
        lines.push(`(${m.name}: context unavailable: ${(e as Error).message})`);
      }
    }
    return lines;
  }

  async runTool(name: string, args: Record<string, unknown>, ctx: Omit<ToolContext, "config">) {
    const t = this.tool(name);
    if (!t) throw new Error(`unknown tool "${name}"`);
    return t.tool.run(args, { ...ctx, config: t.config });
  }
}
