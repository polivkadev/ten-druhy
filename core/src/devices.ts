// Paired devices: the phone, watch and web apps. An admin makes a short pairing code for a person (shown as a QR code);
// the app trades it for its own API key, bound to that person and the "app" channel. Keys are revocable in the admin.
import type { DB } from "./db.ts";
import { now } from "./db.ts";
import { createKey } from "./auth.ts";

export interface DeviceInfo { platform?: string; model?: string; push?: { kind: "expo" | "web"; token: string | Record<string, unknown> } }

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I: codes are typed by hand too
export const PAIR_MINUTES = 15;

export function createPairCode(db: DB, user: string): { code: string; expires: string } {
  db.query("DELETE FROM pair_codes WHERE expires < ?").run(now());
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  const expires = new Date(Date.now() + PAIR_MINUTES * 60_000).toISOString();
  db.query("INSERT INTO pair_codes (code, user_id, created, expires) VALUES (?, ?, ?, ?)").run(code, user, now(), expires);
  return { code, expires };
}

/** Trades a pairing code for a device key (the code works once) */
export function redeemPairCode(db: DB, code: string, name: string, info: DeviceInfo): { key: string; user: string } | null {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const row = db.query("SELECT user_id, expires FROM pair_codes WHERE code = ?").get(c) as { user_id: string; expires: string } | null;
  if (!row || row.expires < now()) return null;
  db.query("DELETE FROM pair_codes WHERE code = ?").run(c);
  const key = createKey(db, `device:${name.slice(0, 60) || "app"}`, "channel", { channel: "app", user: row.user_id });
  db.query("UPDATE api_keys SET device = ? WHERE id = (SELECT MAX(id) FROM api_keys)").run(JSON.stringify(info));
  return { key, user: row.user_id };
}

export function listDevices(db: DB, user?: string) {
  const rows = db.query("SELECT id, name, user_id, device, created, last_used FROM api_keys WHERE name LIKE 'device:%'" + (user ? " AND user_id = ?" : "") + " ORDER BY id")
    .all(...(user ? [user] : [])) as { id: number; name: string; user_id: string; device: string | null; created: string; last_used: string | null }[];
  return rows.map((r) => {
    const d: DeviceInfo = r.device ? JSON.parse(r.device) : {};
    return { id: r.id, name: r.name.slice(7), user: r.user_id, platform: d.platform ?? null, model: d.model ?? null, push: d.push?.kind ?? null, created: r.created, lastUsed: r.last_used };
  });
}

export function setDevicePush(db: DB, keyId: number, push: DeviceInfo["push"] | null) {
  const r = db.query("SELECT device FROM api_keys WHERE id = ?").get(keyId) as { device: string | null } | null;
  if (!r) return false;
  const d: DeviceInfo = r.device ? JSON.parse(r.device) : {};
  if (push) d.push = push; else delete d.push;
  db.query("UPDATE api_keys SET device = ? WHERE id = ?").run(JSON.stringify(d), keyId);
  return true;
}

/** Push targets of a person's devices */
export function pushTargets(db: DB, user: string): { id: number; push: NonNullable<DeviceInfo["push"]> }[] {
  const rows = db.query("SELECT id, device FROM api_keys WHERE user_id = ? AND name LIKE 'device:%' AND device IS NOT NULL").all(user) as { id: number; device: string }[];
  return rows.map((r) => ({ id: r.id, push: (JSON.parse(r.device) as DeviceInfo).push })).filter((x): x is { id: number; push: NonNullable<DeviceInfo["push"]> } => !!x.push);
}
