// Czech for the admin UI. Keys are the English texts; anything missing stays English.
// The page is translated after each render (text, placeholders, labels), so templates stay simple.
export const CS = {
  " (default agent)": " (výchozí agent)", " (secret)": " (tajné)", " · confirmed": " · potvrzeno", " · waiting for yes": " · čeká na „ano“",
  "(default)": "(výchozí)", "(nobody)": "(nikomu)", "(none)": "(nikdo)", "(optional)": "(nepovinné)",
  "A channel key can only send turns as its channel (and read its own turns). Admin keys can do everything. The key is shown once.": "Klíč kanálu může jen posílat dotazy za svůj kanál (a číst své odpovědi). Klíč správce může všechno. Klíč se ukáže jen jednou.",
  "API keys": "Klíče API", "Active now": "Teď aktivní", "Add": "Přidat", "Add agent": "Přidat agenta", "Add from a preset": "Přidat z předlohy", "Add or update": "Přidat nebo upravit",
  "Add persona": "Přidat osobnost", "Add rule": "Přidat pravidlo", "Agent": "Agent", "Agents": "Agenti", "Agents saved": "Agenti uloženi", "Answer": "Odpověď", "Bound to user": "Patří uživateli",
  "Channel": "Kanál", "Channels": "Kanály", "Channels (comma-separated)": "Kanály (oddělené čárkou)", "Channels saved": "Kanály uloženy",
  "Character (the base of every prompt)": "Povaha (základ každého promptu)",
  "Checked from the top; the first rule that matches picks the agent. All conditions of a rule must hold; empty ones are ignored. Unsaved changes are tested only after saving.": "Pravidla se procházejí shora; první, které sedí, vybere agenta. Musí platit všechny podmínky pravidla, prázdné se nepočítají. Neuložené změny se testují až po uložení.",
  "Chore": "Úkol", "Clear": "Zrušit", "Clear all": "Zrušit vše", "Create key": "Vytvořit klíč", "Custom tools": "Vlastní nástroje", "Custom tools saved": "Vlastní nástroje uloženy",
  "Default agent saved": "Výchozí agent uložen", "Default persona": "Výchozí osobnost",
  "Each agent is a model with its own instructions, tools and time budget. Rules decide which one answers; a fast agent can hand over to another.": "Každý agent je model s vlastními pokyny, nástroji a časovým limitem. Pravidla rozhodují, kdo odpoví; rychlý agent může předat úkol jinému.",
  "Each endpoint needs id (letters, digits, - or _), channel, auth and input.text.": "Každý endpoint potřebuje id (písmena, číslice, - nebo _), kanál, auth a input.text.",
  "Each tool needs a name (letters, digits, _ or -), type and kind.": "Každý nástroj potřebuje jméno (písmena, číslice, _ nebo -), typ a druh.",
  "Edit kinds, the ring light, the satellite, presence, the away push and quiet hours in Modules → Notifications.": "Druhy, světelný kruh, satelit, přítomnost, push při nepřítomnosti a noční klid se nastavují v Moduly → Upozornění.",
  "Endpoint (JSON)": "Endpoint (JSON)", "Endpoints": "Endpointy", "Endpoints saved": "Endpointy uloženy", "Enter a JSON object.": "Zadej objekt JSON.",
  "Enter an admin API key. The first start of the server prints one (and keeps a copy in data/admin-key.txt).": "Zadej klíč API správce. První start serveru ho vypíše (a uloží kopii do data/admin-key.txt).",
  "Every request: which rule fired, which agent answered, how long it took.": "Každý dotaz: které pravidlo se použilo, který agent odpověděl a jak dlouho to trvalo.",
  "Every tool of these servers becomes a tool here, named <server id>_<tool>. Set kinds per tool (confirm for anything that sends).": "Každý nástroj těchto serverů se tu stane nástrojem s názvem <id serveru>_<nástroj>. Nastav druh každého nástroje (confirm pro vše, co něco posílá).",
  "Everything beyond the core is a module. Switch them on, set them up. Channel modules (WhatsApp) start after a restart.": "Všechno kromě jádra je modul. Zapni je a nastav. Moduly kanálů (WhatsApp) se spustí po restartu.",
  "Export (without secrets)": "Exportovat (bez tajných údajů)", "Export with secrets": "Exportovat i s tajnými údaji",
  "From the enabled modules. read = no side effects · write = changes something · confirm = runs only after a “yes”.": "Z povolených modulů. read = nic nemění · write = něco mění · confirm = proběhne až po „ano“.",
  "Give it an id.": "Dej mu id.", "Hands over to": "Předává", "Hour (0–23)": "Hodina (0–23)", "Hours from–to (e.g. 22–7)": "Hodiny od–do (např. 22–7)", "House map ↗": "Mapa domu ↗",
  "Id (the URL is /v1/hooks/<id>)": "Id (adresa je /v1/hooks/<id>)", "If nothing matches, use": "Když nic nesedí, použij", "Import": "Importovat",
  "Import a profile (replaces the settings it contains; redacted secrets keep their current value)": "Importovat profil (nahradí nastavení, která obsahuje; skryté tajné údaje si ponechají současnou hodnotu)",
  "Instructions (added after the persona)": "Pokyny (přidají se za osobnost)", "Key revoked": "Klíč zrušen", "Keywords or phrases": "Klíčová slova nebo fráze", "Kind": "Druh", "Kinds": "Druhy",
  "Language": "Jazyk", "Last used": "Naposledy použit", "Loading…": "Načítám…", "MCP servers": "Servery MCP", "Max steps": "Max. kroků", "Max tokens": "Max. tokenů", "Memory": "Paměť",
  "Message": "Zpráva", "Mode": "Režim", "Model": "Model", "Module": "Modul", "Modules": "Moduly", "Move down": "Posunout dolů", "Move up": "Posunout nahoru", "Name": "Jméno", "New": "Nový",
  "New agent": "Nový agent", "New key (copy it now, it isn't shown again):": "Nový klíč (zkopíruj si ho hned, znovu se neukáže):", "New tool of type": "Nový nástroj typu",
  "No servers connected.": "Žádný server není připojený.", "Nothing set.": "Nic nastaveno.", "Nothing waiting.": "Nic nečeká.", "Nothing yet.": "Zatím nic.", "Notifications": "Upozornění",
  "On the phone with the spare number: WhatsApp → Linked devices → Link a device, and scan this. It refreshes every ~20 seconds; reload the page.": "Na telefonu s náhradním číslem: WhatsApp → Propojená zařízení → Propojit zařízení a naskenuj tohle. Kód se mění asi každých 20 sekund; obnov stránku.",
  "Owned by the app, carried out by Home Assistant: ring colour, spoken or pushed, quiet hours.": "Řídí je aplikace, provádí Home Assistant: barva kruhu, hlášení nebo push, noční klid.",
  "People the assistant knows. Channels pass the user id (a WhatsApp number maps to one, a channel key can be bound to one).": "Lidé, které asistent zná. Kanály posílají id uživatele (číslo na WhatsAppu se na něj mapuje, klíč kanálu může patřit jednomu).",
  "Persona": "Osobnost", "Personas": "Osobnosti", "Personas saved": "Osobnosti uloženy", "Pick a file first.": "Nejdřív vyber soubor.", "Preset": "Předloha", "Profile": "Profil", "Profile imported": "Profil importován",
  "Provider": "Poskytovatel", "Providers: ": "Poskytovatelé: ", "Regex": "Regex", "Remind chores now": "Připomenout úkoly teď", "Reminders": "Připomínky", "Remove": "Odebrat", "Repeat": "Opakování",
  "Request": "Dotaz", "Revoke": "Zrušit", "Role": "Role", "Routing rules": "Pravidla routeru", "Rule": "Pravidlo", "Rules saved": "Pravidla uložena", "Run test": "Vyzkoušet", "Save": "Uložit",
  "Save and reconnect": "Uložit a znovu připojit", "Save channels": "Uložit kanály", "Save secrets": "Uložit tajné údaje", "Save settings": "Uložit nastavení", "Secrets": "Tajné údaje",
  "Secrets (JSON)": "Tajné údaje (JSON)", "Secrets saved": "Tajné údaje uloženy", "Sections": "Sekce", "Send": "Poslat", "Servers (JSON)": "Servery (JSON)",
  "Set by voice, WhatsApp or the map; delivered back where they were set.": "Nastavené hlasem, přes WhatsApp nebo na mapě; doručí se tam, kde vznikly.",
  "Settings": "Nastavení", "Sign in": "Přihlásit", "Sign out": "Odhlásit", "Something went wrong": "Něco se pokazilo", "Speak": "Hlásit", "Status": "Stav", "Status: ": "Stav: ",
  "Talk to the assistant as a channel would. Each answer links to its trace.": "Mluv s asistentem tak, jak by to dělal kanál. Každá odpověď odkazuje na svůj záznam.",
  "Temperature": "Teplota", "Test": "Test", "Test with arguments (JSON)": "Vyzkoušet s argumenty (JSON)",
  "The character every agent speaks with. The channel's style block is added (channels map to a style in Modules → channel settings, e.g. voice → short and spoken).": "Povaha, kterou mluví každý agent. Přidá se k ní styl kanálu (kanály se ke stylům přiřazují v Moduly → kanály, např. voice → krátce a mluveně).",
  "Timeout (ms)": "Časový limit (ms)", "Tool": "Nástroj", "Tool (JSON)": "Nástroj (JSON)", "Tools": "Nástroje",
  "Tools every agent and channel can use. read = no side effects · write = changes something · confirm = waits for “yes”. Templates: {{args.x}}, {{secret.NAME}}, {{user}}; |json, |url, |xml escape. Commands run without a shell, one argument per list item.": "Nástroje pro všechny agenty a kanály. read = nic nemění · write = něco mění · confirm = čeká na „ano“. Šablony: {{args.x}}, {{secret.NAME}}, {{user}}; |json, |url, |xml escapují. Příkazy běží bez shellu, jeden argument na položku seznamu.",
  "Tools: ": "Nástroje: ", "Trace": "Záznam", "Traces": "Záznamy", "Try it": "Vyzkoušet",
  "Turn on the Custom endpoints module (Modules) first.": "Nejdřív zapni modul Vlastní endpointy (Moduly).", "Turn on the Custom tools module (Modules) first.": "Nejdřív zapni modul Vlastní nástroje (Moduly).",
  "Turn on the Notifications module first (Modules).": "Nejdřív zapni modul Upozornění (Moduly).", "Turn on the Reminders module (Modules) first.": "Nejdřív zapni modul Připomínky (Moduly).",
  "Turn on the WhatsApp module (Modules), set the allowed numbers, and restart the server.": "Zapni modul WhatsApp (Moduly), nastav povolená čísla a restartuj server.",
  "Used as {{secret.NAME}}. Saving replaces all secrets of this module.": "Používají se jako {{secret.NAME}}. Uložení nahradí všechny tajné údaje tohoto modulu.",
  "Used in templates as {{secret.NAME}}. Stored on the server, never shown again, left out of profile exports. Saving replaces all secrets.": "Používají se v šablonách jako {{secret.NAME}}. Uloží se na serveru, znovu se neukážou a nejsou v exportu profilu. Uložení nahradí všechny tajné údaje.",
  "User": "Uživatel", "User id": "Id uživatele", "User saved": "Uživatel uložen", "Users": "Uživatelé", "Users & keys": "Uživatelé a klíče", "What": "Co", "What it does": "Co dělá",
  "What this rule is for": "K čemu pravidlo je", "What was sent to Home Assistant": "Co šlo do Home Assistantu", "What would someone say?": "Co by někdo řekl?", "WhatsApp (linked)": "WhatsApp (propojený)",
  "When": "Kdy", "Which persona style each channel uses, and an optional webhook for late answers.": "Jaký styl osobnosti který kanál používá a volitelný webhook pro pozdní odpovědi.",
  "Which rule fires?": "Které pravidlo se použije?", "Your admin key isn't valid.": "Klíč správce není platný.",
  "Your own webhooks for any service. Each one says how callers are checked, where the text and caller are in the request, who is allowed, an optional action, what to answer (a template with {{answer}}, {{text}}, {{from}}, {{input.…}}, {{secret.…}}; |xml, |json, |url escape) and how to send late answers.": "Vlastní webhooky pro jakoukoli službu. Každý určuje, jak se ověří volající, kde je v požadavku text a odesílatel, kdo smí, volitelnou akci, co odpovědět (šablona s {{answer}}, {{text}}, {{from}}, {{input.…}}, {{secret.…}}; |xml, |json, |url escapují) a jak poslat pozdní odpovědi.",
  "Your whole setup (settings, agents, rules, personas, modules, users) as one file: back it up, move it, keep it out of git. Secrets are left out unless you ask.": "Celé nastavení (nastavení, agenti, pravidla, osobnosti, moduly, uživatelé) v jednom souboru: zálohuj ho, přenes ho, drž ho mimo git. Tajné údaje v něm nejsou, pokud o ně nepožádáš.",
  "all tools": "všechny nástroje", "async: answers later": "async: odpoví později", "still pending": "pořád čeká", "sync: answers in the same call": "sync: odpoví hned",
  "← all traces": "← všechny záznamy", "Nothing to show.": "Nic k zobrazení.", "House map": "Mapa domu",
  "Settings saved": "Nastavení uloženo", "on": "zapnuto", "off": "vypnuto", "now": "teď",
};

/** Translates text nodes and placeholder / aria-label / title attributes under `root` */
export function translateDom(root, lang) {
  if (lang !== "cs") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.nodeValue; const key = t.trim();
    if (key && CS[key] !== undefined) n.nodeValue = t.replace(key, CS[key]);
    else if (CS[t] !== undefined) n.nodeValue = CS[t];
  }
  for (const el of root.querySelectorAll("[placeholder],[aria-label],[title]")) {
    for (const a of ["placeholder", "aria-label", "title"]) { const v = el.getAttribute(a); if (v && CS[v]) el.setAttribute(a, CS[v]); }
  }
}
export const tr = (s, lang) => (lang === "cs" && CS[s]) || s;
