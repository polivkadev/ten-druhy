// The bell: "za 30 sekund přijde Ježíšek" on WhatsApp → after that time a bell rings on a speaker at home. Which
// speaker, which sound and how far ahead it may be set are settings. Pending rings survive a restart.
import type { App } from "../app.ts";
import { newId } from "../db.ts";
import type { Module, Tool } from "../types.ts";

interface Ring { id: string; at: string; message: string; times: number; by: string | null }

let app: App | null = null;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const store = () => app!.store("bell");
const cfg = () => app!.registry.config(app!.registry.get("bell")!);
const BUILTIN_SOUND = "/v1/m/bell/bell.mp3";

/** The speaker to ring: the setting, or the notifications' voice satellite */
function target(c = cfg()): string {
  if (c.target) return String(c.target);
  const n = app!.registry.get("notifications");
  return n ? String(app!.registry.config(n).satellite ?? "") : "";
}
/** The sound's URL as the speaker fetches it: the setting, or the built-in bell on this server's public URL */
function soundUrl(c = cfg()): string {
  if (c.sound) return String(c.sound);
  const sp = app!.registry.get("speech-hlas");
  const base = String(c.publicUrl || (sp ? app!.registry.config(sp).publicUrl : "") || "").replace(/\/$/, "");
  if (!base) throw new Error("set the bell's public URL (or a sound URL) so the speaker can fetch the sound");
  return base + BUILTIN_SOUND;
}

async function ha(domain: string, service: string, data: Record<string, unknown>) {
  const m = app!.registry.get("home-assistant");
  if (!m || !app!.settings.enabledModules().includes("home-assistant")) throw new Error("the Home Assistant module isn't on");
  const { haClient } = await import("./home-assistant.ts");
  await haClient(app!.registry.config(m)).call(domain, service, data);
}

/** The media player whose volume is set for the ring: the setting, the target itself, or none */
function volumeEntity(c: Record<string, unknown>, t: string) {
  return c.volumeEntity ? String(c.volumeEntity) : t.startsWith("media_player.") ? t : "";
}

export async function ring(times = 1, message = "", volume?: number) {
  const c = cfg(), t = target(c), url = soundUrl(c);
  if (!t) throw new Error("no speaker set for the bell");
  // loud for the real thing, then back to what it was
  const vol = volume ?? (c.volume === "" || c.volume == null ? undefined : Number(c.volume));
  const ve = vol != null && !isNaN(vol) ? volumeEntity(c, t) : "";
  let before: number | null = null;
  if (ve) {
    const m = app!.registry.get("home-assistant")!;
    const { haClient } = await import("./home-assistant.ts");
    before = Number((await haClient(app!.registry.config(m)).state(ve).catch(() => null))?.attributes?.volume_level ?? NaN);
    if (isNaN(before)) before = null;
    await ha("media_player", "volume_set", { entity_id: ve, volume_level: Math.max(0, Math.min(1, vol!)) });
  }
  try { await ringNow(c, t, url, times, message); }
  finally { if (ve && before != null) { await Bun.sleep(1500); await ha("media_player", "volume_set", { entity_id: ve, volume_level: before }).catch(() => {}); } }
}

async function ringNow(c: Record<string, unknown>, t: string, url: string, times: number, message: string) {
  for (let i = 0; i < Math.max(1, Math.min(5, times)); i++) {
    if (t.startsWith("assist_satellite.")) await ha("assist_satellite", "announce", { entity_id: t, media_id: url, preannounce: false });
    else await ha("media_player", "play_media", { entity_id: t, media_content_id: url, media_content_type: "music", announce: true });
  }
  if (message && t.startsWith("assist_satellite.")) await ha("assist_satellite", "announce", { entity_id: t, message, preannounce: false });
  else if (message) await ha("tts", "speak", { entity_id: String(c.tts || "tts.google_translate_cs_cz"), media_player_entity_id: t, message });
}

function schedule(r: Ring) {
  clearTimeout(timers.get(r.id));
  const ms = Math.max(0, Date.parse(r.at) - Date.now());
  const fire = async () => {
    timers.delete(r.id); store().delete("pending", r.id);
    try { await ring(r.times, r.message); store().put("log", new Date().toISOString(), { ...r, ok: true }); }
    catch (e) { store().put("log", new Date().toISOString(), { ...r, ok: false, error: (e as Error).message }); console.error("bell", (e as Error).message); }
    store().prune("log", { keep: 30 });
  };
  // setTimeout caps at ~24.8 days; the limit setting keeps rings far below that
  const h = setTimeout(fire, ms); (h as any).unref?.(); timers.set(r.id, h);
}

const pending = () => store().values<Ring>("pending", { oldestFirst: true });

