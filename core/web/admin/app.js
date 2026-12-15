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
const PAGES = [
  ["try", "Try it"], ["traces", "Traces"], ["agents", "Agents"], ["rules", "Routing rules"], ["personas", "Personas"],
  ["tools", "Tools"], ["modules", "Modules"], ["notifications", "Notifications"], ["users", "Users & keys"], ["endpoints", "Endpoints"], ["custom", "Custom tools"], ["reminders", "Reminders"], ["whatsapp", "WhatsApp (linked)"], ["profile", "Profile"],
];

function shell(page, content) {
  return h("div", { class: "layout" },
    h("nav", { class: "side", "aria-label": "Sections" },
      h("div", { class: "brand" }, h("span", { class: "ring", "aria-hidden": "true" }), "Ten druhý"),
      PAGES.map(([id, name]) => h("a", { href: `#${id}`, class: page === id ? "on" : "" }, name)),
      h("div", { class: "sep" }),
      h("a", { href: "/map/" }, "House map ↗"),
      h("a", { href: "#", onclick: (e) => { e.preventDefault(); setLang(LANG === "cs" ? "en" : "cs"); } }, LANG === "cs" ? "English" : "Čeština"),
      h("a", { href: "#", onclick: (e) => { e.preventDefault(); logout(); } }, "Sign out")),
    h("main", {}, content));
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
  return [h("div", { class: "head" }, h("h1", {}, "Try it"), h("span", { class: "sub" }, "Talk to the assistant as a channel would. Each answer links to its trace.")),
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
  return [h("div", { class: "head" }, h("h1", {}, "Traces"), h("span", { class: "sub" }, "Every request: which rule fired, which agent answered, how long it took.")),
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
  return [h("div", { class: "head" }, h("h1", {}, "Agents"), h("div", { class: "row" }, h("button", { onclick: add }, "Add agent"), h("button", { class: "primary", onclick: save }, "Save"))),
    h("p", { class: "sub" }, "Each agent is a model with its own instructions, tools and time budget. Rules decide which one answers; a fast agent can hand over to another."),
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
  return [h("div", { class: "head" }, h("h1", {}, "Routing rules"), h("div", { class: "row" }, h("button", { onclick: add }, "Add rule"), h("button", { class: "primary", onclick: save }, "Save"))),
    h("p", { class: "sub" }, "Checked from the top; the first rule that matches picks the agent. All conditions of a rule must hold; empty ones are ignored. Unsaved changes are tested only after saving."),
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
  return [h("div", { class: "head" }, h("h1", {}, "Personas"), h("div", { class: "row" }, h("button", { onclick: () => { personas.push({ id: `persona${personas.length + 1}`, name: "New", text: "", styles: { voice: "", chat: "", written: "" } }); render(); } }, "Add persona"), h("button", { class: "primary", onclick: save }, "Save"))),
    h("p", { class: "sub" }, "The character every agent speaks with. The channel's style block is added (channels map to a style in Modules → channel settings, e.g. voice → short and spoken)."),
    h("div", { class: "card" }, field("Default persona", h("select", { id: "pe-default" }, personas.map((p) => h("option", { value: p.id, selected: p.id === s["personas.default"] }, p.name))))),
    h("div", { class: "list" }, items)];
}

// Tools
async function pageTools() {
  const tools = await api("GET", "/v1/tools");
  return [h("div", { class: "head" }, h("h1", {}, "Tools"), h("span", { class: "sub" }, "From the enabled modules. read = no side effects · write = changes something · confirm = runs only after a “yes”.")),
    h("div", { class: "card tbl" }, h("table", {}, h("thead", {}, h("tr", {}, ["Tool", "Kind", "Module", "What it does"].map((x) => h("th", {}, x)))),
      h("tbody", {}, tools.map((t) => h("tr", {}, h("td", { class: "mono" }, t.name), h("td", {}, h("span", { class: `chip ${t.kind}` }, t.kind)), h("td", {}, t.module), h("td", {}, t.description))))))];
}

// Modules
async function pageModules() {
  const [mods, s] = await Promise.all([api("GET", "/v1/modules"), api("GET", "/v1/settings")]);
  const enabled = new Set(s["modules.enabled"] ?? []);
  const cards = mods.map((m) => {
    const cur = s[`modules.${m.id}`] ?? {};
    const inputs = Object.entries(m.settings).map(([k, spec]) => {
      const v = cur[k];
      const fid = `mod-${m.id}-${k}`;
      let input;
      if (spec.type === "boolean") input = h("select", { id: fid }, h("option", { value: "" }, `(default: ${spec.default})`), h("option", { value: "true", selected: v === true }, "yes"), h("option", { value: "false", selected: v === false }, "no"));
      else if (spec.type === "json") input = jsonInput(fid, v ?? spec.default ?? null);
      else input = h("input", { id: fid, type: spec.secret ? "password" : spec.type === "number" ? "number" : "text", value: v ?? "", placeholder: spec.secret && v ? "" : spec.env ? `(or env ${spec.env})${spec.default ? ` · default ${spec.default}` : ""}` : spec.default !== undefined && spec.default !== "" ? `default ${spec.default}` : "", autocomplete: "off" });
      return field(`${spec.label}${spec.secret ? " (secret)" : ""}`, input);
    });
    const save = () => guard(async () => {
      const value = {};
      for (const [k, spec] of Object.entries(m.settings)) {
        const el = document.getElementById(`mod-${m.id}-${k}`);
        if (spec.type === "json") { value[k] = readJson(el.id); continue; }
        if (spec.type === "boolean") { if (el.value !== "") value[k] = el.value === "true"; continue; }
        if (el.value === "") { if (spec.secret && cur[k]) value[k] = "<secret>"; continue; }
        value[k] = spec.type === "number" ? Number(el.value) : el.value;
      }
      await api("PUT", `/v1/settings/modules.${encodeURIComponent(m.id)}`, { value });
    }, `${m.name} saved`);
    const toggle = (e) => guard(async () => {
      const next = new Set(enabled); e.target.checked ? next.add(m.id) : next.delete(m.id);
      await api("PUT", "/v1/settings/modules.enabled", { value: [...next] }); enabled.clear(); next.forEach((x) => enabled.add(x));
    }, e.target.checked ? `${m.name} on` : `${m.name} off`);
    return h("div", { class: "item" },
      h("div", { class: "spread" }, h("label", { class: "inline" }, h("input", { type: "checkbox", checked: enabled.has(m.id), onchange: toggle }), h("h2", {}, m.name)), h("span", { class: "chip" }, m.source)),
      h("div", { class: "sub" }, m.description),
      m.tools.length ? h("div", { class: "small muted" }, "Tools: ", m.tools.map((t) => `${t.name} (${t.kind})`).join(", ")) : null,
      m.providers.length ? h("div", { class: "small muted" }, "Providers: ", m.providers.map((p) => p.id).join(", ")) : null,
      inputs.length ? h("details", {}, h("summary", {}, "Settings"), h("div", { class: "grid2", style: "margin-top:10px" }, inputs), h("div", { class: "row", style: "margin-top:10px" }, h("button", { class: "primary", onclick: save }, "Save settings"))) : null);
  });
  const chans = Object.entries(s).filter(([k]) => k.startsWith("channels."));
  return [h("div", { class: "head" }, h("h1", {}, "Modules"), h("span", { class: "sub" }, "Everything beyond the core is a module. Switch them on, set them up. Channel modules (WhatsApp) start after a restart.")),
    h("div", { class: "list" }, cards),
    h("div", { class: "card" }, h("h2", {}, "Channels"), h("p", { class: "sub" }, "Which persona style each channel uses, and an optional webhook for late answers."),
      field("Channels (JSON: {\"voice\": {\"style\": \"voice\"}, …})", jsonInput("chans", Object.fromEntries(chans.map(([k, v]) => [k.slice(9), v])))),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => guard(async () => { const v = readJson("chans") ?? {}; for (const [k, c] of Object.entries(v)) await api("PUT", `/v1/settings/channels.${encodeURIComponent(k)}`, { value: c }); }, "Channels saved") }, "Save channels")))];
}

// Notifications
async function pageNotifications() {
  const [s, n] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/notifications").catch(() => null)]);
  if (!n) return [h("h1", {}, "Notifications"), h("p", { class: "sub" }, "Turn on the Notifications module first (Modules).")];
  const cfg = s["modules.notifications"] ?? {};
  const kinds = cfg.kinds ?? n.kinds;
  const act = (kind, action) => guard(async () => { await api("POST", "/v1/notifications", { kind, action, announce: false }); render(); });
  return [h("div", { class: "head" }, h("h1", {}, "Notifications"), h("span", { class: "sub" }, "Owned by the app, carried out by Home Assistant: ring colour, spoken or pushed, quiet hours.")),
    h("div", { class: "card" }, h("h2", {}, "Active now"),
      n.active.length ? h("div", { class: "list" }, n.active.map((a) => { const k = kinds.find((x) => x.id === a.kind); return h("div", { class: "spread" }, h("span", {}, h("span", { class: "swatch", style: k ? `background:rgb(${k.color.join(",")})` : "" }), " ", h("b", {}, k?.name ?? a.kind), " · ", a.message, h("span", { class: "muted small" }, ` · ${fmt(a.since)}`)), h("button", { class: "small", onclick: () => act(a.kind, "clear") }, "Clear")); })) : h("p", { class: "muted" }, "Nothing waiting."),
      h("div", { class: "row" }, h("button", { class: "small", onclick: () => act("all", "clear") }, "Clear all"), h("button", { class: "small", onclick: () => act("", "remind") }, "Remind chores now"))),
    h("div", { class: "card" }, h("h2", {}, "Kinds"),
      h("div", { class: "tbl" }, h("table", {}, h("thead", {}, h("tr", {}, ["", "Id", "Name", "Message", "Chore", "Speak", ""].map((x) => h("th", {}, x)))),
        h("tbody", {}, kinds.map((k) => h("tr", {}, h("td", {}, h("span", { class: "swatch", style: `background:rgb(${k.color.join(",")})` })), h("td", { class: "mono" }, k.id), h("td", {}, k.name), h("td", {}, k.message ?? ""), h("td", {}, k.chore ? "yes" : ""), h("td", {}, k.announce === false ? "no" : "yes"),
          h("td", {}, h("button", { class: "small", onclick: () => act(k.id, "show") }, "Test"))))))),
      h("p", { class: "small muted" }, "Edit kinds, the ring light, the satellite, presence, the away push and quiet hours in Modules → Notifications.")),
    h("div", { class: "card" }, h("h2", {}, "What was sent to Home Assistant"), n.log.length ? h("pre", {}, n.log.map((l) => `${fmt(l.at)}  ${l.what}  ${JSON.stringify(l.detail)}`).join("\n")) : h("p", { class: "muted" }, "Nothing yet."))];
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
  return [h("div", { class: "head" }, h("h1", {}, "Custom tools"), h("button", { class: "primary", onclick: () => saveAll() }, "Save")),
    h("p", { class: "sub" }, "Tools every agent and channel can use. read = no side effects · write = changes something · confirm = waits for “yes”. Templates: {{args.x}}, {{secret.NAME}}, {{user}}; |json, |url, |xml escape. Commands run without a shell, one argument per list item."),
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
  return [h("div", { class: "head" }, h("h1", {}, "Reminders"), h("span", { class: "sub" }, "Set by voice, WhatsApp or the map; delivered back where they were set.")),
    h("div", { class: "card tbl" }, list.length ? h("table", {}, h("thead", {}, h("tr", {}, ["When", "What", "Kind", "Repeat", "Channel", "User"].map((x) => h("th", {}, x)))),
      h("tbody", {}, list.map((r) => h("tr", {}, h("td", { class: "small" }, fmt(r.at)), h("td", {}, r.text), h("td", {}, r.kind), h("td", {}, r.repeat), h("td", {}, r.channel), h("td", {}, r.user ?? ""))))) : h("p", { class: "muted" }, "Nothing set."))];
}

// WhatsApp
async function pageWhatsapp() {
  let st;
  try { st = await api("GET", "/v1/m/whatsapp/status"); } catch { return [h("h1", {}, "WhatsApp"), h("p", { class: "sub" }, "Turn on the WhatsApp module (Modules), set the allowed numbers, and restart the server.")]; }
  const box = h("div", {});
  if (st.qr) {
    if (!window.qrcode) await new Promise((res, rej) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"; s.onload = res; s.onerror = rej; document.head.append(s); }).catch(() => {});
    if (window.qrcode) { const q = window.qrcode(0, "L"); q.addData(st.qr); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2 }); }
    else box.append(h("pre", {}, st.qr));
  }
  return [h("h1", {}, "WhatsApp"), h("div", { class: "card" }, h("p", {}, "Status: ", h("b", {}, st.status)),
    st.qr ? [h("p", { class: "sub" }, "On the phone with the spare number: WhatsApp → Linked devices → Link a device, and scan this. It refreshes every ~20 seconds; reload the page."), box] : null)];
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
const ROUTES = { try: pageTry, traces: pageTraces, agents: pageAgents, rules: pageRules, personas: pagePersonas, tools: pageTools, modules: pageModules, notifications: pageNotifications, users: pageUsers, endpoints: pageEndpoints, custom: pageCustom, reminders: pageReminders, whatsapp: pageWhatsapp, profile: pageProfile };
let proxyChecked = false, proxyOk = false, prefsLoaded = false;
async function render() {
  if (!proxyChecked) {
    proxyChecked = true;
    try { const r = await fetch("/admin/api/whoami"); proxyOk = r.ok && (await r.json()).role === "admin"; } catch {}
    if (proxyOk) { KEY = ""; try { localStorage.removeItem("td-admin-key"); } catch {} }
  }
  if (!KEY && !proxyOk) { $app.replaceChildren(login()); return; }
  if (!prefsLoaded) { prefsLoaded = true; try { const p = await api("GET", "/v1/prefs"); if (p.lang) LANG = p.lang; } catch {} document.documentElement.lang = LANG; }
  const [page, arg] = (location.hash.slice(1) || "try").split("/");
  const fn = ROUTES[page] ?? pageTry;
  $app.replaceChildren(shell(page, h("p", { class: "muted" }, "Loading…")));
  try { const content = await fn(arg); $app.replaceChildren(shell(page in ROUTES ? page : "try", content)); }
  catch (e) { $app.replaceChildren(shell(page, [h("h1", {}, "Something went wrong"), h("p", {}, e.message)])); }
}
addEventListener("hashchange", render);
render();
