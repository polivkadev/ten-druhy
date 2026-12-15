// Brain: agents, who answers what, the personality
import { S, L, h, api, guard, toast, field, pageHead, seg, chipPicker, tagEditor, chName, STYLES, KIND, modName } from "/admin/ui.js";

// ---------- Agents ----------
const openAgents = new Set();
export async function pageAgents(render) {
  const [s, mods, tools] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/modules"), api("GET", "/v1/tools")]);
  const agents = structuredClone(s.agents ?? []), personas = s.personas ?? [];
  const providers = mods.filter((m) => m.enabled).flatMap((m) => m.providers.map((p) => ({ id: p.id, module: modName(m) })));
  const modNames = Object.fromEntries(mods.map((m) => [m.id, modName(m)]));
  if (!openAgents.size && agents[0]) openAgents.add(agents[0].id);
  const list = h("div", { class: "cards" });
  const draw = () => list.replaceChildren(...agents.map((a, i) => agentCard(a, i, { agents, providers, personas, tools, modNames, draw })));
  draw();
  const save = () => guard(async () => {
    for (const a of agents) if (!a.id || !/^[\w-]+$/.test(a.id)) throw new Error(L("Each agent needs an id (letters, digits, - or _).", "Každý agent potřebuje id (písmena, číslice, - nebo _)."));
    await api("PUT", "/v1/settings/agents", { value: agents });
    render();
  }, L("Agents saved", "Agenti uloženi"));
  const add = () => { const id = `agent${agents.length + 1}`; agents.push({ id, name: L("New agent", "Nový agent"), provider: providers[0]?.id ?? "demo", model: "", tools: ["*"], mode: "sync", memory: "session", maxSteps: 4, timeoutMs: 20000 }); openAgents.add(id); draw(); };
  return [pageHead(L("Agents", "Agenti"), L("An agent is a model with its own instructions, tools and time limit. A fast one answers right away; a thorough one can take its time and answer later. Who answers what is decided on the Who answers page.", "Agent je model s vlastními instrukcemi, nástroji a časovým limitem. Rychlý odpoví hned, důkladný si dá na čas a odpoví později. Kdo na co odpovídá, se nastavuje na stránce Kdo odpovídá."),
    { actions: [h("button", { onclick: add }, L("Add an agent", "Přidat agenta")), h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))] }),
    list];
}

