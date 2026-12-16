// Shared building blocks of the admin: state, API, small components and editors.
import { tr } from "/admin/i18n.js";

// replaceChildren/append would print "null" for skipped parts; let every component pass null freely
for (const m of ["replaceChildren", "append"]) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function (...kids) { return orig.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)); };
}

export const S = {
  LANG: (navigator.language || "en").startsWith("cs") ? "cs" : "en",
  KEY: "",
  proxyOk: false,
  prefs: {},
};
try { S.KEY = localStorage.getItem("td-admin-key") || ""; } catch {}

/** Text in the current language: L("Save", "Uložit") */
export const L = (en, cs) => (S.LANG === "cs" && cs !== undefined ? cs : en);

export function h(tag, attrs = {}, ...kids) {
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

export async function api(method, path, body) {
  const r = await fetch(path.replace(/^\/v1\//, "/admin/api/"), { method, headers: { ...(S.KEY ? { authorization: `Bearer ${S.KEY}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { S.onLogout?.(); throw new Error(L("Your admin key isn't valid.", "Admin klíč neplatí.")); }
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

export function toast(msg) { msg = tr(msg, S.LANG); const t = h("div", { class: "toast", role: "status" }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }
export async function guard(fn, okMsg) { try { await fn(); if (okMsg) toast(okMsg); return true; } catch (e) { toast(e.message); return false; } }
export const fmt = (iso) => iso ? new Date(iso).toLocaleString(S.LANG === "cs" ? "cs-CZ" : "en-GB", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
export const time = (iso) => iso ? new Date(iso).toLocaleTimeString(S.LANG === "cs" ? "cs-CZ" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
export function ago(iso) {
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return L("just now", "právě teď");
  if (s < 3600) return L(`${Math.round(s / 60)} min ago`, `před ${Math.round(s / 60)} min`);
  if (s < 86400) return L(`${Math.round(s / 3600)} h ago`, `před ${Math.round(s / 3600)} h`);
  return fmt(iso);
}
export const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

export function field(label, input, hint) { return h("label", {}, h("span", {}, label), input, hint ? h("span", { class: "hint" }, hint) : null); }

/** The header of every page: what it is, what it's for, where to read more */
export function pageHead(title, lead, opts = {}) {
  return h("div", { class: "head" },
    h("div", { class: "intro" }, h("h1", {}, title), lead ? h("p", { class: "lead" }, lead) : null,
      opts.docs ? h("a", { href: `#docs/${opts.docs}`, class: "small" }, L("How this works", "Jak to funguje")) : null),
    opts.actions ? h("div", { class: "actions" }, opts.actions) : null);
}

export function empty(text, action) { return h("div", { class: "empty" }, h("p", {}, text), action ?? null); }

/** An on/off switch */
export function sw(checked, onchange, label) {
  const input = h("input", { type: "checkbox", checked, onchange: (e) => onchange?.(e.target.checked, e) });
  const el = h("label", { class: label ? "inline" : "switch-only" }, h("span", { class: "switch" }, input, h("span", {})), label ?? null);
  el.input = input;
  return el;
}

/** Segmented buttons: one of a few choices */
export function seg(options, value, onchange) {
  const box = h("div", { class: "seg", role: "radiogroup" });
  const draw = () => box.replaceChildren(...options.map(([v, label, title]) => h("button", { type: "button", role: "radio", title, "aria-checked": String(v === value), "aria-pressed": String(v === value), onclick: () => { value = v; draw(); onchange?.(v); } }, label)));
  draw();
  box._value = () => value;
  return box;
}

/** Pick several from known options (chips); optional free entries */
export function chipPicker(options, selected, { free = false, placeholder, onchange } = {}) {
  const sel = new Set(selected ?? []);
  const box = h("div", { class: "chips-pick" });
  const all = () => [...new Set([...options.map((o) => (Array.isArray(o) ? o[0] : o)), ...sel])];
  const label = (v) => { const o = options.find((x) => (Array.isArray(x) ? x[0] : x) === v); return Array.isArray(o) ? o[1] : v; };
  const draw = () => {
    box.replaceChildren(...all().map((v) => h("button", { type: "button", class: "chipbtn", "aria-pressed": String(sel.has(v)), onclick: () => { sel.has(v) ? sel.delete(v) : sel.add(v); draw(); onchange?.([...sel]); } }, label(v))),
      free ? h("input", { class: "chip-add", placeholder: placeholder ?? L("other…", "jiné…"), onkeydown: (e) => { if (e.key === "Enter" && e.target.value.trim()) { e.preventDefault(); sel.add(e.target.value.trim()); draw(); onchange?.([...sel]); box.querySelector(".chip-add")?.focus(); } } }) : null);
  };
  draw();
  box._value = () => [...sel];
  return box;
}

export function tagEditor(id, items, onchange) {
  const box = h("div", { class: "tags", id });
  items = [...(items ?? [])];
  const draw = () => {
    box.replaceChildren(...items.map((t, i) => h("span", { class: "tag" }, t, h("button", { type: "button", "aria-label": `${L("Remove", "Odebrat")} ${t}`, onclick: () => { items.splice(i, 1); draw(); onchange?.([...items]); } }, "×"))),
      h("input", { placeholder: L("Add and press Enter", "Přidej a stiskni Enter"), onkeydown: (e) => { if ((e.key === "Enter" || e.key === ",") && e.target.value.trim()) { e.preventDefault(); items.push(e.target.value.trim().replace(/,$/, "")); draw(); onchange?.([...items]); box.querySelector("input").focus(); } },
        onblur: (e) => { if (e.target.value.trim()) { items.push(e.target.value.trim()); draw(); onchange?.([...items]); } } }));
  };
  box._value = () => items; draw();
  return box;
}

export function kvEditor(id, obj, { keyPh = L("name", "název"), valPh = L("value", "hodnota"), onchange } = {}) {
  const rows = Object.entries(obj ?? {}).map(([k, v]) => [k, v ?? ""]);
  const box = h("div", { class: "kv", id });
  const draw = () => box.replaceChildren(...rows.map((r, i) => h("div", { class: "kvrow" },
      h("input", { value: r[0], placeholder: keyPh, oninput: (e) => { r[0] = e.target.value; changed(); } }),
      h("input", { value: r[1], placeholder: valPh, oninput: (e) => { r[1] = e.target.value; changed(); } }),
      h("button", { type: "button", class: "ghost small", "aria-label": L("Remove", "Odebrat"), onclick: () => { rows.splice(i, 1); draw(); changed(); } }, "×"))),
    h("div", {}, h("button", { type: "button", class: "small", onclick: () => { rows.push(["", ""]); draw(); } }, L("Add a row", "Přidat řádek"))));
  const changed = () => onchange?.(box._value());
  box._value = () => Object.fromEntries(rows.filter((r) => r[0].trim()).map((r) => [r[0].trim(), r[1] === "" ? null : r[1]]));
  draw();
  return box;
}

/** JSON with short arrays (numbers, strings) kept on one line, so plans and lists stay readable */
export function pretty(v) {
  return JSON.stringify(v ?? null, null, 2)
    .replace(/\{\s+([^\[\]{}]*?)\s+\}/g, (m, inner) => inner.length > 90 ? m : `{ ${inner.replace(/\s*\n\s*/g, " ")} }`)
    .replace(/\[\s+([^\[\]]*?)\s+\]/g, (m, inner) => inner.length > 120 || /\{[^}]*\n/.test(inner) ? m : `[${inner.replace(/\s*\n\s*/g, " ")}]`);
}

/** A JSON editor: line numbers, live validation with the line of the error, format button, Tab indents */
export function codeEditor(value, { rows = 12, onchange, id } = {}) {
  const text = typeof value === "string" ? value : pretty(value);
  const ta = h("textarea", { class: "code-ta", spellcheck: "false", rows, id, style: `height: min(${rows * 20 + 24}px, 70vh)` });
  ta.value = text;
  const gutter = h("div", { class: "code-gutter", "aria-hidden": "true" });
  const status = h("span", { class: "code-status" });
  const box = h("div", { class: "code-ed" });
  let parsed = null, error = null;
  const check = () => {
    const lines = ta.value.split("\n").length;
    gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
    gutter.style.width = `${String(lines).length + 2.4}ch`;
    try { parsed = ta.value.trim() ? JSON.parse(ta.value) : null; error = null; }
    catch (e) {
      parsed = null;
      const pos = Number(String(e.message).match(/position (\d+)/)?.[1]);
      const line = Number.isFinite(pos) ? ta.value.slice(0, pos).split("\n").length : null;
      error = line ? L(`Error on line ${line}`, `Chyba na řádku ${line}`) : L("Not valid JSON", "Neplatný JSON");
    }
    status.textContent = error ?? L("Valid", "Platné");
    box.classList.toggle("bad", !!error);
  };
  ta.addEventListener("input", () => { check(); if (!error) onchange?.(parsed); });
  ta.addEventListener("scroll", () => { gutter.scrollTop = ta.scrollTop; });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); const { selectionStart: a, selectionEnd: b } = ta; ta.setRangeText("  ", a, b, "end"); check(); }
  });
  const format = h("button", { type: "button", class: "ghost small", onclick: () => { if (!error && parsed !== undefined) { ta.value = pretty(parsed); check(); } } }, L("Format", "Zarovnat"));
  box.append(h("div", { class: "code-body" }, gutter, ta), h("div", { class: "code-foot" }, status, format));
  check();
  box._value = () => { check(); if (error) throw new Error(error); return parsed; };
  box.set = (v) => { ta.value = pretty(v); check(); };
  return box;
}

/** `code` and **bold** in short help texts */
export function inlineMd(t) {
  const out = []; let rest = String(t ?? "");
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/;
  while (rest) { const m = rest.match(re); if (!m) { out.push(rest); break; } out.push(rest.slice(0, m.index)); out.push(m[0].startsWith("`") ? h("code", {}, m[0].slice(1, -1)) : h("b", {}, m[0].slice(2, -2))); rest = rest.slice(m.index + m[0].length); }
  return out;
}

/** A small Markdown renderer for the docs */
export function markdown(src) {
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

/** What each channel is, in words */
export const CHANNELS = {
  voice: [() => L("Voice (Home Assistant)", "Hlas (Home Assistant)"), () => L("Spoken requests from Home Assistant's voice assistant: speakers and satellites like the Echo.", "Mluvené dotazy z hlasového asistenta Home Assistantu: reproduktory a satelity jako Echo.")],
  whatsapp: [() => "WhatsApp", () => L("Messages to the assistant's WhatsApp number.", "Zprávy na WhatsApp číslo asistenta.")],
  map: [() => L("House map", "Mapa domu"), () => L("The chat on the house map.", "Chat na mapě domu.")],
  chat: [() => L("Chat in this app", "Chat v aplikaci"), () => L("The chat bubble in this admin app.", "Bublina s chatem v této aplikaci.")],
  phone: [() => L("Phone", "Telefon"), () => L("Phone calls, e.g. the garage call through Twilio.", "Telefonní hovory, např. hovor z garáže přes Twilio.")],
  sms: [() => "SMS", () => L("Text messages through Twilio.", "Textové zprávy přes Twilio.")],
  api: [() => L("API and shortcuts", "API a zkratky"), () => L("Scripts, phone shortcuts and automation tools calling a webhook.", "Skripty, zkratky v telefonu a automatizace volající webhook.")],
  cli: [() => L("Command line", "Příkazová řádka"), () => L("The td command on the server.", "Příkaz td na serveru.")],
};
export const chName = (c) => CHANNELS[c]?.[0]() ?? c;
export const chDesc = (c) => CHANNELS[c]?.[1]() ?? L("A channel used by an endpoint or a plugin.", "Kanál, který používá webhook nebo plugin.");
export const STYLES = () => [
  ["voice", L("Spoken", "Mluvený"), L("Short sentences, no lists or formatting: it's read aloud.", "Krátké věty bez odrážek a formátování: čte se nahlas.")],
  ["chat", L("Chat", "Chat"), L("Short, may use simple lists and emoji.", "Krátce, může mít jednoduché odrážky a emoji.")],
  ["written", L("Written", "Psaný"), L("Longer and formatted, like an e-mail.", "Delší a formátovaný, jako e-mail.")],
];
export const KIND = () => ({
  read: [L("Only reads", "Jen čte"), L("No side effects; agents use it freely.", "Nic nemění; agenti ho používají volně.")],
  write: [L("Changes things", "Mění věci"), L("Does something (a light, a message); agents use it when asked.", "Něco udělá (světlo, zprávu); agenti ho použijí, když o to požádáš.")],
  confirm: [L("Asks first", "Nejdřív se zeptá"), L("Runs only after you say yes.", "Spustí se, až řekneš ano.")],
});

/** Module names in the interface language (plugins keep their own) */
const MOD_CS = { clock: "Hodiny", "demo-house": "Ukázkový dům", "demo-ai": "Ukázkový model", openai: "OpenAI-kompatibilní", notifications: "Upozornění", "house-map": "Mapa domu",
  endpoints: "Webhooky", "custom-tools": "Vlastní nástroje", reminders: "Připomínky", "speech-hlas": "Řeč (Hlas)", "web-search": "Hledání na webu", homelab: "Homelab", packages: "Balíky", "school-lunch": "Školní jídelna" };
export const modName = (m) => (S.LANG === "cs" && MOD_CS[m.id]) || m.name;
