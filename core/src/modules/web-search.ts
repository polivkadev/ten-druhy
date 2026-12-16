// Web search for the agents: web_search (a question answered from the web, with sources) and web_fetch (read
// one page as plain text). Search engines: Gemini with Google Search (uses the Gemini module's key, nothing new
// to sign up for), Brave Search (free tier, needs its own key) or a self-hosted SearXNG.
// web_fetch refuses addresses inside the local network unless allowed, so a page can't steer an agent into
// reading the router or Home Assistant.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { App } from "../app.ts";
import type { Module, Tool } from "../types.ts";

let app: App | null = null;
const geminiConfig = () => { const g = app?.registry.get("gemini"); return g && app!.settings.enabledModules().includes("gemini") ? app!.registry.config(g) : null; };

function engineOf(config: Record<string, unknown>): "gemini" | "brave" | "searxng" | null {
  const e = String(config.engine || "auto");
  if (e !== "auto") return e as any;
  if (geminiConfig()?.apiKey) return "gemini";
  if (config.braveKey) return "brave";
  if (config.searxngUrl) return "searxng";
  return null;
}

async function getJson(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json() as Promise<any>;
}

export async function search(query: string, config: Record<string, unknown>, lang: string) {
  const engine = engineOf(config);
  if (!engine) throw new Error("no search engine: turn on the Gemini module, or set a Brave key or a SearXNG address");
  if (engine === "gemini") {
    const g = geminiConfig();
    if (!g?.apiKey) throw new Error("the Gemini module isn't on or has no key");
    const base = String(g.baseUrl || "https://generativelanguage.googleapis.com/v1beta");
    const d = await getJson(`${base}/models/${String(config.model || "gemini-3.5-flash")}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": String(g.apiKey), "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `Search the web and answer briefly and factually, with dates where they matter, in ${lang === "cs" ? "Czech" : lang === "en" ? "English" : "the language of the question"}. Say when sources disagree or nothing reliable was found.\n\nQuestion: ${query}` }] }],
        tools: [{ google_search: {} }],
      }),
    });
    const c = d.candidates?.[0];
    const answer = (c?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
    const sources = (c?.groundingMetadata?.groundingChunks ?? []).map((x: any) => x.web).filter(Boolean).slice(0, 6).map((w: any) => ({ title: w.title, url: w.uri }));
    return { engine, answer, sources };
  }
  if (engine === "brave") {
    if (!config.braveKey) throw new Error("set the Brave Search API key");
    const d = await getJson(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=6${lang ? `&search_lang=${lang}` : ""}`,
      { headers: { "x-subscription-token": String(config.braveKey), accept: "application/json" } });
    return { engine, results: (d.web?.results ?? []).slice(0, 6).map((r: any) => ({ title: r.title, url: r.url, snippet: String(r.description ?? "").replace(/<[^>]+>/g, "") })) };
  }
  const base = String(config.searxngUrl || "").replace(/\/$/, "");
  if (!base) throw new Error("set the SearXNG address");
  const d = await getJson(`${base}/search?q=${encodeURIComponent(query)}&format=json${lang ? `&language=${lang}` : ""}`, { headers: { accept: "application/json" } });
  return { engine, results: (d.results ?? []).slice(0, 6).map((r: any) => ({ title: r.title, url: r.url, snippet: r.content })) };
}

const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd][0-9a-f]{2}:/i, /^fe80:/i, /^::ffff:(127|10|192\.168)\./i];
export async function isPrivateHost(host: string) {
  if (/^localhost$|\.local$|\.lan$|\.internal$|\.home$/i.test(host)) return true;
  const addrs = isIP(host) ? [host] : await lookup(host, { all: true }).then((x) => x.map((a) => a.address)).catch(() => []);
  return !addrs.length || addrs.some((a) => PRIVATE.some((re) => re.test(a)));
}

/** A page as readable text: no scripts, styles or navigation chrome, at most maxChars */
export function pageText(html: string, maxChars = 8000) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
  const body = html
    .replace(/<(head|title|script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  return { title: title.replace(/\s+/g, " "), text: body.length > maxChars ? `${body.slice(0, maxChars)}…` : body };
}

export async function fetchPage(url: string, config: Record<string, unknown>) {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("not a valid address"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("only http and https addresses");
  if (!config.allowPrivate && await isPrivateHost(u.hostname)) throw new Error("addresses inside the local network aren't allowed");
  const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "TenDruhy/0.1 (+https://druhy.polivka.dev)", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" } });
  if (!config.allowPrivate && r.url && await isPrivateHost(new URL(r.url).hostname)) throw new Error("it redirected into the local network");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = r.headers.get("content-type") ?? "";
  const raw = (await r.text()).slice(0, 2_000_000);
  const max = Number(config.maxChars || 8000);
  if (/html/i.test(type) || /^\s*</.test(raw)) return { url: r.url || url, ...pageText(raw, max) };
  return { url: r.url || url, title: "", text: raw.length > max ? `${raw.slice(0, max)}…` : raw };
}

const webSearch: Module = {
  id: "web-search",
  name: "Web search",
  description: "Lets agents search the web (web_search) and read a page (web_fetch).",
  category: "tools",
  help: "Lets agents look things up on the web: `web_search` answers a question from the web with its sources, `web_fetch` reads one page as text. By default it uses Gemini with Google Search through the Gemini module's key, so there's nothing new to sign up for; Brave Search (free tier, own key) and a self-hosted SearXNG work too. Pages inside your home network can't be read unless you allow it.",
  settings: {
    engine: { label: "Search engine", type: "string", default: "auto", help: "auto (Gemini if it's on, else Brave, else SearXNG), gemini, brave or searxng." },
    model: { label: "Gemini model for searching", type: "string", default: "gemini-3.5-flash" },
    braveKey: { label: "Brave Search API key", type: "string", secret: true, env: "BRAVE_API_KEY", help: "Free tier at api-dashboard.search.brave.com." },
    searxngUrl: { label: "SearXNG address", type: "string", default: "", help: "Your own SearXNG with the JSON format enabled, e.g. http://searxng:8080" },
    maxChars: { label: "Longest page text for web_fetch", type: "number", default: 8000 },
    allowPrivate: { label: "Allow reading addresses inside the home network", type: "boolean", default: false },
  },
  init(a) { app = a; },
  tools: (config): Tool[] => [
    {
      name: "web_search",
      description: "Search the web for current or outside facts (news, opening hours, prices, events, how-tos, anything not in the house or your notes). Returns an answer with its sources, or a list of results. Mention the source when it matters.",
      kind: "read",
      parameters: { type: "object", properties: { query: { type: "string", description: "what to find out, as a full question" } }, required: ["query"] },
      async run(args, ctx) { return search(String(args.query ?? ""), config, ctx.lang ?? app?.settings.lang() ?? "en"); },
    },
    {
      name: "web_fetch",
      description: "Read one web page (an http/https address) as plain text, e.g. a source from web_search or a link someone sent.",
      kind: "read",
      parameters: { type: "object", properties: { url: { type: "string", description: "the address" } }, required: ["url"] },
      async run(args) { return fetchPage(String(args.url ?? ""), config); },
    },
  ],
};

export default webSearch;
