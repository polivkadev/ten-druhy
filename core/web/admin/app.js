// Ten druhý admin. Plain JS modules, no build step. Talks only to the server's /v1 API.
import { translateDom, tr } from "/admin/i18n.js";
import { S, L, h, api, toast, guard, fmt, time, ago, field, pageHead, seg, sw, chipPicker, empty, markdown, inlineMd, chName, modName } from "/admin/ui.js";
import { pageAgents, pageRules, pagePersonas } from "/admin/pages-brain.js";
import { pageTools, pageReminders } from "/admin/pages-abilities.js";
import { pageChannels, pageWhatsapp, pageHooks } from "/admin/pages-connect.js";
import { pageNotifications, pageHouse, pagePackages } from "/admin/pages-house.js";
import { pageSchool } from "/admin/pages-school.js";

const $app = document.getElementById("app");
// Leftover English strings from modules and the server get the Czech dictionary
new MutationObserver((muts) => { if (S.LANG !== "cs") return; for (const m of muts) for (const n of m.addedNodes) { if (n.nodeType === 1) translateDom(n, S.LANG); else if (n.nodeType === 3 && n.parentElement) translateDom(n.parentElement, S.LANG); } })
  .observe(document.body, { childList: true, subtree: true });
S.onLogout = () => logout();
function logout() { S.KEY = ""; S.proxyOk = false; try { localStorage.removeItem("td-admin-key"); } catch {} render(); }

// ---------- theme ----------
function applyTheme() {
  const t = S.prefs.theme ?? (() => { try { return localStorage.getItem("td-theme"); } catch { return null; } })() ?? "auto";
  if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
}
applyTheme();
const themeNow = () => document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

// ---------- navigation ----------
// Dashboards sit on top; the admin pages fold away under "Administration" while you look at a dashboard
const DASHBOARDS = () => [["map", L("Map", "Mapa"), () => mapOn], ["school", L("School", "Škola"), () => schoolOn]];
const NAV = () => [
  { group: "", items: [["home", L("Overview", "Přehled")]] },
  { group: L("Brain", "Mozek"), items: [["agents", L("Agents", "Agenti")], ["rules", L("Who answers", "Kdo odpovídá")], ["personas", L("Personality", "Osobnost")]] },
  { group: L("Abilities", "Schopnosti"), items: [["tools", L("Tools", "Nástroje")], ["reminders", L("Reminders", "Připomínky")]] },
  { group: L("Connections", "Spojení"), items: [["channels", L("Channels", "Kanály")], ["whatsapp", "WhatsApp", "sub"], ["hooks", L("Webhooks", "Webhooky"), "sub"]] },
  { group: L("House", "Dům"), items: [["notifications", L("Notifications", "Upozornění")], ["packages", L("Packages", "Balíky")], ["house", L("House plan", "Plán domu")]] },
  { group: L("System", "Systém"), items: [["users", L("People and keys", "Lidé a klíče")], ["modules", L("Modules", "Moduly")], ["interface", L("Interface", "Rozhraní")], ["backup", L("Backup", "Záloha")], ["docs", L("Docs", "Dokumentace")]] },
];
// old addresses keep working
const ALIAS = { try: "home", traces: "home", custom: "tools/custom", endpoints: "hooks", profile: "backup" };
let attention = 0, mapOn = false, schoolOn = false;
const isDashboard = (page) => DASHBOARDS().some(([id, , on]) => id === page && on());
// the admin fold: always open on an admin page; on a dashboard closed unless opened by hand this session
const adminFold = () => { try { return sessionStorage.getItem("td-admin-open"); } catch { return null; } };
const adminOpenFor = (page) => !isDashboard(page) || adminFold() === "1";
function setAdminOpen(side, open) {
  const btn = side?.querySelector(".admintoggle"), box = side?.querySelector(".adminnav");
  if (!btn || !box) return;
  btn.setAttribute("aria-expanded", String(open));
  box.hidden = !open;
}
const navLink = (page) => ([id, name, cls]) => h("a", { href: `#${id}`, class: [page === id ? "on" : "", cls ?? ""].join(" ").trim() || null, "aria-current": page === id ? "page" : null },
  name, id === "modules" && attention ? h("span", { class: "badge", title: L("Modules that need setup", "Moduly, které chtějí nastavit") }, attention) : null);

function shell(page, content) {
  const full = page === "map";
  const layout = h("div", { class: `layout${full ? " drawer" : ""}` });
  const close = () => layout.classList.remove("menu-open");
  const dash = DASHBOARDS().filter(([, , on]) => on());
  const groups = NAV().map((g) => h("div", { class: "navgroup" }, g.group ? h("span", {}, g.group) : null, g.items.map(navLink(page))));
  let admin = groups;
  if (dash.length) {
    const open = adminOpenFor(page);
    const toggle = h("button", { type: "button", class: "admintoggle", "aria-expanded": String(open), "aria-controls": "adminnav",
      onclick: (e) => { const side = e.currentTarget.closest(".side"), now = e.currentTarget.getAttribute("aria-expanded") !== "true"; setAdminOpen(side, now); try { sessionStorage.setItem("td-admin-open", now ? "1" : "0"); } catch {} } },
      h("span", {}, L("Administration", "Správa")),
      attention ? h("span", { class: "badge", title: L("Modules that need setup", "Moduly, které chtějí nastavit") }, attention) : null,
      h("span", { class: "chev", "aria-hidden": "true" }));
    const box = h("div", { class: "adminnav", id: "adminnav" }, groups);
    box.hidden = !open;
    admin = [h("div", { class: "navgroup dashboards" }, h("span", {}, L("Dashboards", "Přehledy")), dash.map(navLink(page))), h("div", { class: "admin" }, toggle, box)];
  }
  layout.append(
    h("button", { type: "button", class: "menu-toggle", "aria-label": L("Menu", "Menu"), onclick: () => layout.classList.toggle("menu-open") }, h("span"), h("span"), h("span")),
    h("div", { class: "menu-shade", onclick: close }),
    h("nav", { class: "side", "aria-label": L("Sections", "Sekce"), onclick: (e) => { if (e.target.closest("a")) close(); } },
      h("a", { class: "brand", href: "#" }, h("span", { class: "ring", "aria-hidden": "true" }), "Ten druhý"),
      admin,
      h("div", { class: "foot" }, h("a", { href: "#", onclick: (e) => { e.preventDefault(); logout(); } }, L("Sign out", "Odhlásit")))),
    h("main", { class: full ? "full" : null }, content),
    !full && S.prefs.chat !== false ? chatBubble() : null);
  return layout;
}

