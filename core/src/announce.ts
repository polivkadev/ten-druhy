import type { App } from "./app.ts";

/** plain: the event as is (instant) · remark: the announcer agent says it in character */
export async function announce(app: App, a: { event: string; context?: string; mode: "plain" | "remark"; lang?: string; channel: string }) {
  if (a.mode === "plain" || !app.settings.agent("announcer")) return { text: a.event, mode: "plain" as const };
  const res = await app.engine.turn({
    channel: a.channel, session: `announce-${Date.now()}`, lang: a.lang, agentOverride: "announcer",
    text: `Write what the speaker says out loud about this event, in ${a.lang === "cs" ? "Czech" : a.lang === "en" ? "English" : "the house language"}. By default one or two short spoken sentences; if the context below gives rules or a length, follow them exactly. Use only facts from the event and the context.\nEvent: ${a.event}${a.context ? `\nContext:\n${a.context}` : ""}`,
  });
  return res.status === "done" && res.answer ? { text: res.answer, mode: "remark" as const, turnId: res.turnId } : { text: a.event, mode: "plain" as const, turnId: res.turnId };
}