const bell: Module = {
  id: "bell",
  name: "Bell",
  description: "Rings a bell on a speaker at home after a set time (\"za 30 sekund přijde Ježíšek\").",
  category: "home",
  help: "Write or say \"za 30 sekund přijde Ježíšek\" or \"zazvoň za 5 minut\" and after that time a bell rings on the speaker you choose (an Assist satellite or a media player). Optional words said after the bell. Uses a built-in bell sound served by this server, or your own sound URL.",
  settings: {
    target: { label: "Speaker (assist_satellite.… or media_player.…)", type: "string", default: "", entities: { domains: ["assist_satellite", "media_player"] }, help: "Empty = the notifications' voice satellite." },
    sound: { label: "Sound URL", type: "string", default: "", help: "Empty = the built-in bell (needs the public URL below)." },
    publicUrl: { label: "Public base URL of this server", type: "string", default: "", help: "How the speaker reaches this server for the built-in sound, e.g. https://druhy.example.com. Empty = the Speech module's." },
    maxMinutes: { label: "Furthest ahead (minutes)", type: "number", default: 720 },
    tts: { label: "TTS entity for words on a media player", type: "string", default: "" },
    volume: { label: "Volume for the bell (0–1)", type: "number", default: 1, help: "Set just for the ring, then put back. Empty = leave the volume as it is." },
    volumeEntity: { label: "Media player whose volume is set", type: "string", default: "", entities: { domains: ["media_player"] }, help: "For an Assist satellite: its media player (e.g. media_player.echo_speaker). Empty with a media player speaker = that player." },
  },
  init(a) {
    app = a;
    if (process.env.NODE_ENV === "test") return;
    // rings set before a restart: still pending ones are scheduled again; ones missed by more than 2 minutes are dropped
    for (const r of pending()) {
      if (Date.parse(r.at) < Date.now() - 120_000) store().delete("pending", r.id); else schedule(r);
    }
  },
  tools: (config): Tool[] => [
    {
      name: "bell_ring",
      description: "Ring a bell on the speaker at home after a delay, e.g. \"za 30 sekund přijde Ježíšek\" → seconds 30; \"zazvoň za 2 minuty\" → minutes 2; no delay = now. Optional words said after the bell (only when the person asks for something to be said). Then reply briefly when it will ring.",
      kind: "write",
      parameters: { type: "object", properties: {
        seconds: { type: "number", description: "delay in seconds" },
        minutes: { type: "number", description: "delay in minutes (added to seconds)" },
        times: { type: "number", description: "how many times to ring, 1–5 (default 1)" },
        message: { type: "string", description: "optional words to say after the bell" },
      } },
      async run(args, ctx) {
        const delay = (Number(args.seconds) || 0) + (Number(args.minutes) || 0) * 60;
        if (delay < 0) throw new Error("the delay can't be negative");
        if (delay > Number(config.maxMinutes || 720) * 60) throw new Error(`at most ${config.maxMinutes || 720} minutes ahead`);
        if (!target(config)) throw new Error("no speaker set for the bell");
        soundUrl(config);
        const r: Ring = { id: newId().slice(0, 8), at: new Date(Date.now() + delay * 1000).toISOString(), message: String(args.message ?? ""), times: Math.max(1, Math.min(5, Math.round(Number(args.times) || 1))), by: ctx.user?.name ?? ctx.channel ?? null };
        store().put("pending", r.id, r);
        schedule(r);
        return { set: true, id: r.id, inSeconds: Math.round(delay), at: new Date(r.at).toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague" }) };
      },
    },
    {
      name: "bell_cancel",
      description: "Cancel a bell that hasn't rung yet (by id), or all of them when no id is given.",
      kind: "write",
      parameters: { type: "object", properties: { id: { type: "string" } } },
      async run(args) {
        const list = pending().filter((r) => !args.id || r.id === args.id);
        for (const r of list) { clearTimeout(timers.get(r.id)); timers.delete(r.id); store().delete("pending", r.id); }
        return { cancelled: list.map((r) => r.id) };
      },
    },
  ],
  routes: [
    { method: "GET", path: "/bell.mp3", auth: "public", handle: () => new Response(Bun.file(new URL("../../web/sounds/bell.mp3", import.meta.url)), { headers: { "content-type": "audio/mpeg", "cache-control": "public, max-age=86400" } }) },
    { method: "GET", path: "/status", auth: "admin", handle: () => Response.json({ target: target(), pending: pending(), log: store().values("log", { limit: 10 }) }) },
    { method: "POST", path: "/test", auth: "admin", handle: async (req) => { const b = await req.json().catch(() => ({})) as { volume?: number }; try { await ring(1, "", b.volume); return Response.json({ ok: true }); } catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); } } },
  ],
};

export default bell;