function login() {
  const input = h("input", { type: "password", placeholder: "td_…", autocomplete: "current-password" });
  return h("div", { class: "login panel" },
    h("h1", {}, "Ten druhý"), h("p", { class: "sub" }, L("Enter an admin API key. The first start of the server prints one and keeps a copy in data/admin-key.txt.", "Zadej admin API klíč. První start serveru ho vypíše a uloží kopii do data/admin-key.txt.")),
    h("form", { onsubmit: async (e) => { e.preventDefault(); S.KEY = input.value.trim(); try { await api("GET", "/v1/settings"); localStorage.setItem("td-admin-key", S.KEY); render(); } catch (err) { toast(err.message); } } },
      h("div", { class: "row" }, input, h("button", { class: "primary" }, L("Sign in", "Přihlásit")))));
}

// ---------- the chat bubble: talk to Ten druhý from any page ----------
const chat = { open: false, log: [] };
try { Object.assign(chat, JSON.parse(sessionStorage.getItem("td-chat") ?? "{}")); } catch {}
const keepChat = () => { try { sessionStorage.setItem("td-chat", JSON.stringify({ open: chat.open, log: chat.log.slice(-40) })); } catch {} };
function chatBubble() {
  const wrap = h("div", { class: "chatdock" });
  const draw = () => {
    if (!chat.open) { wrap.replaceChildren(h("button", { class: "chatfab", onclick: () => { chat.open = true; keepChat(); draw(); wrap.querySelector("input")?.focus(); } }, h("span", { class: "ring", "aria-hidden": "true" }), L("Ten druhý", "Ten druhý"))); return; }
    const log = h("div", { class: "chatlog", "aria-live": "polite" },
      chat.log.length ? chat.log.map((m) => h("div", { class: `bubble ${m.me ? "me" : "bot"}` }, m.text,
        m.turn ? h("div", { class: "meta" }, [m.agent, m.ms ? `${(m.ms / 1000).toFixed(1)} s` : null].filter(Boolean).join(" · "), " · ", h("a", { href: `#traces/${m.turn}` }, L("what happened", "co se dělo"))) : null))
        : h("p", { class: "hint" }, L("Ask anything, like on the speaker or WhatsApp. Each answer shows which agent answered and links to what happened.", "Zeptej se na cokoli, jako na reproduktoru nebo ve WhatsAppu. U každé odpovědi uvidíš, který agent odpověděl, a odkaz na to, co se dělo.")));
    const input = h("input", { placeholder: L("Write a message…", "Napiš zprávu…"), autocomplete: "off" });
    const send = async (e) => {
      e.preventDefault();
      const t = input.value.trim(); if (!t) return;
      chat.log.push({ me: true, text: t }); chat.log.push({ text: "…", pending: true }); keepChat(); draw();
      try {
        const r = await api("POST", "/v1/turn", { channel: "chat", session: "admin-chat", text: t, wait: 60000 });
        chat.log.pop();
        S.agentNames ??= Object.fromEntries(((await api("GET", "/v1/settings").catch(() => ({}))).agents ?? []).map((a) => [a.id, a.name || a.id]));
        chat.log.push({ text: r.answer ?? r.error ?? `(${r.status})`, agent: S.agentNames[r.agent] ?? r.agent, ms: r.ms, turn: r.turnId });
        if (r.followUp) { keepChat(); draw(); const t2 = await waitTurn(r.followUp); chat.log.push({ text: t2.answer ?? `(${t2.status})`, agent: S.agentNames?.[t2.agent] ?? t2.agent, turn: r.followUp }); }
      } catch (err) { chat.log.pop(); chat.log.push({ text: err.message }); }
      keepChat(); draw();
      wrap.querySelector("input")?.focus();
    };
    wrap.replaceChildren(h("section", { class: "chatpanel", "aria-label": "Ten druhý" },
      h("header", {}, h("span", { class: "ring", "aria-hidden": "true" }), h("b", {}, "Ten druhý"),
        chat.log.length ? h("button", { class: "ghost small", onclick: () => { chat.log = []; keepChat(); draw(); } }, L("New conversation", "Nová konverzace")) : null,
        h("button", { class: "ghost", "aria-label": L("Close", "Zavřít"), onclick: () => { chat.open = false; keepChat(); draw(); } }, "×")),
      log, h("form", { onsubmit: send }, input, h("button", { class: "primary" }, L("Send", "Poslat")))));
    requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  };
  draw();
  return wrap;
}
async function waitTurn(id) {
  for (let i = 0; i < 240; i++) { const t = await api("GET", `/v1/turns/${id}`); if (t.status !== "pending" && t.status !== "running") return t; await new Promise((r) => setTimeout(r, 500)); }
  return { status: "still pending" };
}

