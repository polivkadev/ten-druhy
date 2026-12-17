// House: notifications and the house plan
import { L, h, api, guard, field, pageHead, sw, empty, codeEditor, fmt } from "/admin/ui.js";

// ---------- Notifications ----------
const hex = (c) => "#" + (c ?? [128, 128, 128]).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const csv = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
function triggers(list, onchange) {
  const box = h("div", { class: "triggers" });
  const draw = () => box.replaceChildren(...list.map((t, i) => h("div", { class: "trig" },
      h("input", { value: t.entity ?? "", placeholder: "sensor.susicka_stav_prace", "aria-label": L("Entity", "Entita"), oninput: (e) => { t.entity = e.target.value.trim(); } }),
      h("span", { class: "w" }, L("changes", "se změní")),
      h("input", { value: [t.from ?? []].flat().join(", "), placeholder: L("from anything", "z čehokoli"), "aria-label": L("From", "Z"), oninput: (e) => { const v = csv(e.target.value); t.from = v.length ? v : undefined; } }),
      h("span", { class: "w" }, "→"),
      h("input", { value: [t.to ?? []].flat().join(", "), placeholder: L("to anything", "na cokoli"), "aria-label": L("To", "Na"), oninput: (e) => { const v = csv(e.target.value); t.to = v.length ? v : undefined; } }),
      h("span", { class: "w" }, L("for", "na")),
      h("input", { type: "number", min: 0, value: t.for ?? "", placeholder: "0", style: "width:72px", "aria-label": L("Seconds", "Sekund"), oninput: (e) => { t.for = e.target.value ? Number(e.target.value) : undefined; } }),
      h("span", { class: "w" }, "s"),
      h("button", { type: "button", class: "ghost small", "aria-label": L("Remove", "Odebrat"), onclick: () => { list.splice(i, 1); draw(); onchange?.(); } }, "×"))),
    h("button", { type: "button", class: "small", onclick: () => { list.push({ entity: "" }); draw(); onchange?.(); } }, L("Add a trigger", "Přidat spouštěč")));
  draw();
  return box;
}
export async function pageNotifications(render) {
  const [s, n, mods] = await Promise.all([api("GET", "/v1/settings"), api("GET", "/v1/notifications").catch(() => null), api("GET", "/v1/modules")]);
  const head = (actions) => pageHead(L("Notifications", "Upozornění"), L("Things worth telling you, like the washer being done. Each kind has a colour on the light ring and a sentence. Ten druhý says it in the room when someone's there (outside quiet hours) and otherwise sends it to the phone.", "Věci, které stojí za to říct, třeba že pračka doprala. Každý druh má barvu na světelném kroužku a větu. Ten druhý to řekne v místnosti, když tam někdo je (mimo tiché hodiny), jinak to pošle na telefon."), { docs: "home-assistant.md", actions });
  if (!n) return [head(), empty(L("The Notifications module is off.", "Modul Upozornění je vypnutý."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))];
  const cfg = s["modules.notifications"] ?? {};
  const kinds = structuredClone(cfg.kinds ?? n.kinds);
  const remind = structuredClone(cfg.remindWhen ?? []);
  const haOn = mods.find((m) => m.id === "home-assistant")?.enabled;
  const save = () => guard(async () => {
    for (const k of kinds) if (!k.id || !/^[\w-]+$/.test(k.id)) throw new Error(L("Each kind needs a short id (letters, digits, - or _).", "Každý druh potřebuje krátké id (písmena, číslice, - nebo _)."));
    const clean = (ts) => (ts ?? []).filter((t) => t.entity);
    const next = { ...cfg, kinds: kinds.map((k) => ({ ...k, show: clean(k.show), clear: clean(k.clear) })), remindWhen: clean(remind) };
    for (const k of Object.keys(next)) if (next[k] === "<secret>") delete next[k];
    await api("PUT", "/v1/settings/modules.notifications", { value: next });
    await api("POST", "/v1/m/notifications/reload", {});
    render();
  }, L("Notifications saved", "Upozornění uložena"));
  const act = (kind, action) => guard(async () => { await api("POST", "/v1/notifications", { kind, action, announce: false }); render(); });
  const box = h("div", { class: "cards" });
  const draw = () => box.replaceChildren(...kinds.map((k, i) => {
    k.show ??= []; k.clear ??= [];
    const manual = !k.show.length;
    return h("div", { class: "card open" }, h("div", { class: "card-body" },
      h("div", { class: "spread" },
        h("div", { class: "row" }, h("input", { type: "color", class: "swatch-in", value: hex(k.color), "aria-label": L("Colour", "Barva"), oninput: (e) => { k.color = rgb(e.target.value); } }),
          h("input", { class: "title-in", value: k.name ?? "", placeholder: L("Name", "Název"), oninput: (e) => { k.name = e.target.value; } })),
        h("div", { class: "row" }, h("button", { class: "small", onclick: () => act(k.id, "show") }, L("Show it now", "Zobrazit teď")), h("button", { class: "ghost danger small", onclick: () => { kinds.splice(i, 1); draw(); } }, L("Remove", "Odebrat")))),
      field(L("What it says", "Co řekne"), h("input", { value: k.message ?? "", placeholder: L("The dryer is done, the laundry needs taking out.", "Sušička dosušila, prádlo je potřeba vyndat."), oninput: (e) => { k.message = e.target.value; } })),
      h("div", { class: "row wrap", style: "gap:8px 22px" },
        sw(k.announce !== false, (v) => { k.announce = v; }, L("Say it out loud", "Říct nahlas")),
        sw(k.awayPush !== false, (v) => { k.awayPush = v; }, L("Send to the phone when nobody's in the room", "Poslat na telefon, když v místnosti nikdo není")),
        sw(!!k.chore, (v) => { k.chore = v; }, L("A chore: remind it again until it's done", "Úkol: připomínat, dokud se neudělá"))),
      h("div", { class: "trigblock" }, h("b", {}, L("Shows when", "Zobrazí se, když")),
        manual ? h("p", { class: "hint" }, L("No trigger here, so something else starts it: a Home Assistant automation calling the ", "Tady nemá spouštěč, takže ho spouští něco jiného: automatizace v Home Assistantu, která zavolá službu "), h("code", {}, "ten_druhy.notify"), L(` service with kind “${k.id}”. Add a trigger to have Ten druhý watch it itself.`, ` s druhem „${k.id}“. Přidej spouštěč, a Ten druhý to bude hlídat sám.`)) : null,
        triggers(k.show, draw)),
      h("div", { class: "trigblock" }, h("b", {}, L("Goes away when", "Zmizí, když")),
        !k.clear.length ? h("p", { class: "hint" }, L("Nothing set: it stays until someone clears it (here, by voice, or with ten_druhy.notify action clear).", "Nic nenastaveno: zůstane, dokud ho někdo nezruší (tady, hlasem nebo přes ten_druhy.notify s akcí clear).")) : null,
        triggers(k.clear)),
      h("details", { class: "advanced" }, h("summary", {}, "Id"), h("input", { value: k.id, oninput: (e) => { k.id = e.target.value.trim(); } }),
        h("p", { class: "hint" }, L("Home Assistant automations use this name.", "Tohle jméno používají automatizace v Home Assistantu.")))));
  }));
  draw();
  return [head([h("button", { onclick: () => { kinds.push({ id: `kind${kinds.length + 1}`, name: "", color: [0, 110, 255], announce: true, show: [], clear: [] }); draw(); } }, L("Add a kind", "Přidat druh")), h("button", { class: "primary", onclick: save }, L("Save", "Uložit"))]),
    !haOn ? h("div", { class: "notice" }, L("Home Assistant isn't connected, so nothing can be watched or shown on the ring.", "Home Assistant není připojený, takže se nic nehlídá ani nesvítí.")) : null,
    h("section", { class: "section" }, h("h2", {}, L("Waiting now", "Teď čeká")),
      n.active.length ? h("div", { class: "modlist" }, n.active.map((a) => { const k = kinds.find((x) => x.id === a.kind); return h("div", { class: "remrow" }, h("span", { class: "dot", style: `background:${hex(k?.color)}` }), h("div", { class: "remwhat" }, h("b", {}, k?.name ?? a.kind), h("span", { class: "hint" }, `${a.message} · ${fmt(a.since)}`)), h("button", { class: "ghost small", onclick: () => act(a.kind, "clear") }, L("Clear", "Zrušit"))); }))
        : h("p", { class: "muted" }, L("Nothing is waiting.", "Nic nečeká.")),
      n.active.length ? h("div", { class: "row" }, h("button", { class: "small", onclick: () => act("all", "clear") }, L("Clear all", "Zrušit vše")), h("button", { class: "small", onclick: () => act("", "remind") }, L("Say what's waiting", "Říct, co čeká"))) : null),
    h("section", { class: "section" }, h("h2", {}, L("Kinds", "Druhy")), box),
    h("section", { class: "section" }, h("h2", {}, L("Reminding chores", "Připomínání úkolů")),
      h("p", { class: "sub" }, L("Chores still waiting are said again when one of these happens, at most every few minutes (the interval is in Modules → Notifications).", "Úkoly, které pořád čekají, zazní znovu, když nastane něco z tohoto, nejvýš jednou za pár minut (interval je v Moduly → Upozornění).")),
      h("div", { class: "panel" }, triggers(remind))),
    h("section", { class: "section" }, h("h2", {}, L("Recently sent to Home Assistant", "Naposledy posláno do Home Assistantu")),
      n.log.length ? h("pre", { class: "log" }, n.log.slice(0, 10).map((l) => `${fmt(l.at)}  ${l.what}  ${JSON.stringify(l.detail)}`).join("\n")) : h("p", { class: "muted" }, L("Nothing yet.", "Zatím nic.")))];
}

