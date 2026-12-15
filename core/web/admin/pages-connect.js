// Connections: channels (every way in), WhatsApp, webhooks
import { L, h, api, guard, toast, field, pageHead, empty, kvEditor, codeEditor, chName, chDesc, STYLES, ago, fmt } from "/admin/ui.js";

// ---------- Channels ----------
const SETUP = { whatsapp: ["#whatsapp", () => L("Set up WhatsApp", "Nastavit WhatsApp")], phone: ["#hooks", () => L("Webhooks", "Webhooky")], sms: ["#hooks", () => L("Webhooks", "Webhooky")], api: ["#hooks", () => L("Webhooks", "Webhooky")], map: ["#house", () => L("House plan", "Plán domu")], voice: ["#docs/home-assistant.md", () => L("How to connect", "Jak připojit")] };
export async function pageChannels(render) {
  const [channels, s] = await Promise.all([api("GET", "/v1/channels"), api("GET", "/v1/settings")]);
  const agents = s.agents ?? [];
  const styles = STYLES();
  const setStyle = (c, v) => guard(async () => { await api("PUT", `/v1/settings/channels.${encodeURIComponent(c.name)}`, { value: { ...(s[`channels.${c.name}`] ?? {}), style: v } }); }, L("Saved", "Uloženo"));
  const rows = channels.sort((a, b) => b.requests - a.requests).map((c) => {
    const setup = c.keys?.length && !c.endpoints?.length && ["phone", "sms", "api"].includes(c.name) ? null : SETUP[c.name];
    return h("div", { class: "chanrow" },
      h("div", { class: "chan-what" },
        h("div", { class: "row" }, h("b", {}, chName(c.name)), h("code", { class: "small" }, c.name)),
        h("p", { class: "hint" }, chDesc(c.name)),
        c.rules.length ? h("p", { class: "small" }, `${L("Rules", "Pravidla")}: `, c.rules.map((r, i) => [i ? ", " : "", h("a", { href: "#rules" }, r.name || r.id), ` → ${agents.find((a) => a.id === r.agent)?.name ?? r.agent}`])) : null,
        c.endpoints.length ? h("p", { class: "small" }, `${L("Webhooks", "Webhooky")}: `, c.endpoints.map((e) => e.name).join(", ")) : null,
        c.keys?.length ? h("p", { class: "small" }, L("Calls in with its own key: ", "Volá přes vlastní klíč: "), h("a", { href: "#users" }, c.keys.map((k) => k.name).join(", "))) : null,
        c.announce ? h("p", { class: "small" }, `${L("Announcements", "Hlášení")}: `, [c.announce.style ? L(`style “${c.announce.style}”`, `styl „${c.announce.style}“`) : null, c.announce.audio ? L("with audio", "se zvukem") : null, c.announce.facts ? L("with house facts", "s fakty z domu") : null, c.announce.budgetMs ? L(`at most ${c.announce.budgetMs / 1000} s`, `nejvýš ${c.announce.budgetMs / 1000} s`) : null].filter(Boolean).join(", "), " · ", h("a", { href: "#personas" }, L("styles", "styly"))) : null),
      h("div", { class: "chan-use" }, h("b", {}, c.requests), h("span", { class: "hint" }, c.last ? ago(c.last) : L("not used yet", "zatím nepoužito"))),
      h("div", { class: "chan-style" }, h("span", { class: "hint" }, L("Answer style", "Styl odpovědí")),
        h("select", { onchange: (e) => setStyle(c, e.target.value) }, styles.map(([id, name]) => h("option", { value: id, selected: id === c.style }, name)))),
      h("div", { class: "chan-go" }, setup ? h("a", { href: setup[0], class: "small" }, setup[1]()) : null));
  });
  return [pageHead(L("Channels", "Kanály"), L("A channel is a way a request reaches Ten druhý: the voice assistant, WhatsApp, the map, a phone call. You don't create channels here: they appear when something uses them. For each you choose how answers sound, and rules on Who answers can send a channel to a particular agent.", "Kanál je cesta, kudy dotaz k Tomu druhému přijde: hlasový asistent, WhatsApp, mapa, telefonát. Kanály se tu nezakládají: objeví se, když je něco použije. U každého zvolíš, jak mají odpovědi znít, a pravidla v Kdo odpovídá můžou kanál poslat konkrétnímu agentovi."), { docs: "channels.md" }),
    h("div", { class: "modlist" }, h("div", { class: "chanrow chanhead" }, h("span", {}, L("Channel", "Kanál")), h("span", {}, L("Requests", "Dotazů")), h("span", {}, L("Style", "Styl")), h("span", {})), rows),
    h("p", { class: "hint" }, L("Styles: ", "Styly: "), styles.map(([, n, w], i) => [i ? " · " : "", h("b", {}, n), ` ${w}`]), " ", h("a", { href: "#personas" }, L("Edit the styles", "Upravit styly")))];
}