function agentCard(a, i, ctx) {
  const open = openAgents.has(a.id);
  const toggle = () => { open ? openAgents.delete(a.id) : openAgents.add(a.id); ctx.draw(); };
  const handoff = ctx.agents.find((x) => x.id === a.handoffTo);
  const summary = h("button", { type: "button", class: "card-head", "aria-expanded": String(open), onclick: toggle },
    h("span", { class: "card-title" }, a.name || a.id),
    h("span", { class: "card-sub" }, [a.provider, a.model].filter(Boolean).join(" · ") || L("no model yet", "zatím bez modelu")),
    h("span", { class: "pills" },
      h("span", { class: "pill" }, a.mode === "async" ? L("answers later", "odpoví později") : L("answers right away", "odpoví hned")),
      handoff ? h("span", { class: "pill" }, `${L("hands over to", "předává")} ${handoff.name || handoff.id}`) : null,
      h("span", { class: "pill" }, a.tools?.includes("*") ? L("all tools", "všechny nástroje") : `${a.tools?.length ?? 0} ${L("tools", "nástrojů")}`)),
    h("span", { class: "chev", "aria-hidden": "true" }, "›"));
  if (!open) return h("div", { class: "card" }, summary);
  const set = (k) => (e) => { a[k] = e.target.value; };
  const num = (k, scale = 1) => (e) => { a[k] = e.target.value === "" ? undefined : Number(e.target.value) * scale; };
  const provSel = h("select", { onchange: (e) => { a.provider = e.target.value; } },
    [...new Map([...ctx.providers.map((p) => [p.id, `${p.id} (${p.module})`]), ...(a.provider ? [[a.provider, a.provider]] : [])])].map(([id, label]) => h("option", { value: id, selected: id === a.provider }, label)));
  const usedModels = [...new Set(ctx.agents.map((x) => x.model).filter(Boolean))];
  const dl = h("datalist", { id: `models-${i}` }, usedModels.map((m) => h("option", { value: m })));
  return h("div", { class: "card open" }, summary,
    h("div", { class: "card-body" },
      h("div", { class: "grid3" },
        field(L("Name", "Název"), h("input", { value: a.name ?? "", oninput: set("name") })),
        field(L("Model provider", "Poskytovatel modelu"), provSel, L("From the model modules you turned on.", "Z modulů s modely, které máš zapnuté.")),
        field(L("Model", "Model"), h("input", { value: a.model ?? "", list: `models-${i}`, oninput: set("model"), placeholder: "gemini-3-flash" }), dl)),
      h("div", { class: "grid3" },
        field(L("Answers", "Odpovídá"), seg([["sync", L("Right away", "Hned")], ["async", L("Later, by itself", "Později, sám")]], a.mode ?? "sync", (v) => { a.mode = v; }),
          L("“Later” suits slow, thorough work: the person gets a short reply now and the result as a new message.", "„Později“ se hodí na pomalou, důkladnou práci: člověk dostane hned krátkou odpověď a výsledek přijde jako nová zpráva.")),
        field(L("Memory", "Paměť"), seg([["session", L("Remembers the conversation", "Pamatuje si konverzaci")], ["none", L("Each request alone", "Každý dotaz zvlášť")]], a.memory ?? "session", (v) => { a.memory = v; })),
        field(L("Hands over to", "Předává"), h("select", { onchange: (e) => { a.handoffTo = e.target.value || undefined; } }, h("option", { value: "" }, L("nobody", "nikomu")),
          ctx.agents.filter((x) => x.id !== a.id).map((x) => h("option", { value: x.id, selected: x.id === a.handoffTo }, x.name || x.id))),
          L("It can pass a request it can't handle well to this agent.", "Dotaz, se kterým si neporadí, může předat tomuto agentovi."))),
      field(L("Instructions", "Instrukce"), h("textarea", { rows: 4, oninput: set("instructions") }, a.instructions ?? ""),
        L("Added after the personality. What this agent is for and how it should work.", "Přidají se za osobnost. K čemu agent je a jak má pracovat.")),
      toolPicker(a, ctx.tools, ctx.modNames),
      h("details", { class: "advanced" }, h("summary", {}, L("Limits and details", "Limity a podrobnosti")),
        h("div", { class: "grid3" },
          field("Id", h("input", { value: a.id, oninput: (e) => { openAgents.delete(a.id); a.id = e.target.value.trim(); openAgents.add(a.id); } }), L("Used by rules; letters and digits.", "Používají ho pravidla; písmena a číslice.")),
          field(L("Personality", "Osobnost"), h("select", { onchange: (e) => { a.persona = e.target.value || undefined; } }, h("option", { value: "" }, L("default", "výchozí")), ctx.personas.map((p) => h("option", { value: p.id, selected: p.id === a.persona }, p.name)))),
          field(L("Creativity (temperature)", "Kreativita (teplota)"), h("input", { type: "number", step: "0.1", min: 0, max: 2, value: a.temperature ?? "", placeholder: L("model default", "výchozí"), oninput: num("temperature") })),
          field(L("Tool steps at most", "Nejvýš kroků s nástroji"), h("input", { type: "number", min: 1, value: a.maxSteps ?? 4, oninput: num("maxSteps") })),
          field(L("Time limit (seconds)", "Časový limit (sekundy)"), h("input", { type: "number", min: 1, value: a.timeoutMs ? a.timeoutMs / 1000 : 20, oninput: num("timeoutMs", 1000) })),
          field(L("Longest answer (tokens)", "Nejdelší odpověď (tokeny)"), h("input", { type: "number", min: 1, value: a.maxTokens ?? "", placeholder: L("model default", "výchozí"), oninput: num("maxTokens") })))),
      h("div", { class: "row end" }, h("button", { class: "ghost danger", onclick: () => { if (confirm(L(`Remove ${a.name || a.id}?`, `Odebrat ${a.name || a.id}?`))) { ctx.agents.splice(i, 1); ctx.draw(); } } }, L("Remove this agent", "Odebrat agenta")))));
}

