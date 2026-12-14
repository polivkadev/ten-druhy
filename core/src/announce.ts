import type { App } from "./app.ts";

/** plain: the event as is (instant) · remark: the announcer agent says it in character */
export async function announce(app: App, a: { event: string; context?: string; mode: "plain" | "remark"; lang?: string; channel: string }) {
  if (a.mode === "plain" || !app.settings.agent("announcer")) return { text: a.event, mode: "plain" as const };
  const res = await app.engine.turn({
    channel: a.channel, session: `announce-${Date.now()}`, lang: a.lang, agentOverride: "announcer",
    text: `Announce this event to the people at home in one or two short spoken sentences, in ${a.lang === "cs" ? "Czech" : a.lang === "en" ? "English" : "the house language"}: ${a.event}${a.context ? `\nUseful context (use only if relevant): ${a.context}` : ""}`,
  });
  return res.status === "done" && res.answer ? { text: res.answer, mode: "remark" as const, turnId: res.turnId } : { text: a.event, mode: "plain" as const, turnId: res.turnId };
}
