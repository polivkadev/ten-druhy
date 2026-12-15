// Ten druhý admin UI. Plain JS, no build. Talks only to the server's /v1 API with an admin key.
import { translateDom, tr } from "/admin/i18n.js";
const $app = document.getElementById("app");
let LANG = (navigator.language || "en").startsWith("cs") ? "cs" : "en";
// Everything that appears on the page is translated (Czech), including toasts and late updates
new MutationObserver((muts) => { if (LANG !== "cs") return; for (const m of muts) for (const n of m.addedNodes) { if (n.nodeType === 1) translateDom(n, LANG); else if (n.nodeType === 3 && n.parentElement) translateDom(n.parentElement, LANG); } })
  .observe(document.body, { childList: true, subtree: true });
let KEY = "";
try { KEY = localStorage.getItem("td-admin-key") || ""; } catch {}

// ---------- helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
async function api(method, path, body) {
  const r = await fetch(path.replace(/^\/v1\//, "/admin/api/"), { method, headers: { ...(KEY ? { authorization: `Bearer ${KEY}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { logout(); throw new Error("Your admin key isn't valid."); }
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
function toast(msg) { msg = tr(msg, LANG); const t = h("div", { class: "toast", role: "status" }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }
async function guard(fn, okMsg) { try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message); } }
const fmt = (iso) => iso ? new Date(iso).toLocaleString() : "";
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
function logout() { KEY = ""; proxyOk = false; try { localStorage.removeItem("td-admin-key"); } catch {} render(); }
function field(label, input) { return h("label", {}, label, input); }
function jsonInput(id, value) { return h("textarea", { id, class: "code", rows: 4 }, JSON.stringify(value ?? null, null, 2)); }
function readJson(id) { const v = document.getElementById(id).value.trim(); return v ? JSON.parse(v) : null; }

// ---------- pages ----------
// Navigation, grouped by what you're doing
const NAV = [
  { group: "", items: [["map", "Map"], ["home", "Overview"], ["try", "Try it"], ["traces", "Activity"]] },
  { group: "Brain", items: [["agents", "Agents"], ["rules", "Routing rules"], ["personas", "Personas"]] },
  { group: "Abilities", items: [["tools", "Tools"], ["custom", "Custom tools"], ["reminders", "Reminders"]] },
  { group: "Connections", items: [["endpoints", "Endpoints"], ["whatsapp", "WhatsApp"]] },
  { group: "House", items: [["notifications", "Notifications"], ["house", "House plan"]] },
  { group: "People & access", items: [["users", "Users & keys"]] },
  { group: "System", items: [["modules", "Modules"], ["profile", "Profile"], ["docs", "Docs"]] },
];
let attention = 0; // modules that are on but not set up

let mapOn = false;
function shell(page, content) {
  const full = page === "map";
  const layout = h("div", { class: `layout${full ? " drawer" : ""}` });
  const close = () => layout.classList.remove("menu-open");
  layout.append(
    h("button", { type: "button", class: "menu-toggle", "aria-label": "Menu", onclick: () => layout.classList.toggle("menu-open") }, h("span"), h("span"), h("span")),
    h("div", { class: "menu-shade", onclick: close }),
    h("nav", { class: "side", "aria-label": "Sections", onclick: (e) => { if (e.target.closest("a")) close(); } },
      h("div", { class: "brand" }, h("span", { class: "ring", "aria-hidden": "true" }), "Ten druhý"),
      NAV.map((g) => h("div", { class: "navgroup" }, g.group ? h("span", {}, g.group) : null,
        g.items.filter(([id]) => id !== "map" || mapOn).map(([id, name]) => h("a", { href: `#${id}`, class: page === id ? "on" : "", "aria-current": page === id ? "page" : null },
          name, id === "modules" && attention ? h("span", { class: "badge", title: "Modules that need setup" }, attention) : null)))),
      h("div", { class: "foot" },
        h("a", { href: "#", onclick: (e) => { e.preventDefault(); setLang(LANG === "cs" ? "en" : "cs"); } }, LANG === "cs" ? "English" : "Čeština"),
        h("a", { href: "#", onclick: (e) => { e.preventDefault(); logout(); } }, "Sign out"))),
    h("main", { class: full ? "full" : null }, content));
  return layout;
}

/** The header of every page: what it is, what it's for, where to read more */
function pageHead(title, lead, opts = {}) {
  return h("div", { class: "head" },
    h("div", { class: "intro" }, h("h1", {}, title), lead ? h("p", { class: "lead" }, lead) : null,
      opts.docs ? h("a", { href: `#docs/${opts.docs}`, class: "small" }, "How this works") : null),
    opts.actions ? h("div", { class: "actions" }, opts.actions) : null);
}

function login() {
  const input = h("input", { id: "key", type: "password", placeholder: "td_…", autocomplete: "current-password" });
  return h("div", { class: "login card" },
    h("h1", {}, "Ten druhý"), h("p", { class: "sub" }, "Enter an admin API key. The first start of the server prints one (and keeps a copy in data/admin-key.txt)."),
    h("form", { onsubmit: async (e) => { e.preventDefault(); KEY = input.value.trim(); try { await api("GET", "/v1/settings"); localStorage.setItem("td-admin-key", KEY); render(); } catch (err) { toast(err.message); } } },
      h("div", { class: "row" }, input, h("button", { class: "primary" }, "Sign in"))));
}

// Try it: a chat that shows the trace of each answer
const chatLog = [];
async function pageTry() {
  const out = h("div", { class: "chat" });
  const draw = () => out.replaceChildren(...chatLog.map((m) => h("div", { class: `bubble ${m.me ? "me" : "bot"}` }, m.text, m.meta ? h("div", { class: "small muted" }, m.meta, " · ", h("a", { href: `#traces/${m.turn}` }, "trace")) : null)));
  draw();
  const text = h("input", { id: "try-text", placeholder: "turn on the kitchen light · co mám dneska v kalendáři?", autocomplete: "off" });
  const channel = h("input", { id: "try-channel", value: "chat" });
  const user = h("input", { id: "try-user", placeholder: "(none)" });
  const send = async (e) => {
    e.preventDefault();
    const t = text.value.trim(); if (!t) return;
    chatLog.push({ me: true, text: t }); text.value = ""; draw();
    await guard(async () => {
      const r = await api("POST", "/v1/turn", { channel: channel.value || "chat", user: user.value || undefined, session: "admin-try", text: t, wait: 60000 });
      chatLog.push({ text: r.answer ?? `(${r.status})`, meta: `${r.agent ?? "-"} · rule ${r.rule ?? "default"}${r.confirmation ? " · waiting for yes" : ""}`, turn: r.turnId });
      if (r.followUp) {
        const t2 = await waitTurn(r.followUp);
        chatLog.push({ text: t2.answer ?? `(${t2.status})`, meta: `${t2.agent} · late answer`, turn: r.followUp });
      }
      draw();
    });
  };
  return [pageHead("Try it", "Talk to the assistant as a channel would. Each answer links to its trace."),
    h("div", { class: "card" }, out, h("form", { onsubmit: send, class: "grid3" }, field("Message", text), field("Channel", channel), field("User id", user)), h("div", { class: "row" }, h("button", { class: "primary", onclick: send }, "Send")))];
}
async function waitTurn(id) {
  for (let i = 0; i < 240; i++) { const t = await api("GET", `/v1/turns/${id}`); if (t.status !== "pending" && t.status !== "running") return t; await new Promise((r) => setTimeout(r, 500)); }
  return { status: "still pending" };
}

// Traces
async function pageTraces(id) {
  if (id) return traceDetail(id);
  const rows = await api("GET", "/v1/turns?limit=100");
  return [pageHead("Traces", "Every request: which rule fired, which agent answered, how long it took."),
    h("div", { class: "card tbl" }, h("table", {},
      h("thead", {}, h("tr", {}, ["When", "Channel", "User", "Request", "Answer", "Agent", "Rule", "ms", ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, rows.map((t) => h("tr", { class: "click", onclick: () => { location.hash = `traces/${t.id}`; } },
        h("td", { class: "small" }, fmt(t.created)), h("td", {}, t.channel), h("td", {}, t.user_id ?? ""), h("td", {}, t.text.slice(0, 80)),
        h("td", {}, (t.answer ?? "").slice(0, 90)), h("td", {}, t.agent ?? ""), h("td", {}, t.rule ?? "default"), h("td", { class: "mono" }, t.ms ?? ""),
        h("td", {}, h("span", { class: `chip ${t.status}` }, t.status)))))))];
}
async function traceDetail(id) {
  const t = await api("GET", `/v1/turns/${id}`);
  const steps = (t.trace ?? []).map((s) => {
    let body;
    if (s.type === "route") body = [h("div", {}, `→ agent `, h("b", {}, s.agent), ` (rule ${s.rule ?? "default"})`), s.checked?.length ? h("div", { class: "small muted" }, s.checked.map((c) => `${c.rule}: ${c.matched ? "✓" : "✗"} ${c.why}`).join(" · ")) : null];
    else if (s.type === "model") body = [h("div", {}, h("b", {}, `${s.provider}/${s.model}`), ` · ${s.ms} ms`, s.usage ? ` · ${s.usage.input}→${s.usage.output} tokens` : ""), s.text ? h("div", {}, s.text) : null, s.toolCalls?.length ? h("pre", {}, s.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join("\n")) : null];
    else if (s.type === "tool") body = [h("div", {}, h("b", {}, s.name), " ", h("span", { class: `chip ${s.kind}` }, s.kind || "?"), s.ms !== undefined ? ` · ${s.ms} ms` : "", s.pending ? " · waiting for yes" : "", s.confirmed ? " · confirmed" : ""), h("pre", {}, `args: ${JSON.stringify(s.args)}\n${s.error ? `error: ${s.error}` : s.summary ? `asks: ${s.summary}` : `result: ${s.result ?? ""}`}`)];
    else if (s.type === "handoff") body = h("div", {}, `${s.from ?? ""} → ${s.to ?? ""}: ${s.request ?? ""}`);
    else body = h("pre", {}, JSON.stringify(s, null, 2));
    return h("div", { class: `step ${s.type}` }, h("div", { class: "k" }, s.type), h("div", {}, body));
  });
  return [h("div", { class: "head" }, h("h1", {}, "Trace"), h("a", { href: "#traces" }, "← all traces")),
    h("div", { class: "card" }, h("div", { class: "grid3" },
      h("div", {}, h("div", { class: "muted small" }, "Request"), t.text), h("div", {}, h("div", { class: "muted small" }, "Answer"), t.answer ?? t.error ?? ""),
      h("div", {}, h("div", { class: "muted small" }, "Status"), h("span", { class: `chip ${t.status}` }, t.status), ` ${t.ms ?? ""} ms · ${t.channel} · ${t.session_id}`))),
    h("div", { class: "timeline" }, steps)];
}

// Agents
async function pageAgents() {
  const [s, mods, tools] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/modules"), api("GET", "/v1/tools")]);
  const agents = s.agents ?? [], personas = s.personas ?? [];
  const providers = mods.filter((m) => m.enabled).flatMap((m) => m.providers.map((p) => p.id));
  const toolNames = tools.map((t) => t.name);
  const forms = agents.map((a, i) => agentForm(a, i, providers, personas, toolNames, agents));
  const save = () => guard(async () => {
    const next = forms.map((f) => f.read()).filter(Boolean);
    await api("PUT", "/v1/settings/agents", { value: next });
  }, "Agents saved");
  const add = () => { agents.push({ id: `agent${agents.length + 1}`, name: "New agent", provider: providers[0] ?? "demo", model: "", tools: ["*"], mode: "sync", memory: "session", maxSteps: 4, timeoutMs: 20000 }); render(); };
  return [pageHead("Agents", "Each agent is a model with its own instructions, tools and time budget. Rules decide which one answers; a fast agent can hand over to another.", { actions: [h("button", { onclick: add }, "Add agent"), h("button", { class: "primary", onclick: save }, "Save")] }),
    h("div", { class: "list" }, forms.map((f) => f.el))];
}
function agentForm(a, i, providers, personas, toolNames, agents) {
  const id = (k) => `ag-${i}-${k}`;
  let removed = false;
  const toolBoxes = ["*", ...toolNames].map((t) => h("label", { class: "inline" }, h("input", { type: "checkbox", id: id(`tool-${t}`), checked: a.tools?.includes(t) }), t === "*" ? "all tools" : t));
  const el = h("div", { class: "item" },
    h("div", { class: "spread" }, h("h2", {}, a.name || a.id), h("button", { class: "small danger", onclick: () => { removed = true; el.remove(); } }, "Remove")),
    h("div", { class: "grid3" },
      field("Id", h("input", { id: id("id"), value: a.id })), field("Name", h("input", { id: id("name"), value: a.name })),
      field("Provider", h("select", { id: id("provider") }, [...new Set([...providers, a.provider])].map((p) => h("option", { value: p, selected: p === a.provider }, p)))),
      field("Model", h("input", { id: id("model"), value: a.model })),
      field("Persona", h("select", { id: id("persona") }, h("option", { value: "" }, "(default)"), personas.map((p) => h("option", { value: p.id, selected: p.id === a.persona }, p.name)))),
      field("Hands over to", h("select", { id: id("handoff") }, h("option", { value: "" }, "(nobody)"), agents.filter((x) => x.id !== a.id).map((x) => h("option", { value: x.id, selected: x.id === a.handoffTo }, x.name || x.id)))),
      field("Mode", h("select", { id: id("mode") }, ["sync", "async"].map((m) => h("option", { value: m, selected: m === a.mode }, m === "sync" ? "sync: answers in the same call" : "async: answers later")))),
      field("Memory", h("select", { id: id("memory") }, ["session", "none"].map((m) => h("option", { value: m, selected: m === a.memory }, m)))),
      field("Temperature", h("input", { id: id("temp"), type: "number", step: "0.1", value: a.temperature ?? "" })),
      field("Max steps", h("input", { id: id("steps"), type: "number", value: a.maxSteps })), field("Timeout (ms)", h("input", { id: id("timeout"), type: "number", value: a.timeoutMs })),
      field("Max tokens", h("input", { id: id("tokens"), type: "number", value: a.maxTokens ?? "" }))),
    field("Instructions (added after the persona)", h("textarea", { id: id("instr") }, a.instructions ?? "")),
    h("div", {}, h("div", { class: "muted small" }, "Tools"), h("div", { class: "row" }, toolBoxes)));
  const num = (k) => { const v = document.getElementById(id(k)).value; return v === "" ? undefined : Number(v); };
  return {
    el,
    read: () => removed ? null : {
      id: document.getElementById(id("id")).value.trim(), name: document.getElementById(id("name")).value.trim(),
      provider: document.getElementById(id("provider")).value, model: document.getElementById(id("model")).value.trim(),
      persona: document.getElementById(id("persona")).value || undefined, handoffTo: document.getElementById(id("handoff")).value || undefined,
      mode: document.getElementById(id("mode")).value, memory: document.getElementById(id("memory")).value,
      temperature: num("temp"), maxSteps: num("steps") ?? 4, timeoutMs: num("timeout") ?? 20000, maxTokens: num("tokens"),
      instructions: document.getElementById(id("instr")).value.trim() || undefined,
      tools: ["*", ...toolNames].filter((t) => document.getElementById(id(`tool-${t}`)).checked),
    },
  };
}

// Rules + tester
async function pageRules() {
  const s = await api("GET", "/v1/settings");
  const rules = s.rules ?? [], agents = s.agents ?? [];
  const container = h("div", { class: "list" });
  const draw = () => container.replaceChildren(...rules.map((r, i) => ruleItem(r, i, rules, agents, draw)));
  draw();
  const save = () => guard(async () => { await api("PUT", "/v1/settings/rules", { value: rules.map(readRule) }); }, "Rules saved");
  const add = () => { rules.push({ id: `rule${rules.length + 1}`, name: "", enabled: true, agent: agents[0]?.id, match: {} }); draw(); };
  const defSel = h("select", { id: "def-agent", onchange: (e) => guard(() => api("PUT", "/v1/settings/router.defaultAgent", { value: e.target.value }), "Default agent saved") },
    agents.map((a) => h("option", { value: a.id, selected: a.id === s["router.defaultAgent"] }, a.name || a.id)));
  // tester
  const tText = h("input", { id: "t-text", placeholder: "What would someone say?" }), tChan = h("input", { id: "t-chan", value: "voice" }), tUser = h("input", { id: "t-user" }), tHour = h("input", { id: "t-hour", type: "number", min: 0, max: 23, placeholder: "now" });
  const tOut = h("div", {});
  const test = (e) => { e.preventDefault(); guard(async () => {
    const r = await api("POST", "/v1/router/test", { text: tText.value, channel: tChan.value, user: tUser.value || undefined, hour: tHour.value === "" ? undefined : Number(tHour.value) });
    tOut.replaceChildren(h("p", {}, "→ ", h("b", {}, r.agent), r.rule ? ` (rule “${r.rule.name || r.rule.id}”)` : " (default agent)"),
      h("div", { class: "small muted" }, r.checked.map((c) => h("div", {}, `${c.matched ? "✓" : "✗"} ${c.rule}: ${c.why}`))));
  }); };
  return [pageHead("Routing rules", "Checked from the top; the first rule that matches picks the agent. All conditions of a rule must hold; empty ones are ignored. Unsaved changes are tested only after saving.", { actions: [h("button", { onclick: add }, "Add rule"), h("button", { class: "primary", onclick: save }, "Save")] }),
    h("div", { class: "card" }, h("h2", {}, "Which rule fires?"), h("form", { onsubmit: test, class: "grid3" }, field("Message", tText), field("Channel", tChan), field("User", tUser), field("Hour (0–23)", tHour), h("div", { class: "row" }, h("button", { class: "primary" }, "Test"))), tOut),
    container,
    h("div", { class: "card" }, field("If nothing matches, use", defSel))];
}
function ruleItem(r, i, rules, agents, redraw) {
  const id = (k) => `ru-${i}-${k}`;
  r._i = i;
  const move = (d) => { const j = i + d; if (j < 0 || j >= rules.length) return; syncAll(rules); rules.splice(i, 1); rules.splice(j, 0, r); redraw(); };
  return h("div", { class: "item" },
    h("div", { class: "spread" },
      h("label", { class: "inline" }, h("input", { type: "checkbox", id: id("on"), checked: r.enabled }), h("b", {}, `${i + 1}. `), h("input", { id: id("name"), value: r.name, placeholder: "What this rule is for", style: "min-width:260px" })),
      h("div", { class: "row" }, h("button", { class: "small", onclick: () => move(-1), "aria-label": "Move up" }, "↑"), h("button", { class: "small", onclick: () => move(1), "aria-label": "Move down" }, "↓"),
        h("button", { class: "small danger", onclick: () => { syncAll(rules); rules.splice(i, 1); redraw(); } }, "Remove"))),
    h("div", { class: "grid3" },
      field("Id", h("input", { id: id("id"), value: r.id })),
      field("Agent", h("select", { id: id("agent") }, agents.map((a) => h("option", { value: a.id, selected: a.id === r.agent }, a.name || a.id)))),
      field("Channels (comma-separated)", h("input", { id: id("ch"), value: (r.match.channels ?? []).join(", ") })),
      field("Users", h("input", { id: id("us"), value: (r.match.users ?? []).join(", ") })),
      field("Keywords or phrases", h("input", { id: id("kw"), value: (r.match.keywords ?? []).join(", ") })),
      field("Regex", h("input", { id: id("re"), value: r.match.regex ?? "" })),
      field("Hours from–to (e.g. 22–7)", h("input", { id: id("hr"), value: r.match.hours ? r.match.hours.join("–") : "" }))));
}
function syncAll(rules) { rules.forEach((r) => { if (document.getElementById(`ru-${r._i}-id`)) Object.assign(r, readRule(r)); }); }
function readRule(r) {
  const g = (k) => document.getElementById(`ru-${r._i}-${k}`);
  if (!g("id")) { const { _i, ...rest } = r; return rest; }
  const hours = g("hr").value.split(/[–-]/).map((x) => x.trim()).filter(Boolean).map(Number);
  const match = {};
  if (list(g("ch").value).length) match.channels = list(g("ch").value);
  if (list(g("us").value).length) match.users = list(g("us").value);
  if (list(g("kw").value).length) match.keywords = list(g("kw").value);
  if (g("re").value.trim()) match.regex = g("re").value.trim();
  if (hours.length === 2) match.hours = hours;
  return { id: g("id").value.trim(), name: g("name").value.trim(), enabled: g("on").checked, agent: g("agent").value, match };
}

// Personas
async function pagePersonas() {
  const s = await api("GET", "/v1/settings");
  const personas = s.personas ?? [];
  const items = personas.map((p, i) => {
    const styles = Object.entries(p.styles ?? {});
    return h("div", { class: "item" },
      h("div", { class: "grid2" }, field("Id", h("input", { id: `pe-${i}-id`, value: p.id })), field("Name", h("input", { id: `pe-${i}-name`, value: p.name }))),
      field("Character (the base of every prompt)", h("textarea", { id: `pe-${i}-text`, rows: 6 }, p.text)),
      field("Style per channel kind (JSON: {\"voice\": \"…\", \"chat\": \"…\", \"written\": \"…\"})", jsonInput(`pe-${i}-styles`, Object.fromEntries(styles))),
      h("div", {}, h("button", { class: "small danger", onclick: () => { personas.splice(i, 1); render(); } }, "Remove")));
  });
  const save = () => guard(async () => {
    const next = personas.map((_, i) => ({ id: document.getElementById(`pe-${i}-id`).value.trim(), name: document.getElementById(`pe-${i}-name`).value.trim(), text: document.getElementById(`pe-${i}-text`).value, styles: readJson(`pe-${i}-styles`) ?? {} }));
    await api("PUT", "/v1/settings/personas", { value: next });
    await api("PUT", "/v1/settings/personas.default", { value: document.getElementById("pe-default").value });
  }, "Personas saved");
  return [pageHead("Personas", "The character every agent speaks with. The channel's style block is added (channels map to a style in Modules → channel settings, e.g. voice → short and spoken).", { actions: [h("button", { onclick: () => { personas.push({ id: `persona${personas.length + 1}`, name: "New", text: "", styles: { voice: "", chat: "", written: "" } }); render(); } }, "Add persona"), h("button", { class: "primary", onclick: save }, "Save")] }),
    h("div", { class: "card" }, field("Default persona", h("select", { id: "pe-default" }, personas.map((p) => h("option", { value: p.id, selected: p.id === s["personas.default"] }, p.name))))),
    h("div", { class: "list" }, items)];
}

// Tools
async function pageTools() {
  const tools = await api("GET", "/v1/tools");
  return [pageHead("Tools", "From the enabled modules. read = no side effects · write = changes something · confirm = runs only after a “yes”."),
    h("div", { class: "card tbl" }, h("table", {}, h("thead", {}, h("tr", {}, ["Tool", "Kind", "Module", "What it does"].map((x) => h("th", {}, x)))),
      h("tbody", {}, tools.map((t) => h("tr", {}, h("td", { class: "mono" }, t.name), h("td", {}, h("span", { class: `chip ${t.kind}` }, t.kind)), h("td", {}, t.module), h("td", {}, t.description))))))];
}

// Modules: a catalog grouped by what they're for, each with what it does, where it comes from, its state and its setup
const CATS = [
  ["models", "Models", "Where the agents' intelligence comes from. Turn on at least one and give it a key."],
  ["home", "Home", "Your house: Home Assistant, notifications on the speaker, the house map."],
  ["channels", "Channels", "Ways to talk to Ten druhý besides Home Assistant voice."],
  ["tools", "Tools", "Abilities the agents can use."],
  ["speech", "Speech", "Turning text into speech and back, for phone calls and voice notes."],
  ["demo", "Demo", "For trying Ten druhý without a real house. Turn them off once your setup works."],
  ["other", "Your plugins and others", "Plugins are your own modules, loaded from the plugins folder on the server. They aren't part of Ten druhý."],
];
// Short copy per built-in module, in both languages (plugins use their own description and help)
const MOD_COPY = {
  gemini: { en: ["Google's Gemini models. Key from Google AI Studio."], cs: ["Modely Google Gemini. Klíč z Google AI Studia.", "Modely Google Gemini pro agenty. Klíč získáš v Google AI Studiu. Zároveň přepisuje mluvené dotazy z mikrofonu na mapě domu (každou nahrávku dvakrát, použije se jen při shodě)."] },
  anthropic: { en: ["Claude models through the Anthropic API, paid per use."], cs: ["Modely Claude přes API Anthropicu, placené podle použití.", "Modely Claude přes API Anthropicu, platí se podle použití. Pokud máš předplatné Claude, použij místo toho modul Claude Code."] },
  openai: { en: ["Any OpenAI-compatible API, including local models."], cs: ["Jakékoli API kompatibilní s OpenAI, i lokální modely.", "OpenAI samotné nebo lokální modely přes Ollamu, LM Studio či vLLM. Stačí základní URL, klíč není potřeba."] },
  "claude-code": { en: ["Claude Code as the thorough agent, on a Claude subscription."], cs: ["Claude Code jako důkladný agent, s předplatným Claude.", "Spouští Claude Code (příkaz `claude`, funguje s předplatným Claude) jako agenta. Hodí se na pomalého, důkladného agenta. Nástroje Toho druhého dostává přes MCP, vlastní nástroje na soubory jen ty, které povolíš, třeba Read a Edit ve složce s poznámkami."] },
  "home-assistant": { en: ["Finds, reads and controls devices in Home Assistant."], cs: ["Najde, přečte a ovládá zařízení v Home Assistantu.", "Připojí se k Home Assistantu dlouhodobým tokenem. Agenti pak hledají zařízení podle jména nebo místnosti, čtou jejich stav a volají služby, ale jen v doménách, které povolíš. `infoScripts` jim dovolí spouštět HA skripty, které vrací data (počasí, kalendáře, stav domu). Upozornění i mapa domu používají stejné připojení."] },
  notifications: { en: ["Notifications on the light ring, the speaker and the phone."], cs: ["Upozornění na světelném kroužku, reproduktoru a telefonu.", "Druhy upozornění (pračka doprala, zpráva…) s barvou a větou. Rozsvítí kroužek a řekne to v místnosti, když tam někdo je, jinak pošle notifikaci na telefon nebo hodinky. V tichých hodinách jen svítí. Kdy se upozornění objeví a zmizí, nastavíš na stránce Upozornění."] },
  "house-map": { en: ["A live map of your home at /map."], cs: ["Živá mapa domu na /map.", "Světla tam, kde opravdu jsou, žaluzie na oknech, spotřebiče, robotický vysavač, kalendář. Rodina může přepínat to, co je na mapě, nic jiného. Plán domu upravíš na stránce Mapa domu; mapa může mít i vlastní adresu a vzhled."] },
  endpoints: { en: ["Your own webhooks: Twilio, WhatsApp Cloud API, shortcuts…"], cs: ["Vlastní webhooky: Twilio, WhatsApp Cloud API, zkratky…", "Tvoje webhooky na `/v1/hooks/<id>` pro jakoukoli službu: hovory a SMS přes Twilio, WhatsApp Cloud API, zkratky v telefonu, n8n. Popíšeš, kde je text, kdo smí volat, co odpovědět a jak poslat pozdní odpověď; předvolby vyplní většinu za tebe."] },
  whatsapp: { en: ["WhatsApp through a linked device on your own number."], cs: ["WhatsApp přes propojené zařízení na vlastním čísle.", "Ten druhý se přihlásí k WhatsApp číslu jako propojené zařízení (jako WhatsApp Web): zdarma a bez účtu u Mety, ale neoficiálně. Odpovídá jen povoleným číslům. Propojíš ho QR kódem na stránce WhatsApp."] },
  clock: { en: ["The current date and time."], cs: ["Aktuální datum a čas.", "Dává agentům aktuální datum a čas ve tvém časovém pásmu. Není co nastavovat, pokud server neběží v jiném pásmu."] },
  "custom-tools": { en: ["Tools without code, and MCP servers."], cs: ["Vlastní nástroje bez programování a MCP servery.", "Nástroje bez kódu: zavolat API, spustit službu Home Assistantu nebo program na serveru; nebo připojit MCP server a použít všechny jeho nástroje. U každého nástroje řekneš, jestli jen čte, něco mění, nebo se nejdřív zeptá."] },
  reminders: { en: ["Reminders and repeating tasks."], cs: ["Připomínky a opakované úkoly.", "Agenti umí nastavit připomínky a opakované úkoly („připomeň mi to v 7“, „každé pondělí shrň můj týden“). Přijdou tam, kde vznikly: na reproduktor, který to slyšel, do WhatsApp chatu."] },
  "speech-hlas": { en: ["Text to speech and back, through a Hlas server."], cs: ["Převod textu na řeč a zpět přes server Hlas.", "Řeč přes server Hlas (nebo jiný se stejným API ve stylu OpenAI): hlas pro telefonáty a hlášení, přepis hlasovek z WhatsAppu."] },
  "demo-house": { en: ["A pretend house for trying things out."], cs: ["Smyšlený dům na vyzkoušení.", "Smyšlený dům v paměti (čtyři místnosti, světla, pračka, dva lidé), abys mohl Toho druhého zkusit bez Home Assistantu. Až připojíš skutečný dům, vypni ho."] },
  "demo-ai": { en: ["A pretend model that works offline."], cs: ["Smyšlený model, funguje offline.", "Model, který běží offline a rozumí pár požadavkům (světla, počasí, čas). Na vyzkoušení a do testů; skuteční agenti používají Gemini, Anthropic, OpenAI-kompatibilní modely nebo Claude Code."] },
};
const modSummary = (m) => (MOD_COPY[m.id]?.[LANG] ?? MOD_COPY[m.id]?.en)?.[0] ?? m.description;
const modHelp = (m) => (LANG === "cs" ? MOD_COPY[m.id]?.cs?.[1] : null) ?? m.help ?? m.description;
// settings that have their own page; the module's detail links there instead of showing raw JSON
const MOD_PAGE = { notifications: ["notifications", "Notifications", ["kinds", "remindWhen"]], endpoints: ["endpoints", "Endpoints", ["endpoints"]], "custom-tools": ["custom", "Custom tools", ["tools", "mcpServers"]], whatsapp: ["whatsapp", "WhatsApp", ["allowed"]], "house-map": ["house", "House map", []], reminders: ["reminders", "Reminders", []] };
const openMods = new Set();
let modFilter = "all";
async function pageModules() {
  const [mods, s] = await Promise.all([api("GET", "/v1/modules"), api("GET", "/v1/settings")]);
  const enabled = new Set(s["modules.enabled"] ?? []);
  for (const m of mods) if (enabled.has(m.id) && m.missing?.length) openMods.add(m.id);
  const nOn = mods.filter((m) => enabled.has(m.id)).length;
  const show = (m) => modFilter === "all" || (modFilter === "on") === enabled.has(m.id);
  const sections = CATS.map(([cat, title, lead]) => {
    const list = mods.filter((m) => (m.source === "plugin" ? "other" : m.category ?? "other") === cat).filter(show);
    if (!list.length) return null;
    return h("section", { class: "modgroup" }, h("div", { class: "modgroup-head" }, h("h2", {}, title), h("p", {}, lead)), h("div", { class: "modlist" }, list.map((m) => moduleRow(m, s, enabled))));
  });
  const seg = (id, label) => h("button", { type: "button", "aria-pressed": String(modFilter === id), onclick: () => { modFilter = id; render(); } }, label);
  return [pageHead("Modules", "Everything beyond the core is a module. Switch on what you use; click a module to see what it does and set it up.", { docs: "modules.md" }),
    attention ? h("div", { class: "notice" }, `${attention} module${attention > 1 ? "s are" : " is"} on but not set up yet.`) : null,
    h("div", { class: "modbar" }, h("span", { class: "muted" }, `${nOn} ${LANG === "cs" ? "zapnuto" : "on"} · ${mods.length - nOn} ${LANG === "cs" ? "vypnuto" : "off"}`),
      h("div", { class: "seg", role: "group", "aria-label": "Show" }, seg("all", "All"), seg("on", "On"), seg("off", "Off"))),
    sections];
}
function moduleRow(m, s, enabled) {
  const cur = s[`modules.${m.id}`] ?? {};
  const on = enabled.has(m.id);
  const open = openMods.has(m.id);
  const page = MOD_PAGE[m.id];
  const fields = Object.entries(m.settings ?? {}).filter(([k]) => !page?.[2].includes(k));
  const needs = on && m.missing?.length;
  const toggle = h("label", { class: "switch", title: on ? "Turn off" : "Turn on" },
    h("input", { type: "checkbox", checked: on, "aria-label": `${m.name}: on or off`, onchange: (e) => guard(async () => {
      const next = new Set(enabled); e.target.checked ? next.add(m.id) : next.delete(m.id);
      await api("PUT", "/v1/settings/modules.enabled", { value: [...next] }); render();
    }, e.target.checked ? `${m.name} is on` : `${m.name} is off`) }), h("span", {}));
  const toggleOpen = () => { open ? openMods.delete(m.id) : openMods.add(m.id); render(); };
  const tools = m.tools.map((t) => t.name);
  const detail = open ? h("div", { class: "moddetail" },
    h("p", { class: "help" }, inlineMd(modHelp(m))),
    tools.length || m.providers.length ? h("div", { class: "facts" },
      m.providers.length ? h("span", {}, h("b", {}, "Model provider"), " ", m.providers.map((p) => h("code", {}, p.id))) : null,
      tools.length ? h("span", {}, h("b", {}, "Tools"), " ", tools.slice(0, 6).map((t) => h("code", {}, t)), tools.length > 6 ? h("a", { href: "#tools", class: "small" }, ` +${tools.length - 6}`) : null) : null) : null,
    m.source === "plugin" ? h("p", { class: "small muted" }, "Your plugin, from ", h("code", {}, m.path ?? "the plugins folder"), ". It isn't part of Ten druhý.") : null,
    h("div", { class: "row" },
      page ? h("a", { href: `#${page[0]}`, class: "button" }, `${tr("Open", LANG)} ${tr(page[1], LANG)}`) : null,
      m.docs ? h("a", { href: `#docs/${m.docs}`, class: "small" }, "Read more") : null),
    fields.length ? h("div", { class: "form" }, h("div", { class: "grid2" }, fields.map(([k, spec]) => settingField(m, k, spec, cur[k]))),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => saveModule(m, cur) }, "Save settings"))) : null) : null;
  return h("div", { class: `modrow${on ? "" : " off"}${open ? " open" : ""}` },
    toggle,
    h("button", { type: "button", class: "modmain", "aria-expanded": String(open), onclick: toggleOpen },
      h("span", { class: "modname" }, m.name, m.source === "plugin" ? h("span", { class: "tagpill" }, "Your plugin") : null, needs ? h("span", { class: "chip setup" }, "Needs setup") : null),
      h("span", { class: "modsum" }, modSummary(m)),
      h("span", { class: "chev", "aria-hidden": "true" }, "›")),
    detail);
}
/** One setting as a proper control: text, secret, number, switch, list, key–value or JSON */
function settingField(m, k, spec, value) {
  const id = `mod-${m.id}-${k}`;
  const fromEnv = spec.env && m.envSet?.[k] && (value === undefined || value === "");
  const hint = [spec.help, !fromEnv && spec.env ? `${tr("Or set the environment variable", LANG)} ${spec.env}.` : null].filter(Boolean).join(" ");
  const label = (control, wide) => h("label", { for: id, style: wide ? "grid-column: 1 / -1" : null }, h("span", {}, spec.label, spec.required && !fromEnv ? h("span", { class: "req" }, " *") : null), control, hint ? h("span", { class: "hint" }, hint) : null);
  if (fromEnv && spec.type !== "json" && spec.type !== "boolean") return label(h("input", { id, type: spec.secret ? "password" : "text", autocomplete: "off", placeholder: `${tr("Set on the server in", LANG)} ${spec.env}` }));
  const v = value ?? spec.default;
  if (spec.type === "boolean") return h("label", { class: "inline" }, h("span", { class: "switch" }, h("input", { id, type: "checkbox", checked: v === true }), h("span", {})), spec.label);
  if (spec.type === "number") return label(h("input", { id, type: "number", value: v ?? "" }));
  if (spec.type === "json") {
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) return label(tagEditor(id, v), true);
    if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "string" || x === null)) return label(kvEditor(id, v), true);
    return label(h("textarea", { id, class: "code", rows: 6 }, JSON.stringify(v ?? null, null, 2)), true);
  }
  if (spec.secret) return label(h("input", { id, type: "password", autocomplete: "off", placeholder: value ? "Stored. Type to replace it." : "" }));
  return label(h("input", { id, value: v ?? "", autocomplete: "off" }));
}
function tagEditor(id, list) {
  const box = h("div", { class: "tags", id, "data-kind": "tags" });
  const draw = () => {
    box.replaceChildren(...list.map((t, i) => h("span", { class: "tag" }, t, h("button", { type: "button", "aria-label": `Remove ${t}`, onclick: () => { list.splice(i, 1); draw(); } }, "×"))),
      h("input", { placeholder: "Add and press Enter", onkeydown: (e) => { if (e.key === "Enter" && e.target.value.trim()) { e.preventDefault(); list.push(e.target.value.trim()); draw(); box.querySelector("input").focus(); } } }));
  };
  list = [...list]; box._value = () => list; draw();
  return box;
}
function kvEditor(id, obj) {
  const rows = Object.entries(obj).map(([k, v]) => [k, v ?? ""]);
  const box = h("div", { class: "kv", id, "data-kind": "kv" });
  const draw = () => box.replaceChildren(...rows.map((r, i) => h("div", { class: "kvrow" },
      h("input", { value: r[0], placeholder: "key", oninput: (e) => { r[0] = e.target.value; } }),
      h("input", { value: r[1], placeholder: "value", oninput: (e) => { r[1] = e.target.value; } }),
      h("button", { type: "button", class: "danger small", onclick: () => { rows.splice(i, 1); draw(); } }, "Remove"))),
    h("div", {}, h("button", { type: "button", class: "small", onclick: () => { rows.push(["", ""]); draw(); } }, "Add a row")));
  box._value = () => Object.fromEntries(rows.filter((r) => r[0].trim()).map((r) => [r[0].trim(), r[1] === "" ? null : r[1]]));
  draw();
  return box;
}
function saveModule(m, cur) {
  return guard(async () => {
    const value = {};
    for (const [k, spec] of Object.entries(m.settings ?? {})) {
      const el = document.getElementById(`mod-${m.id}-${k}`);
      if (!el) continue;
      if (el._value) { value[k] = el._value(); continue; }
      if (spec.type === "json") { value[k] = el.value.trim() ? JSON.parse(el.value) : null; continue; }
      if (spec.type === "boolean") { value[k] = el.checked; continue; }
      if (el.value === "") { if (spec.secret && cur[k]) value[k] = "<secret>"; continue; }
      value[k] = spec.type === "number" ? Number(el.value) : el.value;
    }
    await api("PUT", `/v1/settings/modules.${encodeURIComponent(m.id)}`, { value });
    render();
  }, `${m.name}: settings saved`);
}
/** `code` and **bold** in short help texts */
function inlineMd(t) {
  const out = []; let rest = t;
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/;
  while (rest) { const m = rest.match(re); if (!m) { out.push(rest); break; } out.push(rest.slice(0, m.index)); out.push(m[0].startsWith("`") ? h("code", {}, m[0].slice(1, -1)) : h("b", {}, m[0].slice(2, -2))); rest = rest.slice(m.index + m[0].length); }
  return out;
}