function toolPicker(a, tools, modNames = {}) {
  const sel = new Set((a.tools ?? []).filter((t) => t !== "*"));
  const box = h("div", { class: "toolpick" });
  let q = "";
  const byMod = {};
  for (const t of tools) (byMod[modNames[t.module] ?? t.module] ??= []).push(t);
  const kinds = KIND();
  const draw = () => {
    const mode = a.tools?.includes("*") ? "all" : "some";
    const groups = Object.entries(byMod).map(([mod, ts]) => {
      const shown = ts.filter((t) => !q || t.name.includes(q) || (t.description ?? "").toLowerCase().includes(q));
      if (!shown.length) return null;
      const allOn = ts.every((t) => sel.has(t.name));
      return h("div", { class: "toolgroup" },
        h("div", { class: "toolgroup-head" }, h("b", {}, mod), h("button", { type: "button", class: "ghost small", onclick: () => { ts.forEach((t) => allOn ? sel.delete(t.name) : sel.add(t.name)); a.tools = [...sel]; draw(); } }, allOn ? L("none", "nic") : L("all", "vše"))),
        shown.map((t) => h("label", { class: "toolopt", title: t.description },
          h("input", { type: "checkbox", checked: sel.has(t.name), onchange: (e) => { e.target.checked ? sel.add(t.name) : sel.delete(t.name); a.tools = [...sel]; } }),
          h("span", { class: "toolname" }, t.name), h("span", { class: `kind ${t.kind}` }, kinds[t.kind]?.[0] ?? t.kind),
          h("span", { class: "tooldesc" }, (t.description ?? "").split(/(?<=\.)\s/)[0]))));
    });
    box.replaceChildren(
      h("div", { class: "spread" }, h("span", { class: "label" }, L("Tools", "Nástroje")),
        seg([["all", L("All tools", "Všechny nástroje")], ["some", L("Only chosen", "Jen vybrané")]], mode, (v) => { a.tools = v === "all" ? ["*"] : [...sel]; draw(); })),
      mode === "all" ? h("p", { class: "hint" }, L("It can use every tool, including new ones from modules you turn on later.", "Může použít všechny nástroje, i nové z modulů, které zapneš později.")) :
        [h("input", { type: "search", class: "toolsearch", placeholder: L("Search tools", "Hledat nástroj"), value: q, oninput: (e) => { q = e.target.value.toLowerCase(); draw(); setTimeout(() => box.querySelector(".toolsearch")?.focus(), 0); } }),
          h("div", { class: "toolgroups" }, groups)]);
  };
  draw();
  return box;
}