// ---------- Overview: today, what needs attention, and all activity ----------
const CH_COLORS = ["var(--ok)", "var(--info)", "var(--wait)", "var(--hand)", "var(--bad)", "var(--accent)"];
let actFilter = { channel: "", status: "" };
async function pageHome() {
  const [turns, mods, s] = await Promise.all([api("GET", "/v1/turns?limit=500"), api("GET", "/v1/modules"), api("GET", "/v1/settings")]);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const today = turns.filter((t) => new Date(t.created) >= day);
  const byCh = {}; for (const t of today) byCh[t.channel] = (byCh[t.channel] ?? 0) + 1;
  const chans = Object.entries(byCh).sort((a, b) => b[1] - a[1]);
  const errors = today.filter((t) => t.status === "error");
  const timed = today.filter((t) => t.ms && (s.agents ?? []).find((a) => a.id === t.agent)?.mode !== "async");
  const avg = timed.length ? timed.map((t) => t.ms).sort((a, b) => a - b)[Math.floor(timed.length / 2)] : null;
  const R = 90, C = 2 * Math.PI * R, total = today.length || 1;
  let off = 0;
  const ring = h("div", { class: "todayring" });
  ring.innerHTML = `<svg viewBox="0 0 220 220" role="img" aria-label="${today.length}"><circle cx="110" cy="110" r="${R}" fill="none" stroke="var(--rule)" stroke-width="18"/>` +
    chans.map(([, n], i) => { const len = (n / total) * C; const sg = `<circle cx="110" cy="110" r="${R}" fill="none" stroke="${CH_COLORS[i % CH_COLORS.length]}" stroke-width="18" stroke-dasharray="${Math.max(0, len - 3)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 110 110)"/>`; off += len; return sg; }).join("") +
    `<text x="110" y="108" text-anchor="middle" font-family="var(--display)" font-weight="800" font-size="44" fill="var(--ink)">${today.length}</text><text x="110" y="136" text-anchor="middle" font-size="14" fill="var(--ink-2)">${L("today", "dnes")}</text></svg>`;
  const on = new Set(s["modules.enabled"] ?? []);
  const needs = mods.filter((m) => on.has(m.id) && m.missing?.length);
  const realModel = mods.some((m) => m.category === "models" && on.has(m.id));
  const demoOn = mods.filter((m) => m.category === "demo" && on.has(m.id));
  const attn = [
    ...needs.map((m) => h("div", { class: "notice" }, h("b", {}, m.name), L(` is on but missing: ${m.missing.join(", ")}. `, ` je zapnutý, ale chybí: ${m.missing.join(", ")}. `), h("a", { href: "#modules" }, L("Set it up", "Nastavit")))),
    ...(demoOn.length && realModel ? [h("div", { class: "notice info" }, L(`Demo modules are still on (${demoOn.map((m) => m.name).join(", ")}). `, `Ukázkové moduly jsou pořád zapnuté (${demoOn.map((m) => m.name).join(", ")}). `), h("a", { href: "#modules" }, L("Turn them off", "Vypnout")))] : []),
    ...(!realModel ? [h("div", { class: "notice info" }, L("No real model is connected, so the demo model answers. ", "Není připojený žádný skutečný model, odpovídá ukázkový. "), h("a", { href: "#modules" }, L("Connect a model", "Připojit model")))] : []),
    ...errors.slice(0, 3).map((t) => h("div", { class: "notice" }, L(`Failed: “${t.text.slice(0, 80)}”. `, `Nepovedlo se: „${t.text.slice(0, 80)}“. `), h("a", { href: `#traces/${t.id}` }, L("What happened", "Co se stalo")))),
  ];
  // activity list with filters
  const allCh = [...new Set(turns.map((t) => t.channel))];
  const box = h("div", {});
  const drawList = () => {
    const shown = turns.filter((t) => (!actFilter.channel || t.channel === actFilter.channel) && (!actFilter.status || t.status === actFilter.status)).slice(0, 100);
    let lastDay = "";
    box.replaceChildren(h("div", { class: "modlist" }, shown.map((t) => {
      const d = new Date(t.created).toDateString();
      const sep = d !== lastDay ? h("div", { class: "daysep" }, new Date(t.created).toLocaleDateString(L("en-GB", "cs-CZ"), { weekday: "long", day: "numeric", month: "long" })) : null;
      lastDay = d;
      return [sep, h("a", { class: "actrow", href: `#traces/${t.id}` },
        h("span", { class: "acttime" }, time(t.created)), h("span", { class: "actch" }, chName(t.channel)),
        h("span", { class: "actq" }, t.text), h("span", { class: "acta" }, t.answer ?? t.error ?? ""),
        h("span", { class: "actmeta" }, h("span", { class: `chip ${t.status}` }, statusName(t.status)), (s.agents ?? []).find((a) => a.id === t.agent)?.name ?? t.agent ?? ""))];
    })), !shown.length ? empty(L("Nothing here.", "Nic tu není.")) : null);
  };
  drawList();
  const chSel = h("select", { onchange: (e) => { actFilter.channel = e.target.value; drawList(); } }, h("option", { value: "" }, L("All channels", "Všechny kanály")), allCh.map((c) => h("option", { value: c, selected: c === actFilter.channel }, chName(c))));
  const stSel = h("select", { onchange: (e) => { actFilter.status = e.target.value; drawList(); } }, [["", L("Any result", "Jakýkoli výsledek")], ["done", statusName("done")], ["pending", statusName("pending")], ["error", statusName("error")]].map(([v, l]) => h("option", { value: v, selected: v === actFilter.status }, l)));
  return [pageHead(L("Overview", "Přehled"), L("What Ten druhý did today, what needs your attention, and every request it handled.", "Co dnes Ten druhý dělal, co potřebuje tvou pozornost a všechny dotazy, které vyřídil.")),
    h("div", { class: "panel" }, h("div", { class: "today" }, ring,
      h("div", { class: "section" },
        h("div", { class: "figures" },
          h("div", { class: "figure" }, h("b", {}, today.length), h("span", {}, L("requests today", "dotazů dnes"))),
          h("div", { class: "figure" }, h("b", {}, avg !== null ? `${(avg / 1000).toFixed(1)} s` : "–"), h("span", {}, L("typical quick answer", "běžná rychlá odpověď"))),
          h("div", { class: "figure" }, h("b", {}, errors.length), h("span", {}, L("failed", "nepovedených")))),
        chans.length ? h("div", { class: "legend" }, chans.map(([c, n], i) => h("span", {}, h("i", { style: `background:${CH_COLORS[i % CH_COLORS.length]}` }), `${chName(c)} ${n}`))) : h("p", { class: "muted" }, L("No requests yet today.", "Dnes zatím žádné dotazy."))))),
    attn.length ? h("section", { class: "section" }, h("h2", {}, L("Needs attention", "Potřebuje pozornost")), attn) : null,
    h("section", { class: "section" }, h("div", { class: "spread" }, h("h2", {}, L("Activity", "Aktivita")), h("div", { class: "row" }, chSel, stSel)), box)];
}
const statusName = (st) => ({ done: L("done", "hotovo"), pending: L("waiting", "čeká"), running: L("running", "běží"), error: L("failed", "chyba") })[st] ?? st;

