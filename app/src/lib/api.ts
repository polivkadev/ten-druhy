// The connection to Ten druhý: the server URL and this device's key (kept in the secure store), and the API calls.
import * as SecureStore from "expo-secure-store";

export interface Session { server: string; key: string; user: { id: string; name: string; role: string | null } }
export interface Me { user: { id: string; name: string; lang: string | null; role: string | null } | null; admin: boolean; device: string | null }

const KEY = "td.session";
let current: Session | null = null;
const listeners = new Set<(s: Session | null) => void>();

export async function loadSession(): Promise<Session | null> {
  const raw = await SecureStore.getItemAsync(KEY).catch(() => null);
  current = raw ? JSON.parse(raw) as Session : null;
  return current;
}
export const session = () => current;
export function onSession(fn: (s: Session | null) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
async function setSession(s: Session | null) {
  current = s;
  if (s) await SecureStore.setItemAsync(KEY, JSON.stringify(s)); else await SecureStore.deleteItemAsync(KEY);
  for (const l of listeners) l(s);
}
export const signOut = () => setSession(null);

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!current) throw new ApiError(401, "not paired");
  const r = await fetch(`${current.server}/v1${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${current.key}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { await setSession(null); throw new ApiError(401, "this device was signed out"); }
  if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
  return data as T;
}

/** What a scanned QR code or typed text means: the server and the pairing code */
export function parsePairing(text: string): { server: string | null; code: string | null } {
  const t = text.trim();
  try {
    const u = new URL(t);
    if (u.protocol === "tendruhy:") return { server: u.searchParams.get("server"), code: u.searchParams.get("code") };
    const code = u.hash.match(/pair=([A-Za-z0-9]+)/)?.[1] ?? u.searchParams.get("code");
    return { server: u.origin, code: code ?? null };
  } catch {
    const code = t.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return { server: null, code: code.length >= 6 ? code : null };
  }
}

export async function pair(server: string, code: string, name: string, platform: string): Promise<Session> {
  const base = server.replace(/\/+$/, "").replace(/^(?!https?:\/\/)/, "https://");
  const r = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name, platform }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, r.status === 403 ? "Kód nesedí nebo už vypršel." : data.error ?? `HTTP ${r.status}`);
  const s: Session = { server: base, key: data.key, user: data.user };
  await setSession(s);
  return s;
}

/** Asks and waits for the answer; a late (deep agent) answer is polled until it arrives or `maxMs` passes */
export async function ask(text: string, onPending?: () => void, maxMs = 5 * 60_000): Promise<string> {
  const r = await api<{ turnId: string; status: string; answer: string | null; followUp?: string }>("/turn", { method: "POST", body: { text, wait: 25_000 } });
  const waitFor = r.followUp ?? (r.status === "pending" ? r.turnId : null);
  if (!waitFor) return r.answer ?? "…";
  onPending?.();
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    await new Promise((res) => setTimeout(res, 3000));
    const t = await api<{ status: string; answer: string | null }>(`/turns/${waitFor}`).catch(() => null);
    if (t && t.status !== "pending" && t.status !== "running") return r.followUp && r.answer ? `${r.answer}\n\n${t.answer ?? ""}` : t.answer ?? "…";
  }
  return r.answer ?? "Odpověď přijde jako upozornění.";
}