// ---------- Who answers (routing rules) ----------
export async function pageRules(render) {
  const [s, channels, users] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/channels").catch(() => []), api("GET", "/v1/users").catch(() => [])]);
  const rules = structuredClone(s.rules ?? []), agents = s.agents ?? [];
  let def = s["router.defaultAgent"] ?? agents[0]?.id;
  const chOpts = channels.map((c) => [c.name, chName(c.name)]);
  const usOpts = users.map((u) => [u.id, u.name || u.id]);
  const box = h("div", { class: "rules" });
  const draw = () => box.replaceChildren(...rules.map((r, i) => ruleCard(r, i, { rules, agents, chOpts, usOpts, draw })),
    h("div", { class: "rule fallback" }, h("span", { class: "rule-n" }, "∗"), h("div", { class: "rule-body" },
      h("div", { class: "sentence" }, h("span", { class: "w" }, L("Otherwise", "Jinak")), h("span", { class: "w" }, L("answers", "odpoví")),
        h("select", { onchange: (e) => { def = e.target.value; } }, agents.map((a) => h("option", { value: a.id, selected: a.id === def }, a.name || a.id)))))));
  draw();
  const save = () => guard(async () => {
    await api("PUT", "/v1/settings/rules", { value: rules.map(({ _h, ...r }) => r) });
    await api("PUT", "/v1/settings/router.defaultAgent", { value: def });
    render();
  }, L("Saved", "Uloženo"));
  const add = () => { rules.push({ id: `rule${Date.now().toString(36)}`, name: "", enabled: true, agent: agents[0]?.id, match: {} }); draw(); };
  // tester
  const tText = h("input", { placeholder: L("Try a sentence, e.g. “zapiš si do poznámek…”", "Zkus větu, např. „zapiš si do poznámek…“") });
  const tChan = h("select", {}, chOpts.map(([v, l]) => h("option", { value: v, selected: v === "voice" }, l)));
  const tOut = h("div", { class: "test-out" });
  const test = (e) => { e.preventDefault(); guard(async () => {
    const r = await api("POST", "/v1/router/test", { text: tText.value, channel: tChan.value });
    const ag = agents.find((x) => x.id === r.agent);
    tOut.replaceChildren(h("p", {}, L("Answers ", "Odpoví "), h("b", {}, ag?.name ?? r.agent), r.rule ? L(`, because of “${r.rule.name || r.rule.id}”.`, `, protože platí „${r.rule.name || r.rule.id}“.`) : L(", because no rule matches.", ", protože nesedí žádné pravidlo.")),
      h("p", { class: "hint" }, L("Tests the saved rules.", "Zkouší uložená pravidla.")));
  }); };
  return [pageHead(L("Who answers", "Kdo odpovídá"), L("Every request comes from a channel (voice, WhatsApp, the map…). These rules decide which agent answers it. They're checked from the top and the first one that fits wins; if none fits, the last line decides.", "Každý dotaz přijde z nějakého kanálu (hlas, WhatsApp, mapa…). Tahle pravidla rozhodnou, který agent na něj odpoví. Prochází se shora a vyhrává první, které sedí; když nesedí žádné, rozhodne poslední řádek."),
    { docs: "channels.md", actions: [h("button", { onclick: add }, L("Add a rule", "Přidat pravidlo")), h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))] }),
    h("form", { class: "tester", onsubmit: test }, tText, tChan, h("button", {}, L("Who answers?", "Kdo odpoví?")), tOut),
    box,
    h("p", { class: "hint" }, L("What is a channel? ", "Co je kanál? "), h("a", { href: "#channels" }, L("See all channels", "Přehled kanálů")))];
}