// Overview: today at a glance and what needs attention
const CH_COLORS = ["var(--ok)", "var(--info)", "var(--wait)", "var(--hand)", "var(--bad)", "var(--accent)"];
async function pageHome() {
  const [turns, mods, s] = await Promise.all([api("GET", "/v1/turns?limit=500"), api("GET", "/v1/modules"), api("GET", "/v1/settings")]);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const today = turns.filter((t) => new Date(t.created) >= day);
  const byCh = {}; for (const t of today) byCh[t.channel] = (byCh[t.channel] ?? 0) + 1;
  const chans = Object.entries(byCh).sort((a, b) => b[1] - a[1]);
  const errors = today.filter((t) => t.status === "error");
  const timed = today.filter((t) => t.ms && t.agent !== "deep");
  const avg = timed.length ? Math.round(timed.reduce((a, t) => a + t.ms, 0) / timed.length) : null;
  // the ring: one segment per channel, sized by today's requests
  const R = 90, C = 2 * Math.PI * R, total = today.length || 1;
  let off = 0;
  const ring = h("div", {});
  ring.innerHTML = `<svg viewBox="0 0 220 220" role="img" aria-label="${today.length} ${tr("requests today", LANG)}">` + `<circle cx="110" cy="110" r="${R}" fill="none" stroke="var(--rule)" stroke-width="18"/>` +
    chans.map(([, n], i) => { const len = (n / total) * C; const seg = `<circle cx="110" cy="110" r="${R}" fill="none" stroke="${CH_COLORS[i % CH_COLORS.length]}" stroke-width="18" stroke-dasharray="${Math.max(0, len - 3)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 110 110)"/>`; off += len; return seg; }).join("") +
    `<text x="110" y="108" text-anchor="middle" font-family="var(--display)" font-weight="800" font-size="40" fill="var(--ink)">${today.length}</text><text x="110" y="134" text-anchor="middle" font-size="13" fill="var(--ink-2)">${tr("requests today", LANG)}</text></svg>`;
  const needs = mods.filter((m) => s["modules.enabled"]?.includes(m.id) && m.missing?.length);
  const demoOn = mods.filter((m) => m.category === "demo" && s["modules.enabled"]?.includes(m.id));
  const agents = s.agents ?? [];
  const realModel = mods.some((m) => m.category === "models" && s["modules.enabled"]?.includes(m.id));
  const attentionItems = [
    ...needs.map((m) => h("div", { class: "notice" }, h("b", {}, m.name), ` is on but missing: ${m.missing.join(", ")}. `, h("a", { href: "#modules" }, "Set it up"))),
    ...(demoOn.length && realModel ? [h("div", { class: "notice info" }, `Demo modules are still on (${demoOn.map((m) => m.name).join(", ")}). `, h("a", { href: "#modules" }, "Turn them off"))] : []),
    ...(!realModel ? [h("div", { class: "notice info" }, "No real model is connected yet, so the demo model answers. ", h("a", { href: "#modules" }, "Connect a model"))] : []),
    ...errors.slice(0, 3).map((t) => h("div", { class: "notice" }, `Failed: “${t.text.slice(0, 80)}”. `, h("a", { href: `#traces/${t.id}` }, "See what happened"))),
  ];
  return [pageHead("Overview", "What Ten druhý did today and what needs your attention."),
    h("div", { class: "panel" }, h("div", { class: "today" }, ring,
      h("div", { class: "section" },
        h("div", { class: "figures" },
          h("div", { class: "figure" }, h("b", {}, today.length), h("span", {}, "requests today")),
          h("div", { class: "figure" }, h("b", {}, avg !== null ? `${(avg / 1000).toFixed(1)} s` : "–"), h("span", {}, "typical answer (fast agents)")),
          h("div", { class: "figure" }, h("b", {}, errors.length), h("span", {}, "failed requests"))),
        chans.length ? h("div", { class: "legend" }, chans.map(([c, n], i) => h("span", {}, h("i", { style: `background:${CH_COLORS[i % CH_COLORS.length]}` }), `${c} ${n}`))) : h("p", { class: "muted" }, "No requests yet today.")))),
    attentionItems.length ? h("section", { class: "section" }, h("h2", {}, "Needs attention"), attentionItems) : null,
    h("section", { class: "section" }, h("h2", {}, "How requests are answered"),
      h("div", { class: "tbl" }, h("table", {}, h("thead", {}, h("tr", {}, ["Agent", "Model", "Answers", "Hands over to"].map((x) => h("th", {}, x)))),
        h("tbody", {}, agents.map((a) => h("tr", {}, h("td", {}, h("b", {}, a.name || a.id)), h("td", {}, `${a.provider} · ${a.model}`),
          h("td", {}, a.mode === "async" ? "later, by itself" : "right away"), h("td", {}, a.handoffTo ? (agents.find((x) => x.id === a.handoffTo)?.name ?? a.handoffTo) : "–")))))),
      h("p", { class: "small" }, h("a", { href: "#rules" }, "Routing rules decide which agent answers what."))),
    h("section", { class: "section" }, h("h2", {}, "Latest requests"),
      h("div", { class: "tbl" }, h("table", {}, h("tbody", {}, turns.slice(0, 8).map((t) => h("tr", { class: "click", onclick: () => { location.hash = `traces/${t.id}`; } },
        h("td", { class: "small muted" }, new Date(t.created).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" })), h("td", {}, t.channel), h("td", {}, t.text.slice(0, 70)),
        h("td", {}, (t.answer ?? "").slice(0, 70)), h("td", {}, h("span", { class: `chip ${t.status}` }, t.status))))))))];
}

// The house map, inside the app (the map is its own small web app, embedded)
function pageMap() {
  return [h("iframe", { class: "housemap", src: "/map/?embed=1", title: "Mapa domu", allow: "microphone" })];
}

// Docs: the repo's docs/ folder, rendered here
async function pageDocs(name) {
  const list = await api("GET", "/v1/docs");
  const file = name || "getting-started.md";
  const text = await fetch(`/admin/api/docs/${file}`, { headers: KEY ? { authorization: `Bearer ${KEY}` } : {} }).then((r) => r.ok ? r.text() : "# Not found");
  return [h("div", { class: "grid2", style: "grid-template-columns: 220px minmax(0, 1fr); align-items: start" },
    h("nav", { class: "docnav", "aria-label": "Docs" }, h("h2", {}, "Docs"), list.map((d) => h("a", { href: `#docs/${d.name}`, style: d.name === file ? "font-weight:700" : null }, d.title))),
    h("article", { class: "doc" }, markdown(text)))];
}
/** A small Markdown renderer for the docs: headings, paragraphs, lists, code, tables, links, bold, inline code */
function markdown(src) {
  const out = []; const lines = src.replace(/\r/g, "").split("\n"); let i = 0;
  const inline = (t) => { const el = h("span"); el.innerHTML = t.replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, txt, href) => `<a href="${/^[\w-]+\.md$/.test(href) ? `#docs/${href}` : href.replace(/"/g, "")}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ""}>${txt}</a>`);
    return el; };
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { const code = []; i++; while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]); i++; out.push(h("pre", {}, code.join("\n"))); continue; }
    const hd = l.match(/^(#{1,3}) (.+)/); if (hd) { out.push(h(`h${hd[1].length}`, {}, inline(hd[2]))); i++; continue; }
    if (/^\|/.test(l)) { const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]); const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      out.push(h("div", { class: "tbl" }, h("table", {}, h("thead", {}, h("tr", {}, cells(rows[0]).map((c) => h("th", {}, inline(c))))), h("tbody", {}, rows.slice(2).map((r) => h("tr", {}, cells(r).map((c) => h("td", {}, inline(c))))))))); continue; }
    if (/^\s*([-*]|\d+\.) /.test(l)) { const ordered = /^\s*\d+\./.test(l); const items = []; while (i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.) /, ""));
      out.push(h(ordered ? "ol" : "ul", {}, items.map((t) => h("li", {}, inline(t))))); continue; }
    if (/^>/.test(l)) { const q = []; while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^> ?/, "")); out.push(h("div", { class: "notice info" }, inline(q.join(" ")))); continue; }
    if (!l.trim()) { i++; continue; }
    const para = []; while (i < lines.length && lines[i].trim() && !/^(#|```|\||\s*([-*]|\d+\.) |>)/.test(lines[i])) para.push(lines[i++]);
    out.push(h("p", {}, inline(para.join(" "))));
  }
  return out;
}