async function traceDetail(_render, id) {
  const t = await api("GET", `/v1/turns/${id}`);
  const steps = (t.trace ?? []).map((st) => {
    let title, body = null;
    if (st.type === "route") { title = [L("Chosen: ", "Vybrán: "), h("b", {}, st.agent), st.rule ? L(` (rule ${st.rule})`, ` (pravidlo ${st.rule})`) : L(" (no rule matched)", " (žádné pravidlo nesedělo)")]; body = st.checked?.length ? h("div", { class: "hint" }, st.checked.map((c) => h("div", {}, `${c.matched ? "✓" : "✗"} ${c.rule}: ${c.why}`))) : null; }
    else if (st.type === "model") { title = [L("Model ", "Model "), h("b", {}, `${st.provider}/${st.model}`), ` · ${st.ms} ms`, st.usage ? ` · ${st.usage.input}→${st.usage.output} tok.` : ""]; body = [st.text ? h("p", {}, st.text) : null, st.toolCalls?.length ? h("pre", {}, st.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join("\n")) : null]; }
    else if (st.type === "tool") { title = [L("Tool ", "Nástroj "), h("b", {}, st.name), st.ms !== undefined ? ` · ${st.ms} ms` : "", st.pending ? L(" · waiting for yes", " · čeká na ano") : "", st.confirmed ? L(" · confirmed", " · potvrzeno") : ""]; body = h("pre", {}, `${JSON.stringify(st.args)}\n→ ${st.error ? `error: ${st.error}` : st.summary ? st.summary : st.result ?? ""}`); }
    else if (st.type === "handoff") title = [L("Handed over ", "Předáno "), `${st.from ?? ""} → ${st.to ?? ""}`, st.request ? `: ${st.request}` : ""];
    else { title = st.type; body = h("pre", {}, JSON.stringify(st, null, 2)); }
    return h("div", { class: `step ${st.type}` }, h("div", { class: "step-title" }, title), body);
  });
  return [h("div", { class: "head" }, h("div", { class: "intro" }, h("a", { href: "#home", class: "small" }, L("← Overview", "← Přehled")), h("h1", {}, L("What happened", "Co se dělo")))),
    h("div", { class: "panel" }, h("div", { class: "grid2" },
      h("div", {}, h("div", { class: "label" }, L("Request", "Dotaz")), h("p", {}, t.text), h("p", { class: "hint" }, `${chName(t.channel)} · ${fmt(t.created)}`)),
      h("div", {}, h("div", { class: "label" }, L("Answer", "Odpověď")), h("p", {}, t.answer ?? t.error ?? ""), h("p", { class: "hint" }, h("span", { class: `chip ${t.status}` }, statusName(t.status)), t.ms ? ` · ${(t.ms / 1000).toFixed(1)} s` : "")))),
    h("div", { class: "timeline" }, steps)];
}