function ruleCard(r, i, ctx) {
  r.match ??= {};
  const move = (d) => { const j = i + d; if (j < 0 || j >= ctx.rules.length) return; ctx.rules.splice(i, 1); ctx.rules.splice(j, 0, r); ctx.draw(); };
  const cond = (label, el, on) => h("div", { class: `cond${on ? " on" : ""}` }, h("span", { class: "cond-label" }, label), el);
  const hours = r.match.hours ?? [];
  return h("div", { class: `rule${r.enabled === false ? " off" : ""}` },
    h("span", { class: "rule-n" }, i + 1),
    h("div", { class: "rule-body" },
      h("div", { class: "spread" },
        h("input", { class: "rule-name", value: r.name ?? "", placeholder: L("What this rule is for", "K čemu pravidlo je"), oninput: (e) => { r.name = e.target.value; } }),
        h("div", { class: "row" },
          h("label", { class: "inline small" }, h("span", { class: "switch" }, h("input", { type: "checkbox", checked: r.enabled !== false, onchange: (e) => { r.enabled = e.target.checked; ctx.draw(); } }), h("span")), L("on", "zapnuto")),
          h("button", { type: "button", class: "ghost small", "aria-label": L("Move up", "Posunout nahoru"), onclick: () => move(-1) }, "↑"),
          h("button", { type: "button", class: "ghost small", "aria-label": L("Move down", "Posunout dolů"), onclick: () => move(1) }, "↓"),
          h("button", { type: "button", class: "ghost small danger", onclick: () => { ctx.rules.splice(i, 1); ctx.draw(); } }, L("Remove", "Odebrat")))),
      h("div", { class: "conds" },
        h("span", { class: "w" }, L("When", "Když")),
        cond(L("it comes from", "přijde z"), chipPicker(ctx.chOpts, r.match.channels, { free: true, onchange: (v) => { r.match.channels = v.length ? v : undefined; } }), r.match.channels?.length),
        cond(L("it contains", "obsahuje"), tagEditor(`kw-${i}`, r.match.keywords, (v) => { r.match.keywords = v.length ? v : undefined; }), r.match.keywords?.length),
        ctx.usOpts.length ? cond(L("asked by", "ptá se"), chipPicker(ctx.usOpts, r.match.users, { onchange: (v) => { r.match.users = v.length ? v : undefined; } }), r.match.users?.length) : null,
        cond(L("between", "mezi"), h("span", { class: "row" },
          h("input", { type: "number", min: 0, max: 23, value: hours[0] ?? "", placeholder: L("from", "od"), style: "width:76px", oninput: (e) => { setHours(r, 0, e.target.value); } }), "–",
          h("input", { type: "number", min: 0, max: 23, value: hours[1] ?? "", placeholder: L("to", "do"), style: "width:76px", oninput: (e) => { setHours(r, 1, e.target.value); } }), h("span", { class: "hint" }, L("o'clock", "hodin"))), hours.length === 2)),
      h("details", { class: "advanced" }, h("summary", {}, L("Pattern (regular expression)", "Vzor (regulární výraz)")),
        h("input", { value: r.match.regex ?? "", placeholder: "^(zapiš|poznamenej)", oninput: (e) => { r.match.regex = e.target.value.trim() || undefined; } })),
      h("p", { class: "hint" }, L("Empty conditions don't count; all filled ones must hold.", "Prázdné podmínky se nepočítají; všechny vyplněné musí platit.")),
      h("div", { class: "sentence" }, h("span", { class: "w" }, L("then answers", "pak odpoví")),
        h("select", { onchange: (e) => { r.agent = e.target.value; } }, ctx.agents.map((a) => h("option", { value: a.id, selected: a.id === r.agent }, a.name || a.id))))));
}
function setHours(r, idx, v) {
  r._h ??= [...(r.match.hours ?? ["", ""])];
  const hrs = r._h;
  hrs[idx] = v === "" ? "" : Number(v);
  r.match.hours = hrs[0] !== "" && hrs[1] !== "" && hrs.length === 2 ? hrs : undefined;
}

