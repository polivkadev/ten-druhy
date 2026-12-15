// Abilities: tools (built-in, your own, MCP servers) and reminders
import { L, h, api, guard, field, pageHead, seg, empty, tagEditor, kvEditor, codeEditor, KIND, chName, time, modName } from "/admin/ui.js";

// ---------- Tools ----------
let toolTab = "all", toolQuery = "";
export async function pageTools(render, sub) {
  if (sub === "custom" || sub === "mcp") toolTab = sub;
  const [tools, mods, s] = await Promise.all([api("GET", "/v1/tools"), api("GET", "/v1/modules"), api("GET", "/v1/settings")]);
  const customOn = mods.find((m) => m.id === "custom-tools")?.enabled;
  const tabs = seg([["all", L("Everything agents can use", "Vše, co agenti umí")], ["custom", L("Your tools", "Tvoje nástroje")], ["mcp", L("MCP servers", "MCP servery")]], toolTab, (v) => { toolTab = v; location.hash = v === "all" ? "tools" : `tools/${v}`; });
  let body;
  if (toolTab === "all") body = toolsOverview(tools, mods);
  else if (!customOn) body = empty(L("Your own tools and MCP servers come from the Custom tools module, which is off.", "Vlastní nástroje a MCP servery přidává modul Vlastní nástroje, který je vypnutý."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")));
  else if (toolTab === "custom") body = await customTools(s, render);
  else body = await mcpServers(s, tools, render);
  return [pageHead(L("Tools", "Nástroje"), L("What agents can do besides talking: read a sensor, switch a light, search mail. Each tool says whether it only reads, changes something, or asks you first.", "Co agenti umí kromě mluvení: přečíst senzor, přepnout světlo, hledat v poště. U každého nástroje je vidět, jestli jen čte, něco mění, nebo se nejdřív zeptá."), { docs: "modules.md" }),
    tabs, body];
}

function toolsOverview(tools, mods) {
  const kinds = KIND();
  const box = h("div", {});
  const draw = () => {
    const q = toolQuery.toLowerCase();
    const shown = tools.filter((t) => !q || t.name.toLowerCase().includes(q) || (t.description ?? "").toLowerCase().includes(q));
    const byMod = {};
    for (const t of shown) (byMod[t.module] ??= []).push(t);
    box.replaceChildren(...Object.entries(byMod).map(([mod, ts]) => h("section", { class: "modgroup" },
      h("div", { class: "modgroup-head" }, h("h2", {}, mods.find((m) => m.id === mod) ? modName(mods.find((m) => m.id === mod)) : mod), h("p", {}, `${ts.length}`)),
      h("div", { class: "modlist" }, ts.map((t) => h("div", { class: "toolrow" },
        h("code", {}, t.name), h("span", { class: `kind ${t.kind}`, title: kinds[t.kind]?.[1] }, kinds[t.kind]?.[0] ?? t.kind),
        h("span", { class: "tooldesc2" }, t.description)))))),
      !shown.length ? empty(L("No tool matches.", "Žádný nástroj neodpovídá.")) : null);
  };
  draw();
  return [h("div", { class: "toolbar" },
      h("input", { type: "search", placeholder: L("Search tools", "Hledat nástroj"), value: toolQuery, oninput: (e) => { toolQuery = e.target.value; draw(); } }),
      h("div", { class: "legend-kinds" }, Object.entries(kinds).map(([k, [name, what]]) => h("span", { title: what }, h("span", { class: `kind ${k}` }, name), " ", h("span", { class: "hint" }, what))))),
    box];
}

const TOOL_TYPES = () => [["http", L("Web API", "Webové API")], ["ha", "Home Assistant"], ["command", L("Program on the server", "Program na serveru")]];
const NEW_TOOL = {
  http: () => ({ name: "", description: "", kind: "read", type: "http", parameters: { type: "object", properties: {} }, http: { url: "", method: "GET" } }),
  ha: () => ({ name: "", description: "", kind: "confirm", type: "ha", ha: { service: "", data: {} } }),
  command: () => ({ name: "", description: "", kind: "confirm", type: "command", parameters: { type: "object", properties: {} }, command: { argv: [], timeoutMs: 30000 } }),
};
async function customTools(s, render) {
  const cfg = s["modules.custom-tools"] ?? {};
  const tools = structuredClone(cfg.tools ?? []);
  const box = h("div", { class: "cards" });
  const openSet = new Set();
  const draw = () => box.replaceChildren(...tools.map((t, i) => customToolCard(t, i, { tools, draw, openSet })),
    !tools.length ? empty(L("No tools of your own yet.", "Zatím žádné vlastní nástroje.")) : null);
  draw();
  const save = () => guard(async () => {
    for (const t of tools) {
      if (!t.name || !/^[a-zA-Z][\w-]*$/.test(t.name)) throw new Error(L("Each tool needs a name: letters, digits, _ or -, starting with a letter.", "Každý nástroj potřebuje název: písmena, číslice, _ nebo -, na začátku písmeno."));
      if (t._paramsErr) throw new Error(`${t.name}: ${t._paramsErr}`);
    }
    await api("PUT", "/v1/settings/modules.custom-tools", { value: { ...cfg, tools: tools.map(({ _paramsErr, ...t }) => t), secrets: "<secret>" } });
    await api("POST", "/v1/m/custom-tools/mcp/refresh", {}).catch(() => {});
    render();
  }, L("Tools saved", "Nástroje uloženy"));
  const secrets = kvEditor("ct-secrets", {}, { keyPh: "API_TOKEN", valPh: L("value (hidden after saving)", "hodnota (po uložení skrytá)") });
  return [h("div", { class: "row end" },
      h("select", { id: "nt-type" }, TOOL_TYPES().map(([v, l]) => h("option", { value: v }, l))),
      h("button", { onclick: () => { const t = NEW_TOOL[document.getElementById("nt-type").value](); tools.unshift(t); openSet.add(t); draw(); } }, L("New tool", "Nový nástroj")),
      h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))),
    box,
    h("section", { class: "section" }, h("h2", {}, L("Secret values", "Tajné hodnoty")),
      h("p", { class: "sub" }, L("Tokens and passwords used in tools as {{secret.NAME}}. They're stored on the server and never shown again. Saving replaces all of them.", "Tokeny a hesla, které nástroje používají jako {{secret.NÁZEV}}. Uloží se na serveru a už se nezobrazí. Uložení nahradí všechny.")),
      h("div", { class: "panel" }, secrets, h("div", { class: "row" }, h("button", { onclick: () => guard(async () => {
        await api("PUT", "/v1/settings/modules.custom-tools", { value: { ...cfg, tools, secrets: secrets._value() } }); render();
      }, L("Secret values saved", "Tajné hodnoty uloženy")) }, L("Save secret values", "Uložit tajné hodnoty")))))];
}