// House map data
async function pageHouse() {
  const house = await api("GET", "/v1/m/house-map/house").catch(() => null);
  if (!house) return [pageHead("House map", "Turn on the House map module (Modules) first.")];
  const floors = house.FLOORS ?? [];
  return [pageHead("House map", "The plan the map draws: floors, rooms (rectangles in plan units, linked to Home Assistant areas), lamps at their positions, blinds, appliances and the robot vacuum. New lamps and blinds in a mapped area appear on the map by themselves; move them to their real spot here.", {
      actions: [h("a", { href: "#map", class: "button" }, "Open the map")] }),
    h("div", { class: "panel" }, h("div", { class: "figures", style: "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px" },
      h("div", { class: "figure" }, h("b", {}, floors.length), h("span", {}, "floors")),
      h("div", { class: "figure" }, h("b", {}, floors.reduce((a, f) => a + (f.rooms?.length ?? 0), 0)), h("span", {}, "rooms")),
      h("div", { class: "figure" }, h("b", {}, floors.reduce((a, f) => a + (f.rooms ?? []).reduce((b, r) => b + (r.lights?.length ?? 0), 0), 0)), h("span", {}, "lamps")))),
    h("section", { class: "section" }, h("h2", {}, "Plan data"),
      h("p", { class: "sub" }, "W and H are the size of one floor in plan units. Each room has rect [x, y, width, height], areas (Home Assistant area ids), lights [{id, x, y}], covers and switches. INFO lists appliances shown in room cards."),
      h("textarea", { id: "house-json", class: "code", rows: 24 }, JSON.stringify(house, null, 2)),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => guard(async () => { await api("PUT", "/v1/m/house-map/house", readJson("house-json")); }, "Plan saved. The map updates in a few seconds.") }, "Save plan")))];
}

