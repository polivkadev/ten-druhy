import type { App } from "./app.ts";

/** A named way of announcing: the instructions for the announcer, and what to say if it isn't fast enough */
export interface AnnounceStyle { text: string; fallback?: "event" | "none" }
/** Per-channel defaults (settings `channels.<name>.announce`) */
export interface ChannelAnnounce {
  /** answer with spoken audio clips too (needs the Speech module): audio_url, audio_urls, expires_in */
  audio?: boolean;
  /** give the announcer the house facts (HA info scripts marked `announce: true`) */
  facts?: boolean;
  /** how long the announcer may take before the fallback is used */
  budgetMs?: number;
  /** style used when the request doesn't name one */
  style?: string;
}

const sentence = (t: string) => { t = t.trim(); return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?…]$/.test(t) ? "" : "."); };

/** Results of the Home Assistant info scripts marked for announcements, each with a short time limit */
async function houseFacts(app: App, channel: string): Promise<string> {
  const ha = app.registry.get("home-assistant");
  if (!ha || !app.settings.enabledModules().includes("home-assistant")) return "";
  const scripts = ((app.registry.config(ha).infoScripts ?? []) as { entity: string; description?: string; announce?: boolean; variables?: Record<string, unknown> }[]).filter((s) => s.announce);
  const ctx = { user: null, channel, sessionId: `announce:${channel}`, lang: app.settings.lang() } as any;
  const run = (s: (typeof scripts)[number]) => Promise.race([
    app.registry.runTool("ha_info", { script: s.entity, variables: s.variables ?? {} }, ctx).catch(() => null),
    new Promise((r) => setTimeout(() => r(null), 2500)),
  ]);
  const out = await Promise.all(scripts.map(async (s) => { const r = await run(s); return r ? `${s.description?.split(/[(:]/)[0].trim() || s.entity}: ${typeof r === "string" ? r : JSON.stringify(r)}` : null; }));
  return out.filter(Boolean).join("\n").slice(0, 6000);
}

/**
 * One line (or two) about an event, in the assistant's voice.
 * mode: "plain" (the event as is, instant), "remark" (the announcer says it in character), or the name of a
 * style from settings `announce.styles`. Channel defaults (`channels.<name>.announce`) add audio clips,
 * house facts and a time limit.
 */
export async function announce(app: App, a: { event: string; context?: string; mode?: string; lang?: string; channel: string }) {
  const cfg = ((app.settings.channel(a.channel) as { announce?: ChannelAnnounce }).announce ?? {}) as ChannelAnnounce;
  const styles = app.settings.get("announce.styles", {} as Record<string, AnnounceStyle>);
  const modeName = a.mode || cfg.style || "remark";
  const style = styles[modeName];
  const lang = a.lang ?? app.settings.lang();
  let text = "", mode: "plain" | "remark" = "plain", turnId: string | undefined;
  if (modeName !== "plain" && app.settings.agent("announcer")) {
    const facts = cfg.facts ? await houseFacts(app, a.channel) : "";
    const now = new Date().toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit" });
    const material = `Event: ${a.event}\nNow: ${now}${a.context ? `\nContext: ${a.context}` : ""}${facts ? `\nFacts:\n${facts}` : ""}`;
    const prompt = style
      ? `${style.text}\n\n${material}`
      : `Write what the speaker says out loud about this event, in ${lang === "cs" ? "Czech" : lang === "en" ? "English" : "the house language"}. By default one or two short spoken sentences; if the context below gives rules or a length, follow them exactly. Use only facts from the event and the context.\n${material}`;
    const job = app.engine.turn({ channel: a.channel, session: `announce-${Date.now()}`, lang, agentOverride: "announcer", text: prompt })
      .then((r) => { turnId = r.turnId; return r.status === "done" ? (r.answer ?? "").trim() : ""; }).catch(() => "");
    text = cfg.budgetMs ? await Promise.race([job, new Promise<string>((r) => setTimeout(() => r(""), cfg.budgetMs))]) : await job;
    if (text) mode = "remark";
  }
  // spoken (audio) channels always get a proper sentence; elsewhere plain is the event as sent
  if (!text && style?.fallback !== "none") text = modeName === "plain" && !cfg.audio ? a.event : sentence(a.event);
  const result: Record<string, unknown> = { text, mode, turnId };
  if (cfg.audio) {
    const speech = app.registry.get("speech-hlas");
    if (speech && app.settings.enabledModules().includes("speech-hlas") && text) {
      const { clipUrl } = await import("./modules/speech-hlas.ts");
      // the first sentence alone first, so playback can start while the rest is still being made
      const first = text.split(/(?<=[.!?…])\s+/)[0];
      const urls = [clipUrl(first)];
      const rest = text.slice(first.length).trim();
      if (rest) urls.push(clipUrl(rest));
      Object.assign(result, { audio_url: urls[0], audio_urls: urls, expires_in: 600 });
    } else Object.assign(result, { audio_url: null, audio_urls: [], expires_in: 0 });
  }
  return result;
}
