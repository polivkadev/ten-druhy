// A pretend model for the demo mode and tests: no API key, no network, same answer every time.
// It understands a few requests (lights, weather, time, house status, sending a message, notes)
// in English and Czech, calls the matching tool, and phrases the tool's result.
import type { Module, Provider, ProviderRequest, ProviderResponse, ToolCall, ToolSpec } from "../types.ts";
import { fold, guessLang } from "../text.ts";

let seq = 0;
const call = (name: string, args: Record<string, unknown> = {}): ToolCall => ({ id: `demo_${++seq}`, name, args });
const has = (tools: ToolSpec[], name: string) => tools.some((t) => t.name === name);
const any = (text: string, words: string[]) => words.some((w) => ` ${text} `.includes(` ${w}`));

/** Room id from "v kuchyni" / "in the kitchen", using the "id (czech)" pairs in the tool's description */
function findRoom(text: string, tools: ToolSpec[]): string | null {
  const spec = tools.find((t) => t.name === "set_light");
  const desc = spec?.description ?? "";
  for (const m of desc.matchAll(/(\w+) \(([^)]+)\)/g)) {
    const [_, id, cs] = m;
    const names = [fold(id.replace(/_/g, " ")), fold(cs)];
    if (names.some((n) => { const stem = n.length > 5 ? n.slice(0, n.length - 1) : n; return text.includes(stem); })) return id;
  }
  return null;
}

function intent(textRaw: string, tools: ToolSpec[]): ToolCall | null {
  const text = fold(textRaw);
  const on = any(text, ["turn on", "switch on", "lights on", "zapni", "rozsvit", "rozsviť"]);
  const off = any(text, ["turn off", "switch off", "lights off", "zhasni", "vypni"]);
  if ((on || off) && has(tools, "set_light")) {
    const room = findRoom(text, tools);
    if (room) return call("set_light", { room, on: on && !off });
  }
  if (any(text, ["weather", "rain", "forecast", "pocasi", "prsi", "bude prset", "predpoved"]) && has(tools, "weather")) return call("weather");
  if (any(text, ["what time", "time is it", "kolik je hodin", "what day", "jaky je den", "datum"]) && has(tools, "current_time")) return call("current_time");
  if (any(text, ["send", "message", "posli", "napis", "zprav"]) && has(tools, "send_message")) {
    const to = textRaw.match(/\b(?:to|pro|for)\s+([A-ZÁ-Ž][\p{L}]+)/u)?.[1] ?? "Sam";
    const quoted = textRaw.match(/["„“'](.+?)["“”']/)?.[1] ?? textRaw.replace(/^.*?(?:that|že)\s+/i, "");
    return call("send_message", { to, text: quoted });
  }
  if (any(text, ["status", "who is home", "kdo je doma", "washer", "pracka", "temperature", "teplota", "jak je doma", "what s on"]) && has(tools, "house_status")) return call("house_status");
  if (any(text, ["note", "notes", "remember", "research", "email", "poznam", "zapamatuj", "mail"]) && has(tools, "handoff")) return call("handoff", { request: textRaw });
  return null;
}

function phrase(lang: string, name: string, result: string, args: Record<string, unknown>): string {
  const cs = lang === "cs";
  if (result.startsWith("NOT DONE YET")) {
    const summary = result.match(/"(.+)"\. It runs/)?.[1] ?? "";
    return cs ? `Mám ${summary}?` : `Should I ${summary}?`;
  }
  if (result.startsWith("error")) return cs ? "To se nepovedlo." : "That didn't work.";
  let r: any; try { r = JSON.parse(result); } catch { return result; }
  switch (name) {
    case "set_light": return cs ? `Hotovo, ${r.cs}: světlo ${r.light === "on" ? "svítí" : "zhasnuté"}.` : `Done, the ${String(r.room).replace(/_/g, " ")} light is ${r.light}.`;
    case "weather": return cs ? `Teď je zataženo a ${r.now.temperature} stupně, odpoledne slabý déšť, nejvýš ${r.today.high}.` : `It's ${r.now.condition} and ${r.now.temperature} °C now; ${r.today.rain}, high of ${r.today.high}.`;
    case "current_time": return cs ? `Je ${r.time}.` : `It's ${r.time}, ${r.weekday}.`;
    case "house_status": {
      const lit = r.rooms.filter((x: any) => x.light === "on").map((x: any) => (cs ? x.cs : String(x.room).replace(/_/g, " ")));
      const home = r.people.filter((p: any) => p.home).map((p: any) => p.name).join(", ");
      return cs ? `Doma je ${home}. Svítí: ${lit.join(", ") || "nic"}. Pračka: dopráno.` : `${home} is home. Lights on: ${lit.join(", ") || "none"}. The washer ${r.appliances.washer}.`;
    }
    case "send_message": return cs ? `Posláno.` : `Sent to ${args.to}.`;
    default: return result.slice(0, 300);
  }
}

export const demoProvider: Provider = {
  id: "demo",
  name: "Demo model (offline)",
  async chat(req: ProviderRequest): Promise<ProviderResponse> {
    const lastUser = [...req.messages].reverse().find((m) => m.role === "user");
    const lang = guessLang(lastUser?.content ?? "");
    const last = req.messages[req.messages.length - 1];
    if (last.role === "tool") {
      const assistant = [...req.messages].reverse().find((m) => m.role === "assistant" && m.toolCalls?.length);
      const args = (assistant?.role === "assistant" && assistant.toolCalls?.find((c) => c.id === last.toolCallId)?.args) || {};
      return { text: phrase(lang, last.name, last.content, args), toolCalls: [] };
    }
    if (req.system.includes("The user confirmed")) return { text: lang === "cs" ? "Hotovo." : "Done.", toolCalls: [] };
    if (req.system.includes("You are the announcer")) {
      const ev = ((lastUser?.content ?? "").split("\n").find((l) => l.startsWith("Event: ")) ?? "").slice(7);
      return { text: ev.charAt(0).toUpperCase() + ev.slice(1) + (ev.endsWith(".") ? "" : "."), toolCalls: [] };
    }
    const c = intent(lastUser?.content ?? "", req.tools);
    if (c) return { text: "", toolCalls: [c] };
    if (!req.tools.some((t) => t.name === "handoff") && req.tools.length > 0 && req.system.includes("deep")) {
      return { text: lang === "cs" ? `(Ukázkový důkladný agent) Podíval bych se na: ${lastUser?.content}` : `(Demo deep agent) I would look into: ${lastUser?.content}`, toolCalls: [] };
    }
    return {
      text: lang === "cs"
        ? "V ukázkovém režimu rozumím světlům, počasí, času, stavu domu a posílání zpráv. Zkus třeba „rozsviť v kuchyni“."
        : "In demo mode I understand lights, weather, time, the house status and sending messages. Try \"turn on the kitchen light\".",
      toolCalls: [],
    };
  },
};

const demoAi: Module = {
  id: "demo-ai",
  name: "Demo model",
  description: "A pretend model that runs offline and understands a few requests, for the demo mode and tests.",
  category: "demo",
  help: 'A pretend model that runs offline and understands a few requests (lights, weather, time). Useful for trying the app and for tests; real agents use Gemini, Anthropic, OpenAI-compatible models or Claude Code.',
  providers: [demoProvider],
};

export default demoAi;