// Notifications: kinds, when each is shown and cleared, where it's said
const hex = (rgb) => "#" + (rgb ?? [128, 128, 128]).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function triggerRows(list, label, help) {
  const box = h("div", { class: "section" });
  const draw = () => box.replaceChildren(h("div", { class: "small", style: "font-weight:600;color:var(--ink-2)" }, label, h("span", { class: "muted", style: "font-weight:400" }, ` · ${help}`)),
    ...list.map((t, i) => h("div", { class: "grid3", style: "grid-template-columns: minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 90px auto; align-items:end" },
      h("label", {}, "Entity", h("input", { value: t.entity ?? "", placeholder: "sensor.susicka_stav_prace", list: "ha-entities", oninput: (e) => { t.entity = e.target.value.trim(); } })),
      h("label", {}, "From", h("input", { value: [t.from ?? []].flat().join(", "), placeholder: "any", oninput: (e) => { const v = list_(e.target.value); t.from = v.length ? v : undefined; } })),
      h("label", {}, "To", h("input", { value: [t.to ?? []].flat().join(", "), placeholder: "any", oninput: (e) => { const v = list_(e.target.value); t.to = v.length ? v : undefined; } })),
      h("label", {}, "For (s)", h("input", { type: "number", min: 0, value: t.for ?? "", oninput: (e) => { t.for = e.target.value ? Number(e.target.value) : undefined; } })),
      h("button", { type: "button", class: "danger small", onclick: () => { list.splice(i, 1); draw(); } }, "Remove"))),
    h("div", {}, h("button", { type: "button", class: "small", onclick: () => { list.push({ entity: "" }); draw(); } }, "Add a trigger")));
  draw();
  return box;
}
const list_ = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
async function pageNotifications() {
  const [s, n, mods] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/notifications").catch(() => null), api("GET", "/v1/modules")]);
  if (!n) return [pageHead("Notifications", "Turn on the Notifications module (Modules) first.")];
  const cfg = s["modules.notifications"] ?? {};
  const kinds = structuredClone(cfg.kinds ?? n.kinds);
  const remind = structuredClone(cfg.remindWhen ?? []);
  const haOn = mods.find((m) => m.id === "home-assistant")?.enabled;
  const save = () => guard(async () => {
    for (const k of kinds) if (!k.id || !/^[\w-]+$/.test(k.id)) throw new Error("Each kind needs an id (letters, digits, - or _).");
    const clean = (ts) => (ts ?? []).filter((t) => t.entity);
    const next = { ...cfg, kinds: kinds.map((k) => ({ ...k, show: clean(k.show), clear: clean(k.clear) })), remindWhen: clean(remind) };
    for (const k of Object.keys(next)) if (next[k] === "<secret>") delete next[k];
    await api("PUT", "/v1/settings/modules.notifications", { value: next });
    await api("POST", "/v1/m/notifications/reload", {});
    render();
  }, "Notifications saved");
  const act = (kind, action) => guard(async () => { await api("POST", "/v1/notifications", { kind, action, announce: false }); render(); });
  const kindCard = (k, i) => h("div", { class: "item" },
    h("div", { class: "spread" }, h("div", { class: "row" }, h("input", { type: "color", value: hex(k.color), "aria-label": "Colour", style: "width:44px;padding:2px", oninput: (e) => { k.color = rgb(e.target.value); } }), h("h2", {}, k.name || k.id)),
      h("div", { class: "row" }, h("button", { class: "small", onclick: () => act(k.id, "show") }, "Try it"), h("button", { class: "danger small", onclick: () => { kinds.splice(i, 1); render2(); } }, "Remove"))),
    h("div", { class: "grid3" },
      h("label", {}, "Id", h("input", { value: k.id, oninput: (e) => { k.id = e.target.value.trim(); } })),
      h("label", {}, "Name", h("input", { value: k.name ?? "", oninput: (e) => { k.name = e.target.value; } })),
      h("label", {}, "What it says", h("input", { value: k.message ?? "", placeholder: "Sušička dosušila, prádlo je potřeba vyndat.", oninput: (e) => { k.message = e.target.value; } }))),
    h("div", { class: "row", style: "gap:20px" },
      h("label", { class: "inline" }, h("span", { class: "switch" }, h("input", { type: "checkbox", checked: k.announce !== false, onchange: (e) => { k.announce = e.target.checked; } }), h("span", {})), "Say it out loud"),
      h("label", { class: "inline" }, h("span", { class: "switch" }, h("input", { type: "checkbox", checked: k.awayPush !== false, onchange: (e) => { k.awayPush = e.target.checked; } }), h("span", {})), "Push it when nobody's in the room"),
      h("label", { class: "inline" }, h("span", { class: "switch" }, h("input", { type: "checkbox", checked: !!k.chore, onchange: (e) => { k.chore = e.target.checked; } }), h("span", {})), "It's a chore (repeated by the reminder)")),
    triggerRows(k.show ??= [], "Show when", "e.g. sensor.susicka_stav_prace changes to finished"),
    triggerRows(k.clear ??= [], "Clear when", "e.g. binary_sensor.susicka_vykon changes to off"));
  const listBox = h("div", { class: "list" });
  const render2 = () => listBox.replaceChildren(...kinds.map(kindCard));
  render2();
  return [pageHead("Notifications", "Each kind is something worth telling you: a colour on the light ring, what's said, and the Home Assistant changes that show and clear it. Ten druhý watches those changes itself; it speaks only when someone's in the room and outside quiet hours, otherwise it pushes to the phone.", {
      docs: "home-assistant.md", actions: [h("button", { onclick: () => { kinds.push({ id: `kind${kinds.length + 1}`, name: "", color: [0, 110, 255], announce: true, show: [], clear: [] }); render2(); } }, "Add a kind"), h("button", { class: "primary", onclick: save }, "Save")] }),
    !haOn ? h("div", { class: "notice" }, "Home Assistant isn't on, so triggers can't run and notifications are only recorded. ", h("a", { href: "#modules" }, "Turn it on")) : null,
    h("section", { class: "section" }, h("h2", {}, "Active now"),
      n.active.length ? h("div", { class: "panel" }, n.active.map((a) => { const k = kinds.find((x) => x.id === a.kind); return h("div", { class: "spread" }, h("span", {}, h("span", { class: "swatch", style: `background:${hex(k?.color)}` }), " ", h("b", {}, k?.name ?? a.kind), ` · ${a.message} `, h("span", { class: "muted small" }, fmt(a.since))), h("button", { class: "small", onclick: () => act(a.kind, "clear") }, "Clear")); }),
        h("div", { class: "row" }, h("button", { class: "small", onclick: () => act("all", "clear") }, "Clear all"), h("button", { class: "small", onclick: () => act("", "remind") }, "Say what's waiting"))) : h("p", { class: "muted" }, "Nothing waiting.")),
    h("section", { class: "section" }, h("h2", {}, "Kinds"), listBox),
    h("section", { class: "section" }, h("h2", {}, "Reminding what's waiting"), h("p", { class: "sub" }, "Chores still waiting are said again when one of these happens, at most every few minutes (set in Modules → Notifications)."),
      h("div", { class: "panel" }, triggerRows(remind, "Remind when", "e.g. binary_sensor.pavel_v_pracovne changes to on for 180 s"))),
    h("section", { class: "section" }, h("h2", {}, "Where it's shown"), h("p", { class: "sub" }, "The light, the speaker, who counts as “in the room” and where pushes go are module settings."), h("a", { href: "#modules" }, "Open Modules → Notifications")),
    h("section", { class: "section" }, h("h2", {}, "What was sent to Home Assistant"), n.log.length ? h("pre", {}, n.log.slice(0, 12).map((l) => `${fmt(l.at)}  ${l.what}  ${JSON.stringify(l.detail)}`).join("\n")) : h("p", { class: "muted" }, "Nothing yet."))];
}