// ---------- Personality ----------
export async function pagePersonas(render) {
  const [s, channels] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/channels").catch(() => [])]);
  const personas = structuredClone(s.personas ?? []);
  let def = s["personas.default"] ?? personas[0]?.id;
  const box = h("div", { class: "cards" });
  const styles = STYLES();
  const draw = () => box.replaceChildren(...personas.map((p, i) => h("div", { class: "card open" }, h("div", { class: "card-body" },
    h("div", { class: "grid2" },
      field(L("Name", "Název"), h("input", { value: p.name ?? "", oninput: (e) => { p.name = e.target.value; } })),
      personas.length > 1 ? field(L("Used by default", "Výchozí"), h("label", { class: "inline" }, h("input", { type: "radio", name: "pdef", checked: def === p.id, onchange: () => { def = p.id; } }), L("agents without their own choice speak like this", "takhle mluví agenti bez vlastní volby"))) : h("span")),
    field(L("Character", "Povaha"), h("textarea", { rows: 10, class: "prose", oninput: (e) => { p.text = e.target.value; } }, p.text ?? ""),
      L("Who Ten druhý is and how it talks. This is the base of every answer, on every channel.", "Kdo Ten druhý je a jak mluví. Je to základ každé odpovědi, na všech kanálech.")),
    h("h3", { class: "sub-h" }, L("Style per kind of channel", "Styl podle druhu kanálu")),
    h("p", { class: "hint" }, L("Added to the character depending on where the answer goes. Which channel uses which style is set on the Channels page.", "Přidá se k povaze podle toho, kam odpověď jde. Který kanál má který styl, nastavíš na stránce Kanály.")),
    h("div", { class: "styles" }, styles.map(([id, name, what]) => {
      const users = channels.filter((c) => c.style === id).map((c) => chName(c.name));
      return h("div", { class: "style" },
        h("div", { class: "style-head" }, h("b", {}, name), h("span", { class: "hint" }, what)),
        h("textarea", { rows: 4, oninput: (e) => { p.styles = { ...(p.styles ?? {}), [id]: e.target.value }; } }, p.styles?.[id] ?? ""),
        h("p", { class: "hint" }, users.length ? `${L("Used by", "Používá")}: ${users.join(", ")}` : L("No channel uses it now.", "Teď ho nepoužívá žádný kanál.")));
    })),
    personas.length > 1 ? h("div", { class: "row end" }, h("button", { class: "ghost danger", onclick: () => { personas.splice(i, 1); draw(); } }, L("Remove", "Odebrat"))) : null))));
  draw();
  // announcement styles: named instructions for the announcer (e.g. the phone call when the garage opens)
  const ann = Object.entries(structuredClone(s["announce.styles"] ?? {})).map(([name, st]) => ({ name, ...st }));
  const annBox = h("div", { class: "cards" });
  const drawAnn = () => annBox.replaceChildren(...ann.map((a, i) => h("div", { class: "card open" }, h("div", { class: "card-body" },
    h("div", { class: "grid2" },
      field(L("Name (the request's mode)", "Název (mode v požadavku)"), h("input", { value: a.name, oninput: (e) => { a.name = e.target.value.trim(); } })),
      field(L("If the announcer is too slow", "Když hlasatel nestihne"), h("select", { onchange: (e) => { a.fallback = e.target.value; } },
        h("option", { value: "event", selected: a.fallback !== "none" }, L("say just the event", "říct jen událost")), h("option", { value: "none", selected: a.fallback === "none" }, L("say nothing", "neříct nic"))))),
    field(L("Instructions", "Instrukce"), h("textarea", { rows: 4, oninput: (e) => { a.text = e.target.value; } }, a.text ?? "")),
    h("div", { class: "row end" }, h("button", { class: "ghost danger small", onclick: () => { ann.splice(i, 1); drawAnn(); } }, L("Remove", "Odebrat")))))),
    !ann.length ? h("p", { class: "hint" }, L("No styles: announcements use one or two short sentences.", "Žádné styly: hlášení jsou jedna dvě krátké věty.")) : null);
  drawAnn();
  const save = () => guard(async () => {
    for (const p of personas) { p.id ||= (p.name || "persona").toLowerCase().replace(/[^\w]+/g, "-"); }
    await api("PUT", "/v1/settings/announce.styles", { value: Object.fromEntries(ann.filter((a) => a.name).map(({ name, ...st }) => [name, st])) });
    await api("PUT", "/v1/settings/personas", { value: personas });
    if (def) await api("PUT", "/v1/settings/personas.default", { value: def });
    render();
  }, L("Saved", "Uloženo"));
  return [pageHead(L("Personality", "Osobnost"), L("How Ten druhý speaks: its character, and how it adjusts for speaking out loud, chatting or writing.", "Jak Ten druhý mluví: jeho povaha a jak se přizpůsobí, když mluví nahlas, chatuje nebo píše."),
    { actions: [h("button", { onclick: () => { personas.push({ id: `persona${personas.length + 1}`, name: L("New personality", "Nová osobnost"), text: "", styles: {} }); draw(); } }, L("Add another", "Přidat další")), h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))] }),
    box,
    h("section", { class: "section" }, h("h2", {}, L("Announcement styles", "Styly hlášení")),
      h("p", { class: "sub" }, L("How the announcer speaks about an event (POST /v1/announce with a mode): e.g. the phone call when the garage opens. A channel can pick its default style, add audio and house facts (Channels).", "Jak hlasatel mluví o události (POST /v1/announce s mode): třeba telefonát, když se otvírá garáž. Kanál si může zvolit výchozí styl, přidat zvuk a fakta z domu (Kanály).")),
      annBox, h("div", {}, h("button", { class: "small", onclick: () => { ann.push({ name: "", text: "", fallback: "event" }); drawAnn(); } }, L("Add a style", "Přidat styl"))))];
}
void toast; void S;
