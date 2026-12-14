// druhy.polivka.dev: static pages (assets) + recording uploads for the wake word.
// POST /api/recordings  multipart: take-1.wav … take-N.wav (16 kHz mono 16-bit WAV, ≤ 4 s),
// consent=yes, voice, age, distance, lang. Stored privately in R2 for training only.

interface Env {
  ASSETS: Fetcher;
  RECORDINGS: R2Bucket;
  UPLOADS: RateLimit;
}

const MAX_TAKES = 12;
const MAX_TAKE_BYTES = 16000 * 2 * 4 + 44; // 4 s of 16 kHz mono s16
const VOICES = ["man", "woman", "boy", "girl", "other"];
const AGES = ["adult", "15-17", "under-15"];
const DISTANCES = ["close", "room", "mixed"];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function isWav16kMono(b: Uint8Array): boolean {
  if (b.length < 44) return false;
  const s = (o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return s(0, 4) === "RIFF" && s(8, 4) === "WAVE" && s(12, 4) === "fmt " &&
    v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 &&
    v.getUint32(24, true) === 16000 && v.getUint16(34, true) === 16;
}

async function upload(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const { success } = await env.UPLOADS.limit({ key: ip });
  if (!success) return json({ error: "rate" }, 429);

  let form: FormData;
  try { form = await req.formData(); } catch { return json({ error: "form" }, 400); }
  if (form.get("consent") !== "yes") return json({ error: "consent" }, 400);
  const field = (k: string, ok: string[]) => { const x = String(form.get(k) ?? ""); return ok.includes(x) ? x : "unknown"; };
  const age = field("age", AGES);
  if (age === "under-15" && form.get("parent") !== "yes") return json({ error: "parent" }, 400);

  const takes: Uint8Array[] = [];
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("take-") || typeof v === "string") continue;
    if (v.size > MAX_TAKE_BYTES) return json({ error: "size" }, 413);
    const b = new Uint8Array(await v.arrayBuffer());
    if (!isWav16kMono(b)) return json({ error: "format" }, 400);
    takes.push(b);
  }
  if (takes.length === 0 || takes.length > MAX_TAKES) return json({ error: "count" }, 400);

  const id = crypto.randomUUID().slice(0, 8);
  const day = new Date().toISOString().slice(0, 10);
  const meta = {
    id, received: new Date().toISOString(), takes: takes.length,
    voice: field("voice", VOICES), age, distance: field("distance", DISTANCES),
    lang: field("lang", ["en", "cs"]), country: (req as any).cf?.country ?? null, consent: "yes",
  };
  const base = `incoming/${day}/${id}`;
  await Promise.all(takes.map((b, i) => env.RECORDINGS.put(`${base}/take-${i + 1}.wav`, b, { httpMetadata: { contentType: "audio/wav" } })));
  await env.RECORDINGS.put(`${base}/meta.json`, JSON.stringify(meta, null, 2), { httpMetadata: { contentType: "application/json" } });
  return json({ ok: true, id, takes: takes.length });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.hostname === "tendruhy.polivka.dev") {
      url.hostname = "druhy.polivka.dev";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === "/api/recordings") {
      if (req.method !== "POST") return json({ error: "method" }, 405);
      return upload(req, env);
    }
    return env.ASSETS.fetch(req);
  },
};