// Users & keys
async function pageUsers() {
  const [users, keys] = await Promise.all([api("GET", "/v1/users"), api("GET", "/v1/keys")]);
  const uId = h("input", { id: "u-id", placeholder: "pavel" }), uName = h("input", { id: "u-name", placeholder: "Pavel" }), uLang = h("input", { id: "u-lang", placeholder: "cs" });
  const kName = h("input", { id: "k-name", placeholder: "Home Assistant" }), kRole = h("select", { id: "k-role" }, h("option", { value: "channel" }, "channel"), h("option", { value: "admin" }, "admin")),
    kChan = h("input", { id: "k-chan", placeholder: "voice" }), kUser = h("input", { id: "k-user", placeholder: "(optional)" });
  const shown = h("div", {});
  return [h("h1", {}, "Users & keys"),
    h("div", { class: "card" }, h("h2", {}, "Users"), h("p", { class: "sub" }, "People the assistant knows. Channels pass the user id (a WhatsApp number maps to one, a channel key can be bound to one)."),
      h("div", { class: "tbl" }, h("table", {}, h("thead", {}, h("tr", {}, ["Id", "Name", "Language"].map((x) => h("th", {}, x)))), h("tbody", {}, users.map((u) => h("tr", {}, h("td", { class: "mono" }, u.id), h("td", {}, u.name), h("td", {}, u.lang ?? "")))))),
      h("form", { class: "grid3", onsubmit: (e) => { e.preventDefault(); guard(async () => { await api("PUT", `/v1/users/${encodeURIComponent(uId.value.trim())}`, { name: uName.value.trim(), lang: uLang.value.trim() || undefined }); render(); }, "User saved"); } },
        field("Id", uId), field("Name", uName), field("Language", uLang), h("div", {}, h("button", { class: "primary" }, "Add or update")))),
    h("div", { class: "card" }, h("h2", {}, "API keys"), h("p", { class: "sub" }, "A channel key can only send turns as its channel (and read its own turns). Admin keys can do everything. The key is shown once."),
      h("div", { class: "tbl" }, h("table", {}, h("thead", {}, h("tr", {}, ["Id", "Name", "Role", "Channel", "User", "Last used", ""].map((x) => h("th", {}, x)))),
        h("tbody", {}, keys.map((k) => h("tr", {}, h("td", {}, k.id), h("td", {}, k.name), h("td", {}, k.role), h("td", {}, k.channel ?? ""), h("td", {}, k.user_id ?? ""), h("td", { class: "small" }, fmt(k.last_used)),
          h("td", {}, h("button", { class: "small danger", onclick: () => guard(async () => { await api("DELETE", `/v1/keys/${k.id}`); render(); }, "Key revoked") }, "Revoke"))))))),
      h("form", { class: "grid3", onsubmit: (e) => { e.preventDefault(); guard(async () => {
        const r = await api("POST", "/v1/keys", { name: kName.value.trim() || "key", role: kRole.value, channel: kChan.value.trim() || undefined, user: kUser.value.trim() || undefined });
        shown.replaceChildren(h("p", {}, "New key (copy it now, it isn't shown again):"), h("pre", {}, r.key));
      }); } }, field("Name", kName), field("Role", kRole), field("Channel", kChan), field("Bound to user", kUser), h("div", {}, h("button", { class: "primary" }, "Create key"))), shown)];
}