// ---------- the map, inside the app ----------
function pageMap() {
  return [h("iframe", { class: "housemap", src: `/map/?embed=1&theme=${themeNow()}`, title: L("House map", "Mapa domu"), allow: "microphone" })];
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
  homelab: { en: ["Checks servers and services; WhatsApp when something breaks."], cs: ["Hlídá servery a služby; když se něco rozbije, napíše na WhatsApp.", "Pevné kontroly jen pro čtení: webové adresy, otevřené porty, místo na disku a kontejnery na tomhle serveru, stavy v Home Assistantu (třeba zálohy). Běží každých pár minut; „běží všechno?“ odpoví podle nich, a když něco dvakrát po sobě selže (nebo se vrátí), lidé z alertTo dostanou zprávu na WhatsApp. Že spadl tenhle server sám, poznat neumí: na to je potřeba hlídač jinde."] },
  packages: { en: ["Packages from your e-mail, into the calendar."], cs: ["Balíky z e-mailů, do kalendáře.", "Přečte e-maily o zásilkách přes poštovní nástroj (třeba MCP server pošty ve Vlastních nástrojích), vede seznam balíků (obchod, co, dopravce, číslo, stav, kdy dorazí, výdejna), očekávané doručení zapíše do kalendáře a pošle zprávu na WhatsApp, když balík čeká na vyzvednutí. „Co mi má přijít?“ odpoví podle seznamu. Které nástroje, co hledat, který kalendář a komu psát, je v nastavení."] },
  "school-lunch": { en: ["The school canteen menu from Strava.cz."], cs: ["Jídelníček školní jídelny ze Strava.cz.", "Čte jídelníček školní jídelny ze Strava.cz: „co je dnes k obědu?“, „co má zítra ve škole?“, včetně toho, co je objednané, a alergenů. Strava.cz nemá oficiální API; používá stejná volání jako jejich web, takže se může rozbít, když ho změní. Potřebuje číslo jídelny a přihlášení ze strava.cz."] },
  "web-search": { en: ["Look things up on the web and read pages."], cs: ["Hledání na webu a čtení stránek.", "Agenti si můžou dohledat věci na webu: `web_search` odpoví na otázku z webu i se zdroji, `web_fetch` přečte jednu stránku jako text. Standardně hledá přes Gemini s Google Search a klíčem z modulu Gemini, takže se nikde nemusíš registrovat; jde i Brave Search (zdarma, vlastní klíč) nebo vlastní SearXNG. Stránky z domácí sítě číst nesmí, pokud to nepovolíš."] },
  "demo-house": { en: ["A pretend house for trying things out."], cs: ["Smyšlený dům na vyzkoušení.", "Smyšlený dům v paměti (čtyři místnosti, světla, pračka, dva lidé), abys mohl Toho druhého zkusit bez Home Assistantu. Až připojíš skutečný dům, vypni ho."] },
  "demo-ai": { en: ["A pretend model that works offline."], cs: ["Smyšlený model, funguje offline.", "Model, který běží offline a rozumí pár požadavkům (světla, počasí, čas). Na vyzkoušení a do testů; skuteční agenti používají Gemini, Anthropic, OpenAI-kompatibilní modely nebo Claude Code."] },
};
const modSummary = (m) => (MOD_COPY[m.id]?.[S.LANG] ?? MOD_COPY[m.id]?.en)?.[0] ?? m.description;
const modHelp = (m) => (S.LANG === "cs" ? MOD_COPY[m.id]?.cs?.[1] : null) ?? m.help ?? m.description;
// settings that have their own page; the module's detail links there instead of showing raw JSON
const MOD_PAGE = { notifications: ["notifications", "Notifications", ["kinds", "remindWhen"]], endpoints: ["endpoints", "Endpoints", ["endpoints"]], "custom-tools": ["custom", "Custom tools", ["tools", "mcpServers"]], whatsapp: ["whatsapp", "WhatsApp", ["allowed"]], "house-map": ["house", "House map", []], reminders: ["reminders", "Reminders", []] };
const openMods = new Set();
let modFilter = "all";
async function pageModules() {
  const [mods, s] = await Promise.all([api("GET", "/v1/modules"), api("GET", "/v1/settings")]);
  for (const m of mods) m.name = modName(m);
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
    h("div", { class: "modbar" }, h("span", { class: "muted" }, `${nOn} ${S.LANG === "cs" ? "zapnuto" : "on"} · ${mods.length - nOn} ${S.LANG === "cs" ? "vypnuto" : "off"}`),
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
    m.error ? h("div", { class: "notice" }, L("This plugin didn't load, so it's skipped: ", "Tenhle plugin se nenačetl, takže se přeskočí: "), h("code", {}, m.error), L(" Fix the file and restart the server.", " Oprav soubor a restartuj server.")) : null,
    h("div", { class: "row" },
      page ? h("a", { href: `#${page[0]}`, class: "button" }, `${tr("Open", S.LANG)} ${tr(page[1], S.LANG)}`) : null,
      m.docs ? h("a", { href: `#docs/${m.docs}`, class: "small" }, "Read more") : null),
    fields.length ? h("div", { class: "form" }, h("div", { class: "grid2" }, fields.map(([k, spec]) => settingField(m, k, spec, cur[k]))),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => saveModule(m, cur) }, "Save settings"))) : null) : null;
  return h("div", { class: `modrow${on ? "" : " off"}${open ? " open" : ""}` },
    toggle,
    h("button", { type: "button", class: "modmain", "aria-expanded": String(open), onclick: toggleOpen },
      h("span", { class: "modname" }, m.name, m.source === "plugin" ? h("span", { class: "tagpill" }, "Your plugin") : null, needs ? h("span", { class: "chip setup" }, "Needs setup") : null, m.error ? h("span", { class: "chip error" }, L("Failed to load", "Nenačetl se")) : null),
      h("span", { class: "modsum" }, modSummary(m)),
      h("span", { class: "chev", "aria-hidden": "true" }, "›")),
    detail);
}
/** One setting as a proper control: text, secret, number, switch, list, key–value or JSON */
function settingField(m, k, spec, value) {
  const id = `mod-${m.id}-${k}`;
  const fromEnv = spec.env && m.envSet?.[k] && (value === undefined || value === "");
  const hint = [spec.help, !fromEnv && spec.env ? `${tr("Or set the environment variable", S.LANG)} ${spec.env}.` : null].filter(Boolean).join(" ");
  const label = (control, wide) => h("label", { for: id, style: wide ? "grid-column: 1 / -1" : null }, h("span", {}, spec.label, spec.required && !fromEnv ? h("span", { class: "req" }, " *") : null), control, hint ? h("span", { class: "hint" }, hint) : null);
  if (fromEnv && spec.type !== "json" && spec.type !== "boolean") return label(h("input", { id, type: spec.secret ? "password" : "text", autocomplete: "off", placeholder: `${tr("Set on the server in", S.LANG)} ${spec.env}` }));
  const v = value ?? spec.default;
  if (spec.type === "boolean") return h("label", { class: "inline" }, h("span", { class: "switch" }, h("input", { id, type: "checkbox", checked: v === true }), h("span", {})), spec.label);
  if (spec.type === "number") return label(h("input", { id, type: "number", value: v ?? "" }));
  if (spec.entities) return label(entityPicker(id, Array.isArray(v) ? v : [], spec.entities), true);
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
/** A list of Home Assistant entities: chips with names, search by name or id, and suggestions from the module */
function entityPicker(id, list, opts) {
  list = [...list];
  let all = [], sugg = null, suggErr = null, q = "";
  const byId = () => new Map(all.map((e) => [e.entity_id, e]));
  const box = h("div", { class: "entpick", id, "data-kind": "entities" });
  box._value = () => list;
  const add = (e) => { if (!list.includes(e)) list.push(e); q = ""; draw(); box.querySelector("input")?.focus(); };
  const stateWord = (st) => st === "on" ? L("on", "zapnuto") : st === "off" ? L("off", "vypnuto") : st;
  const draw = () => {
    const m = byId();
    const chips = h("div", { class: "tags" }, list.map((e, i) => h("span", { class: "tag", title: e },
      m.get(e)?.name ?? e, m.get(e) ? h("small", { class: "muted" }, ` ${stateWord(m.get(e).state)}`) : null,
      h("button", { type: "button", "aria-label": `Remove ${e}`, onclick: () => { list.splice(i, 1); draw(); } }, "×"))),
      h("input", { value: q, placeholder: all.length ? L("Search Home Assistant by name…", "Hledat v Home Assistantu podle názvu…") : L("Loading entities…", "Načítám entity…"), autocomplete: "off",
        oninput: (ev) => { q = ev.target.value; drawResults(); },
        onkeydown: (ev) => { if (ev.key === "Enter") { ev.preventDefault(); const first = results()[0]; if (first) add(first.entity_id); else if (/^[a-z_]+\.[a-z0-9_]+$/.test(q.trim())) add(q.trim()); } } }));
    const res = h("div", { class: "entresults" });
    const drawResults = () => res.replaceChildren(...results().map((e) => h("button", { type: "button", class: "entres", onclick: () => add(e.entity_id) },
      h("span", {}, e.name), h("code", {}, e.entity_id), h("small", { class: "muted" }, stateWord(e.state)))));
    const sug = sugg === null && !suggErr ? (opts.suggest ? h("p", { class: "small muted" }, L("Looking for suggestions…", "Hledám návrhy…")) : null)
      : suggErr ? h("p", { class: "small muted" }, L("No suggestions: ", "Návrhy nejsou: "), suggErr)
      : (() => { const left = sugg.filter((x) => !list.includes(x.entity_id)); return left.length ? h("div", { class: "entsugg" }, h("span", { class: "small" }, L("Suggestions from Home Assistant:", "Návrhy z Home Assistantu:")),
          left.map((x) => h("button", { type: "button", class: "chip", title: `${x.entity_id} · ${x.reason}`, onclick: () => add(x.entity_id) }, `+ ${x.name}`, h("small", { class: "muted" }, ` ${x.reason}`)))) : null; })();
    box.replaceChildren(chips, res, sug);
    drawResults();
    if (q) box.querySelector("input")?.focus();
  };
  const results = () => {
    const t = q.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    if (!t) return [];
    return all.filter((e) => !list.includes(e.entity_id) && `${e.name} ${e.entity_id}`.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").includes(t)).slice(0, 8);
  };
  draw();
  api("GET", `/v1/m/home-assistant/entities?domains=${(opts.domains ?? []).join(",")}`).then((r) => { all = r; draw(); }).catch(() => {});
  if (opts.suggest) api("GET", opts.suggest).then((r) => { sugg = r; draw(); }).catch((e) => { suggErr = e.message; draw(); });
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



// ---------- People and keys ----------
const ROLES = () => [["admin", L("Admin", "Správce")], ["adult", L("Adult", "Dospělý")], ["child", L("Child", "Dítě")], ["guest", L("Guest", "Host")]];
/** One person: role, what they may not use, their paired devices and a button that pairs a new one */
function personRow(u, mods, devices) {
  const save = (patch) => guard(async () => { await api("PUT", `/v1/users/${encodeURIComponent(u.id)}`, { name: u.name, lang: u.lang, role: u.role, scope: u.scope, about: u.about ?? "", ...patch }); Object.assign(u, patch); }, L("Saved", "Uloženo"));
  const withTools = mods.filter((m) => m.enabled && m.tools?.length).map((m) => [`module:${m.id}`, modName(m)]);
  const scope = u.scope ?? {};
  const mine = devices.filter((d) => d.user === u.id);
  const pairOut = h("div", {});
  const pair = () => guard(async () => {
    const r = await api("POST", "/v1/devices/pair", { user: u.id });
    const { default: qrcode } = await import("/admin/vendor/qrcode.js");
    const q = qrcode(0, "M"); q.addData(r.link); q.make();
    const box = h("div", { class: "pairbox" });
    box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
    pairOut.replaceChildren(h("div", { class: "panel pair" }, box, h("div", {},
      h("p", {}, L("Scan it with the phone's camera (or in the app), or open ", "Naskenuj fotoaparátem telefonu (nebo v aplikaci), nebo otevři "), h("code", {}, `${r.server}/app/`), L(" and type the code:", " a zadej kód:")),
      h("p", { class: "paircode" }, r.code.replace(/(.{4})/, "$1 ")),
      h("p", { class: "hint" }, L(`Works once, for ${r.minutes} minutes. On an iPhone, add the web app to the home screen first and pair it there.`, `Platí jednou, ${r.minutes} minut. Na iPhonu nejdřív přidej webovou aplikaci na plochu a spáruj ji tam.`)))));
  });
  return h("div", { class: "person" },
    h("div", { class: "remrow" }, h("div", { class: "remwhat" }, h("b", {}, u.name || u.id), h("span", { class: "hint" }, `${u.id} · ${u.lang ?? "–"}`)),
      seg(ROLES(), u.role ?? "adult", (v) => save({ role: v }))),
    h("div", { class: "grid2" },
      field(L("May not use", "Nesmí používat"), chipPicker([...withTools, ...(scope.deny ?? []).filter((x) => !withTools.some(([v]) => v === x)).map((x) => [x, x])], scope.deny ?? [], { free: true, placeholder: "mail_*", onchange: (v) => save({ scope: { ...scope, deny: v.length ? v : undefined } }) }), L("Tools of these modules are taken away for this person, whatever the agent.", "Nástroje těchto modulů tento člověk nedostane, ať odpovídá kterýkoli agent.")),
      field(L("Hand-off to the deep agent", "Předání hlubokému agentovi"), sw(scope.handoff !== false, (v) => save({ scope: { ...scope, handoff: v } }), L("allowed", "povoleno")), L("Off: only the fast agent answers (no notes, mail or documents).", "Vypnuto: odpovídá jen rychlý agent (žádné poznámky, maily ani dokumenty)."))),
    field(L("What agents should know about this person", "Co mají agenti o tomto člověku vědět"),
      h("textarea", { rows: 2, value: u.about ?? "", placeholder: L("e.g. Her own notes go in the Anna/ folder.", "např. Její vlastní poznámky patří do složky Anna/."), onchange: (e) => save({ about: e.target.value.trim() }) })),
    h("div", { class: "devices" },
      mine.map((d) => h("div", { class: "remrow" }, h("div", { class: "remwhat" }, h("span", {}, `📱 ${d.name}`), h("span", { class: "hint" }, [d.platform, d.push ? L("push on", "upozornění zapnutá") : null, d.lastUsed ? `${L("used", "použito")} ${ago(d.lastUsed)}` : null].filter(Boolean).join(" · "))),
        h("button", { class: "ghost small danger", onclick: () => { if (confirm(L(`Sign out ${d.name}?`, `Odhlásit ${d.name}?`))) guard(async () => { await api("DELETE", `/v1/devices/${d.id}`); render(); }, L("Signed out", "Odhlášeno")); } }, L("Sign out", "Odhlásit")))),
      h("button", { class: "small", onclick: pair }, L("Pair a phone or tablet", "Spárovat telefon nebo tablet")), pairOut));
}

async function pageUsers() {
  const [users, keys0, devices, mods] = await Promise.all([api("GET", "/v1/users"), api("GET", "/v1/keys"), api("GET", "/v1/devices").catch(() => []), api("GET", "/v1/modules").catch(() => [])]);
  const keys = keys0.filter((k) => !k.name.startsWith("device:"));
  const uId = h("input", { placeholder: "pavel" }), uName = h("input", { placeholder: "Pavel" }), uLang = h("select", {}, h("option", { value: "cs" }, "čeština"), h("option", { value: "en" }, "English"));
  const kName = h("input", { placeholder: "Home Assistant" });
  const kRole = seg([["channel", L("One channel", "Jeden kanál")], ["admin", L("Everything (admin)", "Vše (admin)")]], "channel");
  const kChan = h("input", { placeholder: "voice" }), kUser = h("select", {}, h("option", { value: "" }, L("nobody", "nikdo")), users.map((u) => h("option", { value: u.id }, u.name || u.id)));
  const shown = h("div", {});
  // connect Claude Code (or another MCP client) to set things up by talking
  const mcpOut = h("div", {});
  const mcpUrl = `${location.origin}/v1/mcp`;
  const mcpBox = h("section", { class: "section" }, h("h2", {}, L("Set it up with Claude Code", "Nastavit přes Claude Code")),
    h("p", { class: "sub" }, L("Ten druhý is an MCP server too. Connect Claude Code and let it set things up with you: modules, models, rules, tests, traces. It needs an admin key.", "Ten druhý je zároveň MCP server. Připoj Claude Code a nech ho nastavit všechno s tebou: moduly, modely, pravidla, testy, průběhy. Potřebuje admin klíč.")),
    h("div", { class: "panel" },
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => guard(async () => {
        const r = await api("POST", "/v1/keys", { name: "Claude Code (MCP)", role: "admin" });
        const cmd = `claude mcp add --transport http ten-druhy ${mcpUrl} --header "Authorization: Bearer ${r.key}"`;
        mcpOut.replaceChildren(h("p", { class: "small" }, L("Run this once (the key is shown only now):", "Spusť tohle jednou (klíč se ukáže jen teď):")),
          h("div", { class: "copyrow" }, h("code", {}, cmd), h("button", { class: "small", onclick: () => { navigator.clipboard?.writeText(cmd); toast(L("Copied", "Zkopírováno")); } }, L("Copy", "Kopírovat"))));
      }) }, L("Create a key", "Vytvořit klíč")), h("a", { href: "#docs/claude-code.md", class: "small" }, L("How it works", "Jak to funguje"))),
      mcpOut));
  return [pageHead(L("People and keys", "Lidé a klíče"), L("The people Ten druhý knows, and the keys services use to talk to it. People who sign in through the login page don't need keys.", "Lidé, které Ten druhý zná, a klíče, kterými s ním mluví služby. Lidé přihlášení přes přihlašovací stránku klíče nepotřebují.")),
    h("section", { class: "section" }, h("h2", {}, L("People", "Lidé")),
      h("p", { class: "sub" }, L("Knowing who asks lets agents use their name, calendar and language. A WhatsApp number or a key can be linked to a person.", "Když agent ví, kdo se ptá, může použít jeho jméno, kalendář a jazyk. K člověku jde přiřadit WhatsApp číslo nebo klíč.")),
      h("div", { class: "modlist" }, users.map((u) => personRow(u, mods, devices))),
      h("form", { class: "panel form", onsubmit: (e) => { e.preventDefault(); guard(async () => { await api("PUT", `/v1/users/${encodeURIComponent(uId.value.trim())}`, { name: uName.value.trim(), lang: uLang.value }); render(); }, L("Saved", "Uloženo")); } },
        h("div", { class: "grid3" }, field("Id", uId), field(L("Name", "Jméno"), uName), field(L("Language", "Jazyk"), uLang)), h("div", { class: "row" }, h("button", { class: "primary" }, L("Add or update", "Přidat nebo upravit"))))),
    h("section", { class: "section" }, h("h2", {}, L("API keys", "API klíče")),
      h("p", { class: "sub" }, L("For services like Home Assistant. A channel key can only send requests as its channel; an admin key can do everything. A new key is shown once.", "Pro služby jako Home Assistant. Klíč kanálu umí jen posílat dotazy za svůj kanál; admin klíč umí všechno. Nový klíč se zobrazí jen jednou.")),
      h("div", { class: "modlist" }, keys.map((k) => h("div", { class: "remrow" }, h("div", { class: "remwhat" }, h("b", {}, k.name), h("span", { class: "hint" }, [k.role === "admin" ? L("everything", "vše") : `${L("channel", "kanál")} ${chName(k.channel ?? "")}`, k.user_id, k.last_used ? `${L("used", "použit")} ${ago(k.last_used)}` : L("never used", "nepoužit")].filter(Boolean).join(" · "))),
        h("button", { class: "ghost small danger", onclick: () => { if (confirm(L(`Revoke ${k.name}?`, `Zrušit ${k.name}?`))) guard(async () => { await api("DELETE", `/v1/keys/${k.id}`); render(); }, L("Key revoked", "Klíč zrušen")); } }, L("Revoke", "Zrušit"))))),
      h("form", { class: "panel form", onsubmit: (e) => { e.preventDefault(); guard(async () => {
        const r = await api("POST", "/v1/keys", { name: kName.value.trim() || "key", role: kRole._value(), channel: kChan.value.trim() || undefined, user: kUser.value || undefined });
        shown.replaceChildren(h("div", { class: "notice info" }, L("New key, copy it now: ", "Nový klíč, zkopíruj si ho teď: "), h("code", {}, r.key)));
      }); } }, h("div", { class: "grid2" }, field(L("What it's for", "Na co je"), kName), field(L("Can do", "Smí"), kRole)), h("div", { class: "grid2" }, field(L("Channel", "Kanál"), kChan), field(L("On behalf of", "Za koho"), kUser)), h("div", { class: "row" }, h("button", { class: "primary" }, L("Create key", "Vytvořit klíč"))), shown)),
    mcpBox];
}

