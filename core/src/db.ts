import { Database } from "bun:sqlite";
import { STORE_SCHEMA } from "./store.ts";

export type DB = Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, lang TEXT);
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin','channel')), channel TEXT, user_id TEXT,
  created TEXT NOT NULL, last_used TEXT);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, channel TEXT NOT NULL, user_id TEXT, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, id);
CREATE TABLE IF NOT EXISTS pending_actions (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL, summary TEXT NOT NULL,
  agent TEXT NOT NULL, created TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting');
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, channel TEXT NOT NULL, user_id TEXT, text TEXT NOT NULL,
  status TEXT NOT NULL, answer TEXT, rule TEXT, agent TEXT, ms INTEGER, trace TEXT, error TEXT,
  created TEXT NOT NULL, finished TEXT, callback TEXT, context TEXT);
CREATE INDEX IF NOT EXISTS turns_created ON turns(created);
`;

export function openDb(path: string): DB {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  db.exec(STORE_SCHEMA);
  // columns added after 0.1.0
  for (const col of ["callback TEXT", "context TEXT"]) { try { db.exec(`ALTER TABLE turns ADD COLUMN ${col}`); } catch { /* exists */ } }
  // roles and tool scopes per person; paired devices (apps) are API keys with device info
  for (const col of ["role TEXT", "scope TEXT", "about TEXT"]) { try { db.exec(`ALTER TABLE users ADD COLUMN ${col}`); } catch { /* exists */ } }
  try { db.exec("ALTER TABLE api_keys ADD COLUMN device TEXT"); } catch { /* exists */ }
  db.exec("CREATE TABLE IF NOT EXISTS pair_codes (code TEXT PRIMARY KEY, user_id TEXT NOT NULL, created TEXT NOT NULL, expires TEXT NOT NULL)");
  return db;
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