// ---------- WhatsApp ----------
export async function pageWhatsapp(render) {
  const head = pageHead("WhatsApp", L("Write to Ten druhý on WhatsApp like to a person. It's signed in to a WhatsApp number as a linked device (like WhatsApp Web). Messages from the people below get answered; everyone else is ignored.", "Piš Tomu druhému na WhatsApp jako člověku. Je přihlášený k jednomu WhatsApp číslu jako propojené zařízení (jako WhatsApp Web). Na zprávy od lidí níže odpovídá, ostatní ignoruje."), { docs: "channels.md", actions: [h("a", { href: "#channels", class: "button" }, L("All channels", "Všechny kanály"))] });
  let st;
  try { st = await api("GET", "/v1/m/whatsapp/status"); }
  catch { return [head, empty(L("The WhatsApp module is off. Turn it on, restart the server and come back to link a number. For Meta's official API, add a webhook with the WhatsApp preset instead.", "Modul WhatsApp je vypnutý. Zapni ho, restartuj server a vrať se propojit číslo. Pro oficiální API od Mety místo toho přidej webhook s předlohou WhatsApp."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))]; }
  const [s, users, turns] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/users").catch(() => []), api("GET", "/v1/turns?limit=200&channel=whatsapp").catch(() => [])]);
  const cfg = s["modules.whatsapp"] ?? {};
  const allowed = Object.entries(cfg.allowed ?? {}).map(([n, u]) => [n, u ?? ""]);
  let statusBox;
  if (st.connected) statusBox = h("div", { class: "panel" }, h("div", { class: "spread" },
    h("div", {}, h("span", { class: "chip on" }, L("Connected", "Připojeno")), " ", st.number ? h("b", {}, `+${st.number}`) : null, st.name ? h("span", { class: "muted" }, ` (${st.name})`) : null),
    h("span", { class: "small muted" }, L("Linked device", "Propojené zařízení"))),
    h("p", { class: "small" }, L("This is the number people write to. To unlink, remove it in WhatsApp on that phone → Linked devices.", "Na tohle číslo se píše. Odpojit ho jde na tom telefonu ve WhatsAppu → Propojená zařízení.")));
  else if (st.qr) {
    const box = h("div", {});
    if (!window.qrcode) await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"; sc.onload = res; sc.onerror = rej; document.head.append(sc); }).catch(() => {});
    if (window.qrcode) { const q = window.qrcode(0, "L"); q.addData(st.qr); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2 }); } else box.append(h("pre", {}, st.qr));
    statusBox = h("div", { class: "panel" }, h("span", { class: "chip setup" }, L("Not linked yet", "Zatím nepropojeno")),
      h("ol", {}, h("li", {}, L("Take the phone with the number Ten druhý should use (a spare number is best).", "Vezmi telefon s číslem, které má Ten druhý používat (nejlépe vedlejší číslo).")),
        h("li", {}, L("WhatsApp → Settings → Linked devices → Link a device.", "WhatsApp → Nastavení → Propojená zařízení → Propojit zařízení.")), h("li", {}, L("Scan this code. It changes every ~20 seconds; reload if it expired.", "Naskenuj tenhle kód. Mění se zhruba každých 20 sekund; když vyprší, obnov stránku."))), box);
  } else statusBox = h("div", { class: "notice" }, `${L("Status", "Stav")}: ${st.status}.`);
  const rows = allowed.length ? allowed : [["", ""]];
  const box = h("div", { class: "kv" });
  const draw = () => box.replaceChildren(...rows.map((r, i) => h("div", { class: "kvrow" },
      h("input", { value: r[0], placeholder: "420777123456", inputmode: "numeric", "aria-label": L("Phone number", "Telefonní číslo"), oninput: (e) => { r[0] = e.target.value.replace(/[^\d]/g, ""); } }),
      h("select", { "aria-label": L("Who it is", "Kdo to je"), onchange: (e) => { r[1] = e.target.value; } }, h("option", { value: "" }, L("(someone, no profile)", "(někdo bez profilu)")), users.map((u) => h("option", { value: u.id, selected: u.id === r[1] }, u.name || u.id))),
      h("button", { type: "button", class: "ghost small", "aria-label": L("Remove", "Odebrat"), onclick: () => { rows.splice(i, 1); draw(); } }, "×"))),
    h("div", {}, h("button", { type: "button", class: "small", onclick: () => { rows.push(["", ""]); draw(); } }, L("Add a number", "Přidat číslo"))));
  draw();
  const save = () => guard(async () => {
    await api("PUT", "/v1/settings/modules.whatsapp", { value: { ...cfg, allowed: Object.fromEntries(rows.filter((r) => r[0]).map((r) => [r[0], r[1] || null])) } }); render();
  }, L("Saved", "Uloženo"));
  const chats = {}; for (const t of turns) (chats[t.session_id ?? "?"] ??= []).push(t);
  return [head, statusBox,
    h("section", { class: "section" }, h("h2", {}, L("Who can write to it", "Kdo mu může psát")),
      h("p", { class: "sub" }, L("Numbers with country code, digits only. Linking a number to a person tells the agents who's asking.", "Čísla s předvolbou, jen číslice. Když číslo přiřadíš člověku, agenti vědí, kdo se ptá.")),
      h("div", { class: "panel" }, box, h("div", { class: "row" }, h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))))),
    h("section", { class: "section" }, h("h2", {}, L("How it behaves", "Jak se chová")),
      h("ul", {},
        h("li", {}, L("Messages arrive on the whatsapp channel: ", "Zprávy přichází kanálem whatsapp: "), h("a", { href: "#rules" }, L("Who answers", "Kdo odpovídá")), L(" can send them to a particular agent, and the channel's style shapes the answers.", " je může poslat konkrétnímu agentovi a styl kanálu určí, jak odpovědi zní.")),
        h("li", {}, L("Slow answers, reminders and tasks set in the chat arrive later as new messages.", "Pomalé odpovědi, připomínky a úkoly nastavené v chatu přijdou později jako nové zprávy.")),
        h("li", {}, L("Voice notes are transcribed by the Speech module; photos and files are saved for the agents.", "Hlasovky přepisuje modul Řeč; fotky a soubory se ukládají pro agenty.")),
        h("li", {}, h("code", {}, "/new"), L(" starts a fresh conversation.", " začne novou konverzaci.")))),
    h("section", { class: "section" }, h("h2", {}, L("Recent conversations", "Poslední konverzace")),
      Object.keys(chats).length ? h("div", { class: "modlist" }, Object.entries(chats).slice(0, 8).map(([sess, ts]) => h("a", { class: "listlink", href: `#traces/${ts[0].id}` },
        h("b", {}, users.find((u) => u.id === ts[0].user_id)?.name ?? `+${sess.replace(/^whatsapp:/, "")}`), h("span", {}, ts[0].text.slice(0, 80)), h("span", { class: "hint" }, `${ago(ts[0].created)} · ${ts.length}×`)))) : h("p", { class: "muted" }, L("No messages yet.", "Zatím žádné zprávy.")))];
}