// ---------- Interface ----------
async function pageInterface() {
  const savePref = (p, msg) => guard(async () => { S.prefs = await api("PUT", "/v1/prefs", p); try { if (p.theme) localStorage.setItem("td-theme", p.theme); } catch {} applyTheme(); render(); }, msg);
  return [pageHead(L("Interface", "Rozhraní"), L("How this app looks for you. Saved to your account, so it's the same on every device.", "Jak tahle aplikace vypadá pro tebe. Uloží se k tvému účtu, takže je stejná na všech zařízeních.")),
    h("div", { class: "panel form" },
      field(L("Language", "Jazyk"), seg([["cs", "Čeština"], ["en", "English"]], S.LANG, (v) => guard(async () => { await api("PUT", "/v1/prefs", { lang: v }); location.reload(); }))),
      field(L("Theme", "Vzhled"), seg([["auto", L("Like the system", "Podle systému")], ["light", L("Light", "Světlý")], ["dark", L("Dark", "Tmavý")]], S.prefs.theme ?? "auto", (v) => savePref({ theme: v })), L("The map follows it too.", "Řídí se jím i mapa.")),
      field(L("Chat with Ten druhý", "Chat s Tím druhým"), sw(S.prefs.chat !== false, (v) => savePref({ chat: v }), L("Show the chat bubble on every page", "Ukazovat bublinu s chatem na každé stránce")))),
    h("p", { class: "hint" }, L("The look of the map for the family (hand-drawn or plain) is set in Modules → House map.", "Vzhled mapy pro rodinu (ručně kreslená nebo čistá) se nastavuje v Moduly → Mapa domu."))];
}