// Custom endpoints
async function pageEndpoints() {
  const [s, mods] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/modules")]);
  if (!mods.find((m) => m.id === "endpoints")?.enabled) return [h("h1", {}, "Endpoints"), h("p", { class: "sub" }, "Turn on the Custom endpoints module (Modules) first.")];
  const cfg = s["modules.endpoints"] ?? {};
  const eps = cfg.endpoints ?? [];
  const presets = await api("GET", "/v1/m/endpoints/presets");
  const items = eps.map((e, i) => h("div", { class: "item" },
    h("div", { class: "spread" }, h("h2", {}, e.name || e.id), h("span", { class: "mono small" }, `${location.origin}/v1/hooks/${e.id}`)),
    field("Endpoint (JSON)", h("textarea", { id: `ep-${i}`, class: "code", rows: 14 }, JSON.stringify(e, null, 2))),
    h("div", {}, h("button", { class: "small danger", onclick: () => { eps.splice(i, 1); save(); } }, "Remove"))));
  const save = () => guard(async () => {
    const next = eps.map((_, i) => document.getElementById(`ep-${i}`) ? readJson(`ep-${i}`) : eps[i]);
    for (const e of next) if (!e?.id || !/^[\w-]+$/.test(e.id) || !e.channel || !e.auth || !e.input?.text) throw new Error("Each endpoint needs id (letters, digits, - or _), channel, auth and input.text.");
    await api("PUT", "/v1/settings/modules.endpoints", { value: { endpoints: next, secrets: "<secret>" } });
    render();
  }, "Endpoints saved");
  const presetSel = h("select", { id: "ep-preset" }, Object.entries(presets).map(([k, p]) => h("option", { value: k }, p.name)));
  const newId = h("input", { id: "ep-new", placeholder: "phone" });
  const secretsBox = h("textarea", { id: "ep-secrets", class: "code", rows: 4, placeholder: '{"TWILIO_AUTH_TOKEN": "…"}' });
  return [h("div", { class: "head" }, h("h1", {}, "Endpoints"), h("button", { class: "primary", onclick: save }, "Save")),
    h("p", { class: "sub" }, "Your own webhooks for any service. Each one says how callers are checked, where the text and caller are in the request, who is allowed, an optional action, what to answer (a template with {{answer}}, {{text}}, {{from}}, {{input.…}}, {{secret.…}}; |xml, |json, |url escape) and how to send late answers."),
    h("div", { class: "card" }, h("h2", {}, "Add from a preset"), h("div", { class: "grid3" }, field("Preset", presetSel), field("Id (the URL is /v1/hooks/<id>)", newId),
      h("div", { class: "row" }, h("button", { onclick: () => { const id = newId.value.trim(); if (!id) return toast("Give it an id."); eps.push({ id, ...presets[presetSel.value] }); save(); } }, "Add")))),
    h("div", { class: "list" }, items),
    h("div", { class: "card" }, h("h2", {}, "Secrets"), h("p", { class: "sub" }, "Used in templates as {{secret.NAME}}. Stored on the server, never shown again, left out of profile exports. Saving replaces all secrets."),
      field("Secrets (JSON)", secretsBox),
      h("div", {}, h("button", { onclick: () => guard(async () => { const v = readJson("ep-secrets"); if (!v || typeof v !== "object") throw new Error("Enter a JSON object."); await api("PUT", "/v1/settings/modules.endpoints", { value: { endpoints: eps, secrets: v } }); secretsBox.value = ""; }, "Secrets saved") }, "Save secrets")))];
}

