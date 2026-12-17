// Module data: the records modules keep while they work (packages, cached e-mails, open questions, check
// results), one row per record in SQLite, apart from settings. Settings are configuration and go into backups;
// this is state and doesn't. Modules get theirs with app.store("<module id>").
import type { DB } from "./db.ts";

export const STORE_SCHEMA = `
CREATE TABLE IF NOT EXISTS module_data (
  module TEXT NOT NULL, collection TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated TEXT NOT NULL,
  PRIMARY KEY (module, collection, key)
);
CREATE INDEX IF NOT EXISTS module_data_updated ON module_data (module, collection, updated);
`;

export class Store {
  constructor(private db: DB, readonly module: string) {}

  get<T>(collection: string, key: string): T | null {
    const r = this.db.query("SELECT value FROM module_data WHERE module = ? AND collection = ? AND key = ?").get(this.module, collection, key) as { value: string } | null;
    return r ? JSON.parse(r.value) as T : null;
  }

  put(collection: string, key: string, value: unknown) {
    this.db.query("INSERT INTO module_data (module, collection, key, value, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT(module, collection, key) DO UPDATE SET value = excluded.value, updated = excluded.updated")
      .run(this.module, collection, key, JSON.stringify(value), new Date().toISOString());
  }

  delete(collection: string, key: string) {
    this.db.query("DELETE FROM module_data WHERE module = ? AND collection = ? AND key = ?").run(this.module, collection, key);
  }

  /** Records of a collection, newest first by default */
  list<T>(collection: string, opts: { limit?: number; oldestFirst?: boolean } = {}): { key: string; value: T; updated: string }[] {
    const rows = this.db.query(`SELECT key, value, updated FROM module_data WHERE module = ? AND collection = ? ORDER BY updated ${opts.oldestFirst ? "ASC" : "DESC"}, key LIMIT ?`)
      .all(this.module, collection, opts.limit ?? -1) as { key: string; value: string; updated: string }[];
    return rows.map((r) => ({ key: r.key, value: JSON.parse(r.value) as T, updated: r.updated }));
  }

  values<T>(collection: string, opts: { limit?: number; oldestFirst?: boolean } = {}): T[] { return this.list<T>(collection, opts).map((r) => r.value); }

  /** Replace a whole collection in one transaction */
  replace(collection: string, entries: [string, unknown][]) {
    this.db.transaction(() => {
      this.db.query("DELETE FROM module_data WHERE module = ? AND collection = ?").run(this.module, collection);
      for (const [k, v] of entries) this.put(collection, k, v);
    })();
  }

  /** Keep the newest `keep` records and/or drop those older than `olderThanDays` */
  prune(collection: string, opts: { keep?: number; olderThanDays?: number }) {
    if (opts.olderThanDays !== undefined)
      this.db.query("DELETE FROM module_data WHERE module = ? AND collection = ? AND updated < ?").run(this.module, collection, new Date(Date.now() - opts.olderThanDays * 86400e3).toISOString());
    if (opts.keep !== undefined)
      this.db.query("DELETE FROM module_data WHERE module = ? AND collection = ? AND key NOT IN (SELECT key FROM module_data WHERE module = ? AND collection = ? ORDER BY updated DESC LIMIT ?)")
        .run(this.module, collection, this.module, collection, opts.keep);
  }

  count(collection: string): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM module_data WHERE module = ? AND collection = ?").get(this.module, collection) as { n: number }).n;
  }
}