// ---------- Backup ----------
async function pageBackup() {
  const file = h("input", { type: "file", accept: "application/json" });
  const download = (obj) => { const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" })), download: `ten-druhy-${new Date().toISOString().slice(0, 10)}.json` }); document.body.append(a); a.click(); a.remove(); };
  return [pageHead(L("Backup", "Záloha"), L("Your whole setup (agents, rules, personality, modules, people, notifications) as one file: back it up or move it to another server. Secrets are left out unless you ask for them.", "Celé nastavení (agenti, pravidla, osobnost, moduly, lidé, upozornění) v jednom souboru: na zálohu nebo přesun na jiný server. Tajné hodnoty v něm nejsou, pokud o ně nepožádáš.")),
    h("section", { class: "section" }, h("h2", {}, L("Download", "Stáhnout")), h("div", { class: "row" },
      h("button", { class: "primary", onclick: () => guard(async () => download(await api("GET", "/v1/profile"))) }, L("Download (without secrets)", "Stáhnout (bez tajných hodnot)")),
      h("button", { onclick: () => guard(async () => download(await api("GET", "/v1/profile?secrets=1"))) }, L("Download with secrets", "Stáhnout i s tajnými hodnotami")))),
    h("section", { class: "section" }, h("h2", {}, L("Restore", "Obnovit")),
      h("p", { class: "sub" }, L("Replaces the settings the file contains. Secrets left out of the file keep their current value.", "Nahradí nastavení, která soubor obsahuje. Tajné hodnoty, které v souboru nejsou, zůstanou.")),
      h("div", { class: "row" }, file, h("button", { onclick: () => guard(async () => { const f = file.files[0]; if (!f) throw new Error(L("Pick a file first.", "Nejdřív vyber soubor.")); await api("POST", "/v1/profile", JSON.parse(await f.text())); }, L("Restored", "Obnoveno")) }, L("Restore", "Obnovit"))))];
}

// ---------- Docs ----------
async function pageDocs(_render, name) {
  const lang = S.LANG === "cs" ? "?lang=cs" : "";
  const docs = await api("GET", `/v1/docs${lang}`);
  const file = name || "getting-started.md";
  const text = await fetch(`/admin/api/docs/${file}${lang}`, { headers: S.KEY ? { authorization: `Bearer ${S.KEY}` } : {} }).then((r) => r.ok ? r.text() : "# Not found");
  const me = docs.find((d) => d.name === file);
  return [h("div", { class: "docs" },
    h("nav", { class: "docnav", "aria-label": L("Docs", "Dokumentace") }, h("h2", {}, L("Docs", "Dokumentace")), docs.map((d) => h("a", { href: `#docs/${d.name}`, class: d.name === file ? "on" : null }, d.title, S.LANG === "cs" && !d.translated ? h("span", { class: "hint" }, " (EN)") : null))),
    h("article", { class: "doc" }, S.LANG === "cs" && me && !me.translated ? h("p", { class: "notice info" }, "Tahle stránka je zatím jen anglicky.") : null, markdown(text)))];
}

// ---------- router ----------
const ROUTES = { map: pageMap, school: pageSchool, home: pageHome, traces: traceDetail, agents: pageAgents, rules: pageRules, personas: pagePersonas, tools: pageTools, reminders: pageReminders,
  channels: pageChannels, whatsapp: pageWhatsapp, hooks: pageHooks, notifications: pageNotifications, packages: pagePackages, house: pageHouse, users: pageUsers, modules: pageModules, interface: pageInterface, backup: pageBackup, docs: pageDocs };
let proxyChecked = false, prefsLoaded = false;
async function render() {
  if (!proxyChecked) {
    proxyChecked = true;
    try { const r = await fetch("/admin/api/whoami"); S.proxyOk = r.ok && (await r.json()).role === "admin"; } catch {}
    if (S.proxyOk) { S.KEY = ""; try { localStorage.removeItem("td-admin-key"); } catch {} }
  }
  if (!S.KEY && !S.proxyOk) { $app.replaceChildren(login()); return; }
  if (!prefsLoaded) { prefsLoaded = true; try { S.prefs = await api("GET", "/v1/prefs"); if (S.prefs.lang) S.LANG = S.prefs.lang; } catch {} document.documentElement.lang = S.LANG; applyTheme(); }
  const mods = await api("GET", "/v1/modules").catch(() => []);
  const on = new Set(mods.filter((m) => m.enabled).map((m) => m.id));
  mapOn = mods.length ? on.has("house-map") : true;
  schoolOn = on.has("school-online");
  attention = mods.filter((m) => on.has(m.id) && m.missing?.length).length;
  let [page, ...rest] = (location.hash.slice(1) || (mapOn ? "map" : "home")).split("/");
  if (ALIAS[page] && !(page === "traces" && rest[0])) { const [p2, ...r2] = ALIAS[page].split("/"); page = p2; rest = r2.length ? r2 : rest; }
  const arg = rest.join("/");
  const fn = ROUTES[page] ?? pageHome;
  const navPage = page === "traces" ? "home" : page === "tools" ? "tools" : page in ROUTES ? page : "home";
  if (page === "map" && $app.querySelector("iframe.housemap")) {
    $app.querySelector(".layout")?.classList.remove("menu-open");
    $app.querySelectorAll(".side a").forEach((a) => { const on = a.getAttribute("href") === "#map"; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    setAdminOpen($app.querySelector(".side"), adminOpenFor("map"));
    return;
  }
  if (page !== "map") $app.replaceChildren(shell(navPage, h("p", { class: "muted" }, L("Loading…", "Načítám…"))));
  try {
    const content = await fn(render, arg || undefined);
    $app.replaceChildren(shell(navPage, content));
    document.title = `${document.querySelector("main h1")?.textContent ?? "Ten druhý"} · Ten druhý`;
  } catch (e) { $app.replaceChildren(shell(navPage, [h("h1", {}, L("Something went wrong", "Něco se pokazilo")), h("p", {}, e.message)])); }
}
addEventListener("hashchange", render);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!document.documentElement.dataset.theme) render(); });
render();
void tr; void inlineMd;