// Custom tools + MCP servers
const TOOL_EXAMPLES = {
  http: { name: "my_api", description: "What it does, for the model", kind: "read", type: "http", parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
    http: { url: "https://api.example.com/search", method: "POST", headers: { authorization: "Bearer {{secret.API_TOKEN}}" }, body: "{\"q\": {{args.q|json}}}", result: "items" } },
  ha: { name: "garage_toggle", description: "Open or close the garage door", kind: "confirm", summary: "toggle the garage door", type: "ha", ha: { service: "cover.toggle", data: { entity_id: "cover.garage_door" } } },
  command: { name: "print_file", description: "Print a PDF from the notes folder", kind: "confirm", summary: "print {{args.file}}", type: "command", parameters: { type: "object", properties: { file: { type: "string" } }, required: ["file"] },
    command: { argv: ["lp", "-d", "EPSON", "{{args.file}}"], timeoutMs: 30000 } },
};
async function pageCustom() {
  const [s, mods] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/modules")]);
  if (!mods.find((m) => m.id === "custom-tools")?.enabled) return [h("h1", {}, "Custom tools"), h("p", { class: "sub" }, "Turn on the Custom tools module (Modules) first.")];
  const cfg = s["modules.custom-tools"] ?? {};
  const tools = cfg.tools ?? [], servers = cfg.mcpServers ?? [];
  const status = await api("GET", "/v1/m/custom-tools/mcp/status").catch(() => ({}));
  const saveAll = (extra = {}) => guard(async () => {
    const next = tools.map((_, i) => document.getElementById(`ct-${i}`) ? readJson(`ct-${i}`) : tools[i]);
    for (const t of next) if (!t?.name || !/^[a-zA-Z][\w-]*$/.test(t.name) || !t.type || !t.kind) throw new Error("Each tool needs a name (letters, digits, _ or -), type and kind.");
    const srv = readJson("ct-mcp") ?? [];
    await api("PUT", "/v1/settings/modules.custom-tools", { value: { tools: next, mcpServers: srv, secrets: "<secret>", ...extra } });
    await api("POST", "/v1/m/custom-tools/mcp/refresh", {});
    render();
  }, "Custom tools saved");
  const items = tools.map((t, i) => {
    const args = h("input", { id: `ct-args-${i}`, placeholder: '{"q": "test"}' }); const out = h("div", {});
    return h("div", { class: "item" }, h("div", { class: "spread" }, h("h2", {}, t.name), h("span", { class: `chip ${t.kind}` }, t.kind)),
      field("Tool (JSON)", h("textarea", { id: `ct-${i}`, class: "code", rows: 12 }, JSON.stringify(t, null, 2))),
      h("div", { class: "row" }, field("Test with arguments (JSON)", args),
        h("button", { onclick: () => guard(async () => { const r = await api("POST", "/v1/m/custom-tools/test", { tool: readJson(`ct-${i}`), args: args.value ? JSON.parse(args.value) : {} }); out.replaceChildren(h("pre", {}, typeof r.result === "string" ? r.result : JSON.stringify(r.result, null, 2))); }) }, "Run test"),
        h("button", { class: "small danger", onclick: () => { tools.splice(i, 1); saveAll(); } }, "Remove")), out);
  });
  const typeSel = h("select", { id: "ct-type" }, Object.keys(TOOL_EXAMPLES).map((k) => h("option", { value: k }, k)));
  const secretsBox = h("textarea", { id: "ct-secrets", class: "code", rows: 3, placeholder: '{"API_TOKEN": "…"}' });
  return [pageHead("Custom tools", "Tools every agent and channel can use. read = no side effects · write = changes something · confirm = waits for “yes”. Templates: {{args.x}}, {{secret.NAME}}, {{user}}; |json, |url, |xml escape. Commands run without a shell, one argument per list item.", { actions: [h("button", { class: "primary", onclick: () => saveAll() }, "Save")] }),
    h("div", { class: "card" }, h("div", { class: "row" }, field("New tool of type", typeSel), h("button", { onclick: () => { tools.push(structuredClone(TOOL_EXAMPLES[typeSel.value])); saveAll(); } }, "Add"))),
    h("div", { class: "list" }, items),
    h("div", { class: "card" }, h("h2", {}, "MCP servers"), h("p", { class: "sub" }, "Every tool of these servers becomes a tool here, named <server id>_<tool>. Set kinds per tool (confirm for anything that sends)."),
      field("Servers (JSON)", jsonInput("ct-mcp", servers.length ? servers : [])),
      h("div", { class: "small muted" }, Object.keys(status).length ? Object.entries(status).map(([k, v]) => `${k}: ${v}`).join(" · ") : "No servers connected."),
      h("div", {}, h("button", { onclick: () => saveAll() }, "Save and reconnect"))),
    h("div", { class: "card" }, h("h2", {}, "Secrets"), h("p", { class: "sub" }, "Used as {{secret.NAME}}. Saving replaces all secrets of this module."), field("Secrets (JSON)", secretsBox),
      h("div", {}, h("button", { onclick: () => { const v = readJson("ct-secrets"); if (!v) return toast("Enter a JSON object."); saveAll({ secrets: v }); } }, "Save secrets")))];
}

// Reminders
async function pageReminders() {
  const list = await api("GET", "/v1/m/reminders/list").catch(() => null);
  if (!list) return [h("h1", {}, "Reminders"), h("p", { class: "sub" }, "Turn on the Reminders module (Modules) first.")];
  return [pageHead("Reminders", "Set by voice, WhatsApp or the map; delivered back where they were set."),
    h("div", { class: "card tbl" }, list.length ? h("table", {}, h("thead", {}, h("tr", {}, ["When", "What", "Kind", "Repeat", "Channel", "User"].map((x) => h("th", {}, x)))),
      h("tbody", {}, list.map((r) => h("tr", {}, h("td", { class: "small" }, fmt(r.at)), h("td", {}, r.text), h("td", {}, r.kind), h("td", {}, r.repeat), h("td", {}, r.channel), h("td", {}, r.user ?? ""))))) : h("p", { class: "muted" }, "Nothing set."))];
}

