// API keys. Only a hash is stored; the key itself is shown once when it's created.
import type { DB } from "./db.ts";
import { now } from "./db.ts";

export interface Key { id: number; name: string; role: "admin" | "channel"; channel: string | null; user_id: string | null }

const hash = (token: string) => new Bun.CryptoHasher("sha256").update(token).digest("hex");

export function createKey(db: DB, name: string, role: Key["role"], opts: { channel?: string; user?: string } = {}): string {
  const token = "td_" + Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  db.query("INSERT INTO api_keys (name, hash, role, channel, user_id, created) VALUES (?, ?, ?, ?, ?, ?)")
    .run(name, hash(token), role, opts.channel ?? null, opts.user ?? null, now());
  return token;
}

export function verifyKey(db: DB, header: string | null): Key | null {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return null;
  const row = db.query("SELECT id, name, role, channel, user_id FROM api_keys WHERE hash = ?").get(hash(token)) as Key | null;
  if (row) db.query("UPDATE api_keys SET last_used = ? WHERE id = ?").run(now(), row.id);
  return row;
}

export function listKeys(db: DB) {
  return db.query("SELECT id, name, role, channel, user_id, created, last_used FROM api_keys ORDER BY id").all();
}

export function revokeKey(db: DB, id: number) {
  return db.query("DELETE FROM api_keys WHERE id = ?").run(id).changes > 0;
}

export function keyCount(db: DB) {
  return (db.query("SELECT COUNT(*) AS n FROM api_keys").get() as { n: number }).n;
}
