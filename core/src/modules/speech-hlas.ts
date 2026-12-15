// Speech through a Hlas server (https://github.com/polivkadev/hlas) or anything with the same
// OpenAI-style API: POST /v1/audio/speech (text → WAV) and /v1/audio/transcriptions (audio → text).
// Also short-lived public clip URLs for services that fetch audio without auth (Twilio's <Play>).
import type { App } from "../app.ts";
import type { Module } from "../types.ts";

let app: App | null = null;
const clips = new Map<string, { exp: number; audio: Promise<Uint8Array> }>();
const CLIP_TTL = 600_000;

const cfg = () => app!.registry.config(app!.registry.get("speech-hlas")!);

export async function tts(text: string, voice?: string): Promise<Uint8Array> {
  const c = cfg();
  const r = await fetch(`${String(c.url).replace(/\/$/, "")}/v1/audio/speech`, {
    method: "POST", headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    body: JSON.stringify({ input: text, voice: voice || c.voice || undefined, response_format: "wav" }), signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`Hlas TTS ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return new Uint8Array(await r.arrayBuffer());
}

export async function stt(audio: Uint8Array, filename = "audio.wav", lang = "cs"): Promise<string> {
  const c = cfg();
  const form = new FormData();
  form.append("file", new Blob([audio]), filename);
  form.append("language", lang);
  form.append("hints", "true");
  const r = await fetch(`${String(c.url).replace(/\/$/, "")}/v1/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${c.token}` }, body: form, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`Hlas STT ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return String(((await r.json()) as { text?: string }).text ?? "").trim();
}

/** Starts synthesizing now and returns a public URL that serves the WAV for 10 minutes (it waits if it's not ready yet) */
export function clipUrl(text: string, base?: string): string {
  const now = Date.now();
  for (const [k, v] of clips) if (v.exp < now) clips.delete(k);
  const id = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url");
  const audio = tts(text);
  audio.catch(() => {});
  clips.set(id, { exp: now + CLIP_TTL, audio });
  return `${String(base ?? cfg().publicUrl ?? "").replace(/\/$/, "")}/v1/clips/${id}.wav`;
}

export async function serveClip(name: string): Promise<Response> {
  const c = clips.get(name.replace(/\.wav$/, ""));
  if (!c || c.exp < Date.now()) return new Response("gone", { status: 404 });
  try { return new Response(await c.audio, { headers: { "content-type": "audio/wav", "cache-control": "no-store" } }); }
  catch { return new Response("synthesis failed", { status: 502 }); }
}

const speechHlas: Module = {
  id: "speech-hlas",
  name: "Speech (Hlas)",
  description: "Text-to-speech and speech-to-text through a Hlas server (or any server with the same OpenAI-style audio API), plus short-lived public audio clips for phone calls.",
  category: "speech",
  help: 'Speech through a Hlas server (or any server with the same OpenAI-style audio API): text-to-speech for phone calls and announcements, speech-to-text for WhatsApp voice notes.',
  settings: {
    url: { label: "Hlas HTTP API URL", type: "string", default: "", env: "HLAS_URL", required: true, help: "e.g. http://192.168.0.123:8900" },
    token: { label: "Hlas API token", type: "string", secret: true, env: "HLAS_TOKEN", required: true },
    voice: { label: "Voice (e.g. gemini-charon, cs_CZ-jirka-medium)", type: "string", default: "" },
    publicUrl: { label: "Public base URL of this server (for clip links)", type: "string", default: "" },
  },
  init(a) { app = a; },
  routes: [
    { method: "GET", path: "//v1/clips/:name", auth: "public", handle: (_r, ctx) => serveClip(ctx.params.name) },
    {
      method: "POST", path: "//v1/tts", auth: "channel",
      async handle(req) {
        const b = await req.json().catch(() => ({})) as { text?: string; voice?: string };
        if (!b.text?.trim()) return Response.json({ error: "text is required" }, { status: 400 });
        try { return new Response(await tts(b.text, b.voice), { headers: { "content-type": "audio/wav" } }); }
        catch (e) { return Response.json({ error: (e as Error).message }, { status: 502 }); }
      },
    },
  ],
};

export default speechHlas;