// WhatsApp
async function pageWhatsapp() {
  const head = pageHead("WhatsApp", "Write to Ten druhý on WhatsApp like to a person. It's signed in to a WhatsApp number as a linked device (like WhatsApp Web). Messages from the people below get answered there; everyone else is ignored.", { docs: "channels.md" });
  let st;
  try { st = await api("GET", "/v1/m/whatsapp/status"); }
  catch { return [head, h("div", { class: "notice info" }, "The WhatsApp module is off. Turn it on in ", h("a", { href: "#modules" }, "Modules"), ", restart the server, then come back here to link a number. If you'd rather use Meta's official WhatsApp Cloud API, add an endpoint with the WhatsApp preset on ", h("a", { href: "#endpoints" }, "Endpoints"), " instead.")]; }
  const [s, users, turns] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/users").catch(() => []), api("GET", "/v1/turns?limit=200&channel=whatsapp").catch(() => [])]);
  const cfg = s["modules.whatsapp"] ?? {};
  const allowed = Object.entries(cfg.allowed ?? {}).map(([n, u]) => [n, u ?? ""]);
  // status
  let statusBox;
  if (st.connected) statusBox = h("div", { class: "panel" }, h("div", { class: "spread" },
    h("div", {}, h("span", { class: "chip on" }, "Connected"), " ", st.number ? h("b", {}, `+${st.number}`) : null, st.name ? h("span", { class: "muted" }, ` (${st.name})`) : null),
    h("span", { class: "small muted" }, "Linked device")),
    h("p", { class: "small" }, st.number ? `This is the number people write to. To unlink, remove “Ten druhý” in WhatsApp on that phone → Linked devices.` : "Linked."));
  else if (st.qr) {
    const box = h("div", {});
    if (!window.qrcode) await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"; sc.onload = res; sc.onerror = rej; document.head.append(sc); }).catch(() => {});
    if (window.qrcode) { const q = window.qrcode(0, "L"); q.addData(st.qr); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2 }); } else box.append(h("pre", {}, st.qr));
    statusBox = h("div", { class: "panel" }, h("span", { class: "chip setup" }, "Not linked yet"),
      h("ol", {}, h("li", {}, "Take the phone with the number Ten druhý should use (a spare number is best: everything sent to it goes to the assistant)."),
        h("li", {}, "WhatsApp → Settings → Linked devices → Link a device."), h("li", {}, "Scan this code. It changes every ~20 seconds; reload the page if it expired.")), box);
  } else statusBox = h("div", { class: "notice" }, `Status: ${st.status}. `, /restart|installed|logged out/.test(st.status) ? "Fix it and restart the server." : "Wait a moment and reload.");
  // who may write
  const rows = allowed.length ? allowed : [["", ""]];
  const box = h("div", { class: "kv" });
  const draw = () => box.replaceChildren(...rows.map((r, i) => h("div", { class: "kvrow" },
      h("input", { value: r[0], placeholder: "420777123456", inputmode: "numeric", "aria-label": "Phone number", oninput: (e) => { r[0] = e.target.value.replace(/[^\d]/g, ""); } }),
      h("select", { "aria-label": "Who it is", onchange: (e) => { r[1] = e.target.value; } }, h("option", { value: "" }, "(someone, no profile)"), users.map((u) => h("option", { value: u.id, selected: u.id === r[1] }, u.name || u.id))),
      h("button", { type: "button", class: "danger small", onclick: () => { rows.splice(i, 1); draw(); } }, "Remove"))),
    h("div", {}, h("button", { type: "button", class: "small", onclick: () => { rows.push(["", ""]); draw(); } }, "Add a number")));
  draw();
  const save = () => guard(async () => {
    const next = { ...cfg, allowed: Object.fromEntries(rows.filter((r) => r[0]).map((r) => [r[0], r[1] || null])) };
    await api("PUT", "/v1/settings/modules.whatsapp", { value: next }); render();
  }, "Saved");
  const chats = {}; for (const t of turns) (chats[t.session_id ?? "?"] ??= []).push(t);
  return [head, statusBox,
    h("section", { class: "section" }, h("h2", {}, "Who can write to it"),
      h("p", { class: "sub" }, "Numbers with country code, digits only. Linking a number to a person lets the agents know who's asking (their name, their calendar). Messages from other numbers are ignored."),
      h("div", { class: "panel" }, box, h("div", { class: "row" }, h("button", { class: "primary", onclick: save }, "Save")))),
    h("section", { class: "section" }, h("h2", {}, "How it behaves"),
      h("ul", {},
        h("li", {}, "Every message is a request on the ", h("code", {}, "whatsapp"), " channel: ", h("a", { href: "#rules" }, "routing rules"), " can send it to a particular agent, and the persona's ", h("a", { href: "#personas" }, "chat style"), " shapes the answer."),
        h("li", {}, "Slow answers (the deep agent), reminders and tasks set in the chat arrive later as new messages."),
        h("li", {}, "Voice notes are transcribed by the Speech module; photos and files are saved for the agents."),
        h("li", {}, h("code", {}, "/new"), " starts a fresh conversation."))),
    h("section", { class: "section" }, h("h2", {}, "Recent conversations"),
      Object.keys(chats).length ? h("div", { class: "tbl" }, h("table", {}, h("tbody", {}, Object.entries(chats).slice(0, 8).map(([sess, ts]) => h("tr", { class: "click", onclick: () => { location.hash = `traces/${ts[0].id}`; } },
        h("td", {}, `+${sess.replace(/^whatsapp:/, "")}`), h("td", {}, users.find((u) => u.id === ts[0].user_id)?.name ?? ts[0].user_id ?? "–"), h("td", {}, ts[0].text.slice(0, 60)), h("td", { class: "small muted" }, fmt(ts[0].created)), h("td", { class: "small muted" }, `${ts.length}×`)))))) : h("p", { class: "muted" }, "No messages yet.")),
    h("section", { class: "section" }, h("h2", {}, "The other way: Meta's official API"),
      h("p", { class: "sub" }, "A linked device is free and needs no Meta account, but it's unofficial. For a business number use the WhatsApp Cloud API: add an endpoint with the WhatsApp preset on ", h("a", { href: "#endpoints" }, "Endpoints"), ". Both arrive on the same whatsapp channel.")),
  ];
}

// Profile
async function pageProfile() {
  const file = h("input", { type: "file", id: "prof-file", accept: "application/json" });
  return [h("h1", {}, "Profile"), h("p", { class: "sub" }, "Your whole setup (settings, agents, rules, personas, modules, users) as one file: back it up, move it, keep it out of git. Secrets are left out unless you ask."),
    h("div", { class: "card" }, h("div", { class: "row" },
      h("button", { onclick: () => guard(async () => download(await api("GET", "/v1/profile"))) }, "Export (without secrets)"),
      h("button", { onclick: () => guard(async () => download(await api("GET", "/v1/profile?secrets=1"))) }, "Export with secrets"))),
    h("div", { class: "card" }, field("Import a profile (replaces the settings it contains; redacted secrets keep their current value)", file),
      h("div", {}, h("button", { class: "primary", onclick: () => guard(async () => { const f = file.files[0]; if (!f) throw new Error("Pick a file first."); await api("POST", "/v1/profile", JSON.parse(await f.text())); }, "Profile imported") }, "Import")))];
}
function download(obj) {
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" })), download: `ten-druhy-profile-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
}

async function setLang(l) {
  LANG = l; document.documentElement.lang = l;
  try { await api("PUT", "/v1/prefs", { lang: l }); } catch {}
  location.reload();
}

// ---------- router ----------
const ROUTES = { map: pageMap, home: pageHome, docs: pageDocs, house: pageHouse, try: pageTry, traces: pageTraces, agents: pageAgents, rules: pageRules, personas: pagePersonas, tools: pageTools, modules: pageModules, notifications: pageNotifications, users: pageUsers, endpoints: pageEndpoints, custom: pageCustom, reminders: pageReminders, whatsapp: pageWhatsapp, profile: pageProfile };
let proxyChecked = false, proxyOk = false, prefsLoaded = false;
async function render() {
  if (!proxyChecked) {
    proxyChecked = true;
    try { const r = await fetch("/admin/api/whoami"); proxyOk = r.ok && (await r.json()).role === "admin"; } catch {}
    if (proxyOk) { KEY = ""; try { localStorage.removeItem("td-admin-key"); } catch {} }
  }
  if (!KEY && !proxyOk) { $app.replaceChildren(login()); return; }
  if (!prefsLoaded) { prefsLoaded = true; try { const p = await api("GET", "/v1/prefs"); if (p.lang) LANG = p.lang; } catch {} document.documentElement.lang = LANG; }
  const mods = await api("GET", "/v1/modules").catch(() => []);
  const on = new Set(mods.filter((m) => m.enabled).map((m) => m.id));
  mapOn = mods.length ? on.has("house-map") : true;
  const [page, arg] = (location.hash.slice(1) || (mapOn ? "map" : "home")).split("/");
  const fn = ROUTES[page] ?? pageHome;
  if (page !== "map") $app.replaceChildren(shell(page, h("p", { class: "muted" }, "Loading…")));
  try {
    attention = mods.filter((m) => on.has(m.id) && m.missing?.length).length;
    const content = await fn(arg); if (page === "map" && $app.querySelector("iframe.housemap")) { $app.querySelector(".layout")?.classList.remove("menu-open"); return; }
    $app.replaceChildren(shell(page in ROUTES ? page : "home", content));
  }
  catch (e) { $app.replaceChildren(shell(page, [h("h1", {}, "Something went wrong"), h("p", {}, e.message)])); }
}
addEventListener("hashchange", render);
render();