// ---------- Webhooks ----------
const PRESET_INFO = {
  "twilio-voice": () => L("A phone number that answers calls: Twilio sends what the caller said, Ten druhý answers and Twilio reads it out.", "Telefonní číslo, které přijímá hovory: Twilio pošle, co volající řekl, Ten druhý odpoví a Twilio to přečte."),
  "twilio-messages": () => L("Text messages (or WhatsApp through Twilio) to a Twilio number.", "Textové zprávy (nebo WhatsApp přes Twilio) na číslo u Twilia."),
  "whatsapp-cloud": () => L("Meta's official WhatsApp API, for a business number. Free alternative: the WhatsApp page.", "Oficiální WhatsApp API od Mety pro firemní číslo. Zdarma jde i přes stránku WhatsApp."),
  "simple-json": () => L("A plain JSON address for your own scripts, phone shortcuts, n8n or Node-RED: send {\"text\": \"…\"}, get the answer back.", "Obyčejná JSON adresa pro vlastní skripty, zkratky v telefonu, n8n nebo Node-RED: pošleš {\"text\": \"…\"}, dostaneš odpověď."),
};
export async function pageHooks(render) {
  const [s, mods] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/modules")]);
  const head = pageHead(L("Webhooks", "Webhooky"), L("A webhook is an address another service calls when someone writes or phones: Twilio, Meta, a shortcut on your phone. Ten druhý reads the message, answers, and replies in the format that service understands. You only need one for services that can't use the WhatsApp page or Home Assistant.", "Webhook je adresa, kterou zavolá jiná služba, když někdo napíše nebo zavolá: Twilio, Meta, zkratka v telefonu. Ten druhý zprávu přečte, odpoví a vrátí odpověď ve formátu, kterému ta služba rozumí. Potřebuješ ho jen pro služby, které nejdou přes stránku WhatsApp nebo Home Assistant."), { docs: "channels.md", actions: [h("a", { href: "#channels", class: "button" }, L("All channels", "Všechny kanály"))] });
  if (!mods.find((m) => m.id === "endpoints")?.enabled) return [head, empty(L("Webhooks come from the Custom endpoints module, which is off.", "Webhooky přidává modul Vlastní endpointy, který je vypnutý."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))];
  const cfg = s["modules.endpoints"] ?? {};
  const eps = structuredClone(cfg.endpoints ?? []);
  const presets = await api("GET", "/v1/m/endpoints/presets");
  const editors = [];
  const save = () => guard(async () => {
    const next = eps.map((e, i) => editors[i] ? editors[i]._value() : e);
    for (const e of next) if (!e?.id || !/^[\w-]+$/.test(e.id) || !e.channel || !e.auth || !e.input?.text) throw new Error(L("Each webhook needs id, channel, auth and input.text.", "Každý webhook potřebuje id, channel, auth a input.text."));
    await api("PUT", "/v1/settings/modules.endpoints", { value: { endpoints: next, secrets: "<secret>" } });
    render();
  }, L("Webhooks saved", "Webhooky uloženy"));
  const list = eps.map((e, i) => {
    const url = `${location.origin}/v1/hooks/${e.id}`;
    const ed = codeEditor(e, { rows: 14 }); editors[i] = ed;
    return h("div", { class: "card open" }, h("div", { class: "card-body" },
      h("div", { class: "spread" }, h("div", {}, h("h2", {}, e.name || e.id), h("p", { class: "hint" }, `${L("Channel", "Kanál")}: ${chName(e.channel)} · ${L("checks callers by", "ověřuje volající přes")} ${e.auth?.type}`)),
        h("button", { class: "ghost danger small", onclick: () => { eps.splice(i, 1); save(); } }, L("Remove", "Odebrat"))),
      h("div", { class: "copyrow" }, h("code", {}, url), h("button", { class: "small", onclick: () => { navigator.clipboard?.writeText(url); toast(L("Copied", "Zkopírováno")); } }, L("Copy", "Kopírovat"))),
      h("p", { class: "hint" }, L("Give this address to the service. ", "Tuhle adresu zadej do té služby. ")),
      h("details", { class: "advanced" }, h("summary", {}, L("Settings (JSON)", "Nastavení (JSON)")), ed,
        h("p", { class: "hint" }, L("Templates: {{answer}}, {{text}}, {{from}}, {{input.…}}, {{secret.…}}; |xml, |json, |url escape.", "Šablony: {{answer}}, {{text}}, {{from}}, {{input.…}}, {{secret.…}}; |xml, |json, |url escapují.")))));
  });
  const idIn = h("input", { placeholder: "telefon" });
  const presetCards = Object.entries(presets).map(([k, p]) => h("div", { class: "preset" },
    h("b", {}, p.name), h("p", { class: "hint" }, PRESET_INFO[k]?.() ?? ""),
    h("button", { class: "small", onclick: () => { const id = (idIn.value.trim() || k).replace(/[^\w-]/g, "-"); eps.push({ id, ...p }); save(); } }, L("Add", "Přidat"))));
  const secrets = kvEditor("ep-secrets", {}, { keyPh: "TWILIO_AUTH_TOKEN", valPh: L("value (hidden after saving)", "hodnota (po uložení skrytá)") });
  return [head,
    eps.length ? [h("div", { class: "row end" }, h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))), h("div", { class: "cards" }, list)]
      : empty(L("No webhooks yet. Nothing in your house needs one now: the garage call uses your own plugin, WhatsApp and Home Assistant have their own way in.", "Zatím žádný webhook. Teď ho nic v domě nepotřebuje: hovor z garáže používá tvůj plugin, WhatsApp a Home Assistant mají vlastní cestu.")),
    h("section", { class: "section" }, h("h2", {}, L("Add a webhook", "Přidat webhook")),
      h("p", { class: "sub" }, L("Pick what you're connecting; the preset fills in the details. The address will be /v1/hooks/<name>.", "Vyber, co připojuješ; předloha vyplní podrobnosti. Adresa bude /v1/hooks/<název>.")),
      field(L("Name in the address (optional)", "Název v adrese (nepovinné)"), idIn),
      h("div", { class: "presets" }, presetCards)),
    h("section", { class: "section" }, h("h2", {}, L("Secret values", "Tajné hodnoty")),
      h("p", { class: "sub" }, L("Tokens used as {{secret.NAME}}. Stored on the server, never shown again; saving replaces all of them.", "Tokeny používané jako {{secret.NÁZEV}}. Uloží se na serveru a už se nezobrazí; uložení nahradí všechny.")),
      h("div", { class: "panel" }, secrets, h("div", { class: "row" }, h("button", { onclick: () => guard(async () => { await api("PUT", "/v1/settings/modules.endpoints", { value: { endpoints: eps, secrets: secrets._value() } }); }, L("Saved", "Uloženo")) }, L("Save secret values", "Uložit tajné hodnoty")))))];
}
void fmt;