// ---------- House plan ----------
export async function pageHouse(render) {
  const house = await api("GET", "/v1/m/house-map/house").catch(() => null);
  const head = pageHead(L("House plan", "Plán domu"), L("The plan the map draws. Each floor has rooms (rectangles in plan units, linked to Home Assistant areas), lamps at their real spots, blinds and switches. The drawing on the right updates as you type, so you can see where things land before saving.", "Plán, podle kterého se kreslí mapa. Každé podlaží má místnosti (obdélníky v jednotkách plánu, propojené s oblastmi v Home Assistantu), světla na skutečných místech, žaluzie a vypínače. Nákres vpravo se mění, jak píšeš, takže vidíš, kam co padne, ještě před uložením."),
    { actions: [h("a", { href: "#map", class: "button" }, L("Open the map", "Otevřít mapu"))] });
  if (!house) return [head, empty(L("The House map module is off.", "Modul Mapa domu je vypnutý."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))];
  const preview = h("div", { class: "planpreview" });
  const drawPreview = (d) => {
    if (!d?.FLOORS) { preview.replaceChildren(empty(L("The plan has no FLOORS.", "Plán nemá FLOORS."))); return; }
    const W = d.W ?? 100, H = d.H ?? 100;
    preview.replaceChildren(...d.FLOORS.map((f) => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `-4 -4 ${W + 8} ${H + 8}`);
      svg.innerHTML = `<rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="var(--rule-strong)" stroke-dasharray="4 4"/>` +
        (f.rooms ?? []).map((r) => { const [x, y, w, hh] = r.rect ?? [0, 0, 0, 0];
          return `<g class="planroom" data-room="${esc(r.id)}" style="cursor:pointer"><rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="var(--panel)" stroke="var(--ink)" stroke-width="${Math.max(2, W / 300)}"><title>${esc(r.name ?? r.id)}${r.areas ? ` · ${esc(r.areas.join(", "))}` : ""}</title></rect>` +
            `<text x="${r.label?.[0] ?? x + w / 2}" y="${r.label?.[1] ?? y + hh / 2}" text-anchor="middle" dominant-baseline="middle" font-size="${Math.min(W / 22, Math.max(W / 70, (w * 1.6) / Math.max(6, String(r.name ?? r.id).length)))}" font-weight="600" fill="var(--ink-2)">${esc(r.name ?? r.id)}</text>` +
            (r.lights ?? []).map((l) => `<circle cx="${l.x}" cy="${l.y}" r="${Math.max(5, W / 90)}" fill="var(--wait)"><title>${esc(l.id)}</title></circle>`).join("") + `</g>`; }).join("");
      return h("figure", {}, h("figcaption", {}, f.name ?? f.id), svg);
    }));
  };
  const ed = codeEditor(house, { rows: 30, onchange: drawPreview });
  // click a room in the drawing: the editor jumps to its data
  preview.addEventListener("click", (e) => {
    const id = e.target.closest(".planroom")?.dataset.room; if (!id) return;
    const ta = ed.querySelector("textarea"); const at = ta.value.indexOf(`"id": "${id}"`); if (at < 0) return;
    ta.focus(); ta.setSelectionRange(at, at + `"id": "${id}"`.length);
    ta.scrollTop = Math.max(0, ta.value.slice(0, at).split("\n").length - 3) * 20;
  });
  drawPreview(house);
  const floors = house.FLOORS ?? [];
  const count = (fn) => floors.reduce((a, f) => a + (f.rooms ?? []).reduce((b, r) => b + fn(r), 0), 0);
  return [head,
    h("p", { class: "hint" }, L("Click a room in the drawing to find it in the data. ", "Klikni na místnost v nákresu a v datech se ukáže, kde je. "), `${floors.length} ${L("floors", "podlaží")} · ${count(() => 1)} ${L("rooms", "místností")} · ${count((r) => r.lights?.length ?? 0)} ${L("lamps", "světel")}. `,
      L("New lamps and blinds in a mapped Home Assistant area appear on the map by themselves; set their spot here.", "Nová světla a žaluzie v oblasti, která je na mapě, se na mapě objeví samy; tady jim nastavíš místo.")),
    h("div", { class: "plan" }, h("div", { class: "plan-ed" }, ed,
        h("div", { class: "row" }, h("button", { class: "primary", onclick: () => guard(async () => { await api("PUT", "/v1/m/house-map/house", ed._value()); render(); }, L("Plan saved. The map updates in a few seconds.", "Plán uložen. Mapa se změní za pár sekund.")) }, L("Save the plan", "Uložit plán")))),
      h("div", { class: "plan-view" }, preview,
        h("details", { class: "advanced" }, h("summary", {}, L("What's in the data", "Co je v datech")),
          h("ul", { class: "small" },
            h("li", {}, h("code", {}, "W, H"), L(" size of one floor in plan units", " velikost podlaží v jednotkách plánu")),
            h("li", {}, h("code", {}, "FLOORS[].rooms[].rect"), " [x, y, ", L("width, height", "šířka, výška"), "]"),
            h("li", {}, h("code", {}, "areas"), L(" Home Assistant area ids of the room", " id oblastí v Home Assistantu")),
            h("li", {}, h("code", {}, "lights"), " [{id, x, y}] ", L("lamps at their spot", "světla na jejich místě")),
            h("li", {}, h("code", {}, "covers, switches"), L(" blinds and switches", " žaluzie a vypínače")),
            h("li", {}, h("code", {}, "PEOPLE, INFO, ROBOT"), L(" people, appliances, the robot vacuum", " lidé, spotřebiče, robotický vysavač")))))) ];
}
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---------- Packages ----------
const STATUS = () => ({ ordered: L("ordered", "objednáno"), shipped: L("on its way", "na cestě"), out_for_delivery: L("out for delivery", "doručuje se"), ready_for_pickup: L("ready for pickup", "čeká na vyzvednutí"), delivered: L("delivered", "doručeno"), unknown: L("unknown", "neznámo") });
export async function pagePackages(render) {
  const head = (actions) => pageHead(L("Packages", "Balíky"), L("Packages found in your e-mail: what's on its way, what's waiting for pickup and where. Checked every couple of hours; expected deliveries go into the calendar, and you get a message when one is ready for pickup.", "Balíky nalezené v e-mailech: co je na cestě, co čeká na vyzvednutí a kde. Kontroluje se každých pár hodin; očekávané doručení se zapíše do kalendáře a když balík čeká na vyzvednutí, přijde zpráva."), { actions });
  const items = await api("GET", "/v1/m/packages/list").catch(() => null);
  if (!items) return [head(), empty(L("The Packages module is off.", "Modul Balíky je vypnutý."), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))];
  const info = await api("GET", "/v1/m/packages/info").catch(() => ({}));
  const st = STATUS();
  const order = { ready_for_pickup: 0, out_for_delivery: 1, shipped: 2, ordered: 3, unknown: 4, delivered: 5 };
  const current = items.filter((p) => !p.past).sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  const past = items.filter((p) => p.past);
  const day = (d) => d ? new Date(`${d}T12:00:00`).toLocaleDateString(L("en-GB", "cs-CZ"), { weekday: "short", day: "numeric", month: "numeric" }) : "";
  const mark = (p, undo) => guard(async () => { await api("POST", "/v1/m/packages/picked-up", { key: p.key, undo }); render(); }, undo ? L("Back on the list", "Vráceno do seznamu") : L("Marked as picked up", "Označeno jako vyzvednuté"));
  const row = (p) => h("div", { class: "pkgrow" },
    h("span", { class: `pkgst ${p.status}` }, st[p.status] ?? p.status),
    h("div", { class: "remwhat" },
      h("b", {}, [p.shop, p.what].filter(Boolean).join(" · ") || L("Package", "Balík")),
      h("span", { class: "hint" }, [p.carrier, p.tracking && `# ${p.tracking}`].filter(Boolean).join(" · ")),
      p.pickupPlace ? h("span", { class: "small" }, `📍 ${p.pickupPlace}${p.pickupUntil ? ` · ${L("until", "do")} ${day(p.pickupUntil)}` : ""}`) : null),
    h("div", { class: "pkgend" },
      h("span", { class: "pkgwhen" }, p.expected ? `${L("expected", "očekáváno")} ${day(p.expected)}` : ""),
      p.pickedUpByHand ? h("button", { class: "ghost small", onclick: () => mark(p, true) }, L("Undo", "Vrátit"))
        : p.status !== "delivered" ? h("button", { class: "small", onclick: () => mark(p, false) }, L("Picked up", "Vyzvednuto")) : null),
    p.past && !p.pickedUpByHand && p.status !== "delivered" ? h("span", { class: "hint pkgnote" }, L("assumed done: past its date with no news", "nejspíš vyřízeno: termín prošel a nic nepřišlo")) : null);
  const check = () => guard(async () => { await api("POST", "/v1/m/packages/check", {}); setTimeout(render, 90_000); }, L("Checking the mail; this takes a minute or two.", "Kontroluju poštu; trvá to minutu nebo dvě."));
  return [head([h("button", { class: "primary", onclick: check }, info.checking ? L("Checking…", "Kontroluju…") : L("Check now", "Zkontrolovat teď"))]),
    h("p", { class: "hint" }, info.lastRun ? `${L("Last checked", "Naposledy zkontrolováno")} ${new Date(info.lastRun).toLocaleString(L("en-GB", "cs-CZ"), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : L("Not checked yet since the server started.", "Od startu serveru ještě nezkontrolováno.")),
    current.length ? h("div", { class: "modlist" }, current.map(row)) : empty(L("Nothing on its way.", "Nic není na cestě.")),
    past.length ? h("details", { class: "advanced", open: past.some((p) => !p.pickedUpByHand && p.status !== "delivered") ? true : null }, h("summary", {}, L(`Delivered or older (${past.length})`, `Doručené nebo starší (${past.length})`)), h("div", { class: "modlist" }, past.map(row))) : null,
    h("p", { class: "hint" }, L("Which mailbox, what to search for, the calendar and who gets messages: ", "Kterou poštu, co hledat, kalendář a komu psát: "), h("a", { href: "#modules" }, L("Modules → Packages", "Moduly → Balíky")))];
}