function customToolCard(t, i, ctx) {
  const open = ctx.openSet.has(t) || !t.name;
  const kinds = KIND();
  const head = h("button", { type: "button", class: "card-head", "aria-expanded": String(open), onclick: () => { open ? ctx.openSet.delete(t) : ctx.openSet.add(t); ctx.draw(); } },
    h("span", { class: "card-title" }, h("code", {}, t.name || L("new tool", "nový nástroj"))),
    h("span", { class: "card-sub" }, t.description || ""),
    h("span", { class: "pills" }, h("span", { class: "pill" }, TOOL_TYPES().find(([v]) => v === t.type)?.[1]), h("span", { class: `kind ${t.kind}` }, kinds[t.kind]?.[0])),
    h("span", { class: "chev", "aria-hidden": "true" }, "›"));
  if (!open) return h("div", { class: "card" }, head);
  const set = (obj, k) => (e) => { obj[k] = e.target.value; };
  let typeFields;
  if (t.type === "http") {
    t.http ??= { url: "" };
    typeFields = [h("div", { class: "grid3", style: "grid-template-columns: 120px minmax(0,1fr)" },
        field(L("Method", "Metoda"), h("select", { onchange: set(t.http, "method") }, ["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => h("option", { selected: (t.http.method ?? "GET") === m }, m)))),
        field("URL", h("input", { value: t.http.url ?? "", placeholder: "https://api.example.com/search?q={{args.q|url}}", oninput: set(t.http, "url") }))),
      field(L("Headers", "Hlavičky"), kvEditor(null, t.http.headers ?? {}, { keyPh: "authorization", valPh: "Bearer {{secret.API_TOKEN}}", onchange: (v) => { t.http.headers = v; } })),
      h("div", { class: "grid2" },
        field(L("Body (template)", "Tělo (šablona)"), h("textarea", { rows: 3, class: "mono", placeholder: '{"q": {{args.q|json}}}', oninput: set(t.http, "body") }, t.http.body ?? "")),
        field(L("Take from the result", "Z výsledku vzít"), h("input", { value: t.http.result ?? "", placeholder: "items", oninput: set(t.http, "result") }), L("A path in the JSON answer; empty = all of it.", "Cesta v JSON odpovědi; prázdné = celá odpověď.")))];
  } else if (t.type === "ha") {
    t.ha ??= { service: "" };
    const data = codeEditor(t.ha.data ?? {}, { rows: 5, onchange: (v) => { t.ha.data = v; } });
    typeFields = [field(L("Service", "Služba"), h("input", { value: t.ha.service ?? "", placeholder: "cover.toggle", oninput: set(t.ha, "service") })),
      field(L("Data", "Data"), data, L("Templates work inside: {{args.x}}.", "Uvnitř fungují šablony: {{args.x}}."))];
  } else {
    t.command ??= { argv: [] };
    typeFields = [field(L("Program and its arguments, one per item", "Program a jeho argumenty, každý zvlášť"), tagEditor(null, t.command.argv, (v) => { t.command.argv = v; }), L("Runs without a shell, so arguments can't inject commands. Example: lp, -d, EPSON, {{args.file}}", "Běží bez shellu, argumenty tedy nemůžou podstrčit příkazy. Příklad: lp, -d, EPSON, {{args.file}}")),
      h("div", { class: "grid2" },
        field(L("Working folder", "Pracovní složka"), h("input", { value: t.command.cwd ?? "", oninput: set(t.command, "cwd") })),
        field(L("Time limit (seconds)", "Časový limit (sekundy)"), h("input", { type: "number", value: (t.command.timeoutMs ?? 60000) / 1000, oninput: (e) => { t.command.timeoutMs = Number(e.target.value) * 1000; } })))];
  }
  const params = t.type === "ha" && !t.parameters ? null : codeEditor(t.parameters ?? { type: "object", properties: {} }, { rows: 6, onchange: (v) => { t.parameters = v; t._paramsErr = null; } });
  params?.querySelector("textarea").addEventListener("input", () => { try { params._value(); t._paramsErr = null; } catch (e) { t._paramsErr = e.message; } });
  const testArgs = h("input", { placeholder: '{"q": "test"}' }); const out = h("div", {});
  return h("div", { class: "card open" }, head, h("div", { class: "card-body" },
    h("div", { class: "grid3", style: "grid-template-columns: minmax(0,1fr) minmax(0,2fr)" },
      field(L("Name (what the model calls)", "Název (jak ho model volá)"), h("input", { value: t.name, placeholder: "garage_toggle", oninput: (e) => { t.name = e.target.value.trim(); } })),
      field(L("What it does (the model reads this)", "Co dělá (čte to model)"), h("input", { value: t.description ?? "", oninput: set(t, "description") }))),
    h("div", { class: "grid2" },
      field(L("Kind", "Druh"), seg(Object.entries(kinds).map(([k, [n, w]]) => [k, n, w]), t.kind, (v) => { t.kind = v; ctx.draw(); }), kinds[t.kind]?.[1]),
      t.kind === "confirm" ? field(L("The question before it runs", "Otázka před spuštěním"), h("input", { value: t.summary ?? "", placeholder: L("toggle the garage door", "přepnout garážová vrata"), oninput: set(t, "summary") })) : h("span")),
    field(L("Type", "Typ"), seg(TOOL_TYPES(), t.type, (v) => { const n = NEW_TOOL[v](); Object.assign(t, { type: v, http: n.http, ha: n.ha, command: n.command }); ctx.draw(); })),
    typeFields,
    params ? field(L("Arguments the model fills in (JSON Schema)", "Argumenty, které model vyplní (JSON Schema)"), params, L("e.g. {\"type\":\"object\",\"properties\":{\"q\":{\"type\":\"string\"}},\"required\":[\"q\"]}", "např. {\"type\":\"object\",\"properties\":{\"q\":{\"type\":\"string\"}},\"required\":[\"q\"]}")) : null,
    h("div", { class: "testbox" }, h("span", { class: "label" }, L("Try it", "Vyzkoušet")), testArgs,
      h("button", { onclick: () => guard(async () => { const { _paramsErr, ...tool } = t; const r = await api("POST", "/v1/m/custom-tools/test", { tool, args: testArgs.value ? JSON.parse(testArgs.value) : {} }); out.replaceChildren(h("pre", {}, typeof r.result === "string" ? r.result : JSON.stringify(r.result, null, 2))); }) }, L("Run", "Spustit")), out),
    h("div", { class: "row end" }, h("button", { class: "ghost danger", onclick: () => { ctx.tools.splice(i, 1); ctx.draw(); } }, L("Remove", "Odebrat")))));
}

async function mcpServers(s, tools, render) {
  const cfg = s["modules.custom-tools"] ?? {};
  const servers = structuredClone(cfg.mcpServers ?? []);
  const status = await api("GET", "/v1/m/custom-tools/mcp/status").catch(() => ({}));
  const kinds = KIND();
  const box = h("div", { class: "cards" });
  const draw = () => box.replaceChildren(...servers.map((sv, i) => {
    const mine = tools.filter((t) => t.module === "custom-tools" && t.name.startsWith(`${sv.id}_`));
    const kind = (name) => sv.kinds?.[name] ?? sv.defaultKind ?? "write";
    const viaUrl = sv.url !== undefined && !sv.command;
    return h("div", { class: "card open" }, h("div", { class: "card-body" },
      h("div", { class: "spread" }, h("div", { class: "row" }, h("h2", {}, sv.id || L("new server", "nový server")), h("span", { class: `chip ${/connected|ok|\d+ tools/i.test(status[sv.id] ?? "") ? "on" : "setup"}` }, (status[sv.id] ?? L("not connected", "nepřipojeno")).replace(/(\d+) tools?/, L("$1 tools", "$1 nástrojů")))),
        h("button", { class: "ghost danger small", onclick: () => { servers.splice(i, 1); draw(); } }, L("Remove", "Odebrat"))),
      h("div", { class: "grid2" },
        field("Id", h("input", { value: sv.id ?? "", placeholder: "mail", oninput: (e) => { sv.id = e.target.value.trim(); } }), L("Its tools are named id_tool.", "Jeho nástroje se jmenují id_nástroj.")),
        field(L("Connects through", "Připojení"), seg([["url", L("An address (HTTP)", "Adresa (HTTP)")], ["command", L("A program here", "Program tady")]], viaUrl ? "url" : "command", (v) => { if (v === "url") { sv.url ??= ""; delete sv.command; } else { sv.command ??= []; delete sv.url; } draw(); }))),
      viaUrl ? [field("URL", h("input", { value: sv.url ?? "", placeholder: "https://…/mcp", oninput: (e) => { sv.url = e.target.value.trim(); } })),
          field(L("Headers", "Hlavičky"), kvEditor(null, sv.headers ?? {}, { onchange: (v) => { sv.headers = v; } }))]
        : [field(L("Program and arguments", "Program a argumenty"), tagEditor(null, sv.command ?? [], (v) => { sv.command = v; })),
          field(L("File with environment variables", "Soubor s proměnnými prostředí"), h("input", { value: sv.envFile ?? "", placeholder: "~/.config/…/env", oninput: (e) => { sv.envFile = e.target.value.trim() || undefined; } }))],
      field(L("Tools not listed below", "Nástroje, které tu nejsou"), seg(Object.entries(kinds).map(([k, [n]]) => [k, n]), sv.defaultKind ?? "write", (v) => { sv.defaultKind = v; })),
      mine.length ? h("div", { class: "modlist" }, mine.map((t) => {
        const short = t.name.slice(sv.id.length + 1);
        return h("div", { class: "toolrow" }, h("code", {}, short), seg(Object.entries(kinds).map(([k, [n]]) => [k, n]), kind(short), (v) => { sv.kinds = { ...(sv.kinds ?? {}), [short]: v }; }), h("span", { class: "tooldesc2" }, t.description));
      })) : h("p", { class: "hint" }, L("Its tools appear here after it connects.", "Jeho nástroje se tu objeví po připojení."))));
  }), !servers.length ? empty(L("No MCP servers.", "Žádné MCP servery.")) : null);
  draw();
  const save = () => guard(async () => {
    for (const sv of servers) if (!sv.id || !/^[\w-]+$/.test(sv.id)) throw new Error(L("Each server needs an id.", "Každý server potřebuje id."));
    await api("PUT", "/v1/settings/modules.custom-tools", { value: { ...cfg, mcpServers: servers, secrets: "<secret>" } });
    await api("POST", "/v1/m/custom-tools/mcp/refresh", {}).catch(() => {});
    render();
  }, L("Saved and reconnected", "Uloženo a znovu připojeno"));
  return [h("p", { class: "sub" }, L("An MCP server brings a whole set of tools (mail, calendar, files…). Set for each tool whether it only reads, changes things, or must ask first. Anything that sends or deletes should ask first.", "MCP server přinese celou sadu nástrojů (pošta, kalendář, soubory…). U každého nastav, jestli jen čte, mění věci, nebo se musí nejdřív zeptat. Co něco posílá nebo maže, by se mělo ptát.")),
    h("div", { class: "row end" }, h("button", { onclick: () => { servers.push({ id: "", url: "" }); draw(); } }, L("Add a server", "Přidat server")), h("button", { class: "primary", onclick: save }, L("Save and reconnect", "Uložit a připojit"))),
    box];
}

// ---------- Reminders ----------
const REPEAT = () => ({ none: L("once", "jednou"), daily: L("every day", "každý den"), weekdays: L("on weekdays", "ve všední dny"), weekly: L("every week", "každý týden") });
export async function pageReminders(render) {
  const [items, channels] = await Promise.all([api("GET", "/v1/m/reminders/list").catch(() => null), api("GET", "/v1/channels").catch(() => [])]);
  const head = pageHead(L("Reminders", "Připomínky"), L("Things Ten druhý says or does at a set time. Anyone can set one by asking (“remind me at 7 to…”, “every Monday summarise my week”); it comes back where it was asked: the speaker, the WhatsApp chat.", "Věci, které Ten druhý v daný čas řekne nebo udělá. Nastaví je kdokoli, když o to požádá („připomeň mi v 7…“, „každé pondělí mi shrň týden“); ozve se tam, kde se ptal: na reproduktoru, ve WhatsApp chatu."));
  if (!items) return [head, empty(L("The Reminders module is off.", "Modul Připomínky je vypnutý."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))];
  const rep = REPEAT();
  const day = (iso) => { const d = new Date(iso), t = new Date(); t.setHours(0, 0, 0, 0); const diff = Math.floor((d - t) / 864e5); return diff <= 0 ? L("Today", "Dnes") : diff === 1 ? L("Tomorrow", "Zítra") : d.toLocaleDateString(L("en-GB", "cs-CZ"), { weekday: "long", day: "numeric", month: "long" }); };
  const groups = {};
  for (const r of [...items].sort((a, b) => a.at.localeCompare(b.at))) (groups[day(r.at)] ??= []).push(r);
  const cancel = (r) => guard(async () => { await api("DELETE", `/v1/m/reminders/${r.id}`); render(); }, L("Cancelled", "Zrušeno"));
  // add
  const when = h("input", { type: "datetime-local", value: new Date(Date.now() + 3600e3 - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) });
  const text = h("input", { placeholder: L("What to say, or what to do", "Co říct, nebo co udělat") });
  const repeat = seg(Object.entries(rep), "none");
  const kind = seg([["message", L("Say it", "Říct")], ["task", L("Have an agent do it", "Udělá agent")]], "message");
  const ch = h("select", {}, channels.filter((c) => c.name !== "chat").map((c) => h("option", { value: c.name, selected: c.name === "whatsapp" }, chName(c.name))));
  const add = (e) => { e.preventDefault(); guard(async () => {
    if (!text.value.trim()) throw new Error(L("Write what it should say.", "Napiš, co má říct."));
    await api("POST", "/v1/m/reminders/add", { text: text.value, at: new Date(when.value).toISOString(), repeat: repeat._value(), kind: kind._value(), channel: ch.value });
    render();
  }, L("Reminder set", "Připomínka nastavena")); };
  return [head,
    Object.keys(groups).length ? Object.entries(groups).map(([d, rs]) => h("section", { class: "modgroup" }, h("div", { class: "modgroup-head" }, h("h2", {}, d)),
      h("div", { class: "modlist" }, rs.map((r) => h("div", { class: "remrow" },
        h("span", { class: "remtime" }, time(r.at)),
        h("div", { class: "remwhat" }, h("span", {}, r.text), h("span", { class: "hint" }, [r.kind === "task" ? L("an agent does it", "udělá agent") : L("said", "řekne"), `${L("to", "do")} ${chName(r.channel)}`, r.repeat !== "none" ? rep[r.repeat] : null].filter(Boolean).join(" · "))),
        h("button", { class: "ghost small danger", onclick: () => cancel(r) }, L("Cancel", "Zrušit"))))))) : empty(L("Nothing is planned.", "Nic naplánovaného.")),
    h("section", { class: "section" }, h("h2", {}, L("Add a reminder", "Přidat připomínku")),
      h("form", { class: "panel form", onsubmit: add },
        h("div", { class: "grid3", style: "grid-template-columns: minmax(0,2fr) minmax(0,1fr) minmax(0,1fr)" }, field(L("What", "Co"), text), field(L("When", "Kdy"), when), field(L("Where", "Kam"), ch)),
        h("div", { class: "grid2" }, field(L("Repeat", "Opakovat"), repeat), field(L("Kind", "Druh"), kind, L("“Have an agent do it” runs it as a request, e.g. “summarise my day”, and sends the answer.", "„Udělá agent“ to spustí jako dotaz, např. „shrň mi den“, a pošle odpověď."))),
        h("div", { class: "row" }, h("button", { class: "primary" }, L("Add", "Přidat")))))];
}
