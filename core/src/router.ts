// The router: ordered rules, first match wins, otherwise the default agent.
import type { Rule, RuleMatch } from "./types.ts";
import { hasPhrase } from "./text.ts";

export interface RouteInput { channel: string; user: string | null; text: string; hour: number }
export interface RouteResult { agent: string; rule: Rule | null; checked: { rule: string; matched: boolean; why: string }[] }

export function matches(m: RuleMatch, input: RouteInput): { ok: boolean; why: string } {
  if (m.channels?.length && !m.channels.includes(input.channel)) return { ok: false, why: `channel is ${input.channel}` };
  if (m.users?.length && !(input.user && m.users.includes(input.user))) return { ok: false, why: `user is ${input.user ?? "unknown"}` };
  if (m.hours) {
    const [from, to] = m.hours;
    const inside = from <= to ? input.hour >= from && input.hour < to : input.hour >= from || input.hour < to;
    if (!inside) return { ok: false, why: `hour ${input.hour} outside ${from}–${to}` };
  }
  if (m.keywords?.length) {
    const hit = m.keywords.find((k) => hasPhrase(input.text, k));
    if (!hit) return { ok: false, why: "no keyword" };
  }
  if (m.regex) {
    let re: RegExp;
    try { re = new RegExp(m.regex, "iu"); } catch { return { ok: false, why: "invalid regex" }; }
    if (!re.test(input.text)) return { ok: false, why: "regex didn't match" };
  }
  return { ok: true, why: "all conditions met" };
}

export function route(rules: Rule[], defaultAgent: string, input: RouteInput): RouteResult {
  const checked: RouteResult["checked"] = [];
  for (const rule of rules) {
    if (!rule.enabled) { checked.push({ rule: rule.id, matched: false, why: "disabled" }); continue; }
    const r = matches(rule.match, input);
    checked.push({ rule: rule.id, matched: r.ok, why: r.why });
    if (r.ok) return { agent: rule.agent, rule, checked };
  }
  return { agent: defaultAgent, rule: null, checked };
}
