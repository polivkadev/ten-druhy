import { W, H, FLOORS as DRAWN, PEOPLE, INFO, ROBOT, DOCK, ROVER_DOCK } from "./house.js";
import rough from "./vendor/rough.esm.js";
// Mounted at "/" (its own host) or under a path (e.g. /map on the main host): API calls stay relative to it
const BASE = new URL(".", import.meta.url).pathname.replace(/\/$/, "");
const PLAIN = document.documentElement.dataset.skin === "plain";
{ const t = new URLSearchParams(location.search).get("theme"); if (t === "dark" || t === "light") document.documentElement.dataset.theme = t; }
const cssVar = (n, fallback) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fallback;

// hand-drawn ink: rough.js turns every line into a wobbly pen stroke. Seeded per shape, so it looks the same on every render.
const INK = PLAIN ? cssVar("--ink", "#24352d") : "#3b2414";
let rc = null, seedN = 1;
function sketch(parent, kind, args, opts = {}) {
  // the plain skin draws clean straight lines; the parchment skin keeps the hand-drawn ink
  const node = rc[kind](...args, { stroke: INK, roughness: 2.1, bowing: 2.2, seed: seedN++, ...opts, ...(PLAIN ? { roughness: 0, bowing: 0, disableMultiStroke: true, disableMultiStrokeFill: true } : {}) });
  node.classList.add("sk");
  parent.appendChild(node);
  return node;
}

// The server sends the live layout: the drawn one plus whatever HA has in the mapped areas.
let FLOORS = DRAWN;
let layoutKey = JSON.stringify(DRAWN);

const NS = "http://www.w3.org/2000/svg";
const PAD = 75; // room for the outer wall around the 0..W × 0..H interior
const st = {}; // entity_id → { s, a, lc }
let me = { control: false, user: null };
let openRoom = null;
let unplaced = []; // entities HA has in areas that have no room on the map

// ---------- tiny helpers ----------
const $ = (s) => document.querySelector(s);
function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
const S = (id) => st[id]?.s;
const A = (id) => st[id]?.a ?? {};
const on = (id) => S(id) === "on";
// HA names are without diacritics ("Obyvak Zaluzie 1"): give them their accents back
const CZ = { Obyvak: "Obývák", Kuchyn: "Kuchyň", Stromecek: "Stromeček", Zaluzie: "Žaluzie", Loznice: "Ložnice", Predsin: "Předsíň",
  Technicka: "Technická", Satna: "Šatna", Zachod: "Záchod", Tobik: "Tobík", Nahore: "Nahoře", Garaz: "Garáž" };
const name = (id) => (A(id).friendly_name ?? id).replace(/\b[A-Z][a-z]+\b/g, (w) => CZ[w] ?? w);
const known = (id) => st[id] && !["unavailable", "unknown"].includes(st[id].s);
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 3200);
}

async function call(domain, service, entity_id, data) {
  if (!me.control) return toast("Na ovládání nemáš oprávnění.");
  try {
    const r = await fetch(BASE + "/api/call", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain, service, entity_id, data }),
    });
    if (!r.ok) toast((await r.json().catch(() => ({}))).error ?? "Nepovedlo se.");
  } catch {
    toast("Spojení se serverem selhalo.");
  }
}

// ---------- texts ----------
const WEATHER = {
  "clear-night": "jasná noc", cloudy: "zataženo", exceptional: "divoké počasí", fog: "mlha", hail: "kroupy",
  lightning: "bouřky", "lightning-rainy": "bouřka s deštěm", partlycloudy: "polojasno", pouring: "liják",
  rainy: "déšť", snowy: "sněžení", "snowy-rainy": "déšť se sněhem", sunny: "slunečno", windy: "větrno", "windy-variant": "větrno",
};
const MACHINE = { run: "běží", active: "běží", pause: "pauza", stop: "stojí", idle: "stojí" };
// a machine running: SmartThings says "run", LocalThings "active"
const RUN = new Set(["run", "active"]);
const PHASE = {
  wash: "praní", rinse: "máchání", spin: "ždímání", drying: "sušení", finish: "hotovo", pre_wash: "předpírka",
  weight_sensing: "vážení prádla", cooling: "chlazení", wrinkle_prevent: "proti mačkání", delay_wash: "odložený start",
  prewash: "předpírka", weightsensing: "vážení prádla", laundrysensing: "vážení prádla", delaywash: "odložený start", aidrying: "sušení",
  airwashing: "osvěžení", dryingwithdooropen: "sušení", predrain: "vypouštění", sanitizing: "hygiena", steaming: "pára", idle: "",
  air_wash: "osvěžení", ai_wash: "praní", ai_rinse: "máchání", ai_spin: "ždímání", freeze_protection: "ochrana před mrazem", none: "",
};
const HC = {
  inactive: "vypnuto", ready: "připraveno", delayedstart: "odložený start", run: "běží", pause: "pauza",
  actionrequired: "chce zásah", finished: "hotovo", error: "chyba", aborting: "ruší se",
};
const COVER = { open: "otevřeno", closed: "zavřeno", opening: "otevírá se", closing: "zavírá se" };
const VACUUM = { docked: "v doku", cleaning: "uklízí", returning: "vrací se", idle: "stojí", paused: "pauza", error: "chyba" };

// ---------- drawing ----------
const floorEls = {}; // floor id → { svg, rooms: { id → g }, dyn: g }

function buildFloors() {
  const host = $("#floors");
  const tabs = $("#tabs");
  host.innerHTML = "";
  host.style.setProperty("--floors", String(FLOORS.length || 1));
  tabs.innerHTML = "";
  const saved = sessionStorage.getItem("floor") ?? FLOORS[0].id;

  for (const f of FLOORS) {
    const wrap = document.createElement("div");
    wrap.className = "floor" + (f.id === saved ? " active" : "");
    wrap.dataset.floor = f.id;
    wrap.innerHTML = `<h2>${f.name}</h2>`;
    const svg = el("svg", { viewBox: `${-PAD} ${-PAD} ${W + 2 * PAD} ${H + 2 * PAD}`, role: "img", "aria-label": f.name }, wrap);
    host.appendChild(wrap);

    const tab = document.createElement("button");
    tab.textContent = f.name;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(f.id === saved));
    tab.onclick = () => showFloor(f.id);
    tabs.appendChild(tab);

    rc = rough.svg(svg); seedN = 1;
    const ink = el("g", { class: "inkg" }, svg);
    for (const wl of f.walls) {
      const [x, y, w, h] = wl.rect;
      sketch(ink, "rectangle", [x, y, w, h], { strokeWidth: 2.5, fill: INK, fillStyle: "hachure", hachureGap: 11, hachureAngle: 45, fillWeight: 2, roughness: 2 });
    }

    const rooms = {};
    const glowLayer = el("g", {}, svg); // glows under the ink
    for (const r of f.rooms) {
      const [x, y, w, h] = r.rect;
      const g = el("g", { class: "room", "data-room": r.id }, ink);
      el("rect", { x: x + 6, y: y + 6, width: w - 12, height: h - 12, class: "room-shape" }, g);
      sketch(g, "rectangle", [x + 6, y + 6, w - 12, h - 12], { strokeWidth: 3.2, roughness: 2.4 });
      if (r.stairs) {
        for (let yy = y + 30; yy < y + h - 10; yy += 28) sketch(g, "line", [x + 14, yy, x + w - 14, yy], { stroke: PLAIN ? cssVar("--stair", "#9aaaa2") : "#7a5a3a", strokeWidth: 2.2, roughness: 1.2 });
      }
      const [lx, ly] = r.label;
      const rot = r.vertical ? `rotate(-90 ${lx} ${ly})` : PLAIN ? "" : `rotate(${((lx * 7 + ly) % 5) - 2} ${lx} ${ly})`;
      const label = el("text", { x: lx, y: ly, class: "room-label" + (r.short || r.vertical || w < 240 ? " small" : ""), transform: rot, "data-fit": String((r.vertical ? h : w) - 28) }, g);
      label.textContent = w < 240 && r.short ? r.short : r.name;
      g.addEventListener("click", () => openSheet(f, r));
      rooms[r.id] = g;
    }

    // outer walls: a heavy wobbly stroke drawn twice, like a quill going over it again
    sketch(ink, "rectangle", [-8, -8, W + 16, H + 16], { strokeWidth: 9, roughness: 1.3, bowing: 2, disableMultiStroke: true });
    sketch(ink, "rectangle", [-8, -8, W + 16, H + 16], { strokeWidth: 3, roughness: 2.2, bowing: 3 });
    sketch(ink, "rectangle", [4, 4, W - 8, H - 8], { strokeWidth: 1.6, roughness: 1.8, stroke: PLAIN ? cssVar("--ink-soft", "#5d6f66") : "#6b4a2e" });
    // what lies beyond the walls
    const out = el("g", { class: "beyond" }, svg);
    el("text", { x: W / 2, y: -42 }, out).textContent = "~ zahrada ~";
    el("text", { x: W / 2, y: H + 58 }, out).textContent = "~ ulice ~";
    el("text", { x: -40, y: H / 2, transform: `rotate(-90 -40 ${H / 2})` }, out).textContent = "~ u sousedů ~";

    const lamps = {};
    for (const r of f.rooms) for (const l of r.lights || []) {
      const g = el("g", { class: "lamp", "data-id": l.id }, svg);
      el("circle", { cx: l.x, cy: l.y, r: 190, class: "glow" }, glowLayer).dataset.lamp = l.id;
      const sp = el("g", { class: "sparkles" }, g);
      for (const [dx, dy, sc] of [[-34, -26, 1], [30, -34, .7], [36, 22, .85], [-28, 30, .6]]) {
        el("path", { d: "M0 -10 Q1.5 -1.5 10 0 Q1.5 1.5 0 10 Q-1.5 1.5 -10 0 Q-1.5 -1.5 0 -10Z", transform: `translate(${l.x + dx} ${l.y + dy}) scale(${sc})` }, sp);
      }
      el("circle", { cx: l.x, cy: l.y, r: 13, class: "lamp-icon" }, g);
      el("path", { d: `M${l.x - 9} ${l.y - 9}L${l.x + 9} ${l.y + 9}M${l.x + 9} ${l.y - 9}L${l.x - 9} ${l.y + 9}`, class: "lamp-x" }, g);
      const hit = el("circle", { cx: l.x, cy: l.y, r: 42, class: "lamp-hit" }, g);
      el("title", {}, hit).textContent = l.id;
      hit.addEventListener("click", (e) => { e.stopPropagation(); call("light", "toggle", l.id); }); // tap = switch; details in the room card
      lamps[l.id] = g;
    }

    const openings = el("g", {}, svg);
    for (const wnd of f.windows) {
      const y = wnd.wall === "garden" ? -8 : H + 8;
      const g = el("g", { class: "window" }, openings);
      el("rect", { x: wnd.x1, y: y - 10, width: wnd.x2 - wnd.x1, height: 20 }, g);
      el("line", { x1: wnd.x1, y1: y - 7, x2: wnd.x2, y2: y - 7 }, g);
      el("line", { x1: wnd.x1, y1: y + 7, x2: wnd.x2, y2: y + 7 }, g);
      el("line", { x1: wnd.x1, y1: y, x2: wnd.x2, y2: y, class: "blind" }, g);
    }
    const doors = {};
    for (const d of f.doors) {
      const y = d.wall === "garden" ? -8 : H + 8;
      el("rect", { x: d.x1, y: y - 12, width: d.x2 - d.x1, height: 24, class: "door-gap" }, openings);
      if (d.kind === "garage") {
        doors.garage = el("line", { x1: d.x1, y1: y, x2: d.x2, y2: y, class: "door-garage" }, openings);
        doors.garageLabel = el("text", { x: (d.x1 + d.x2) / 2, y: y - 30, class: "door-label" }, openings);
      } else {
        const dw = d.x2 - d.x1;
        sketch(openings, "arc", [d.x2, y, dw * 2, dw * 2, Math.PI, Math.PI * 1.5, false], { strokeWidth: 2, strokeLineDash: [6, 7], roughness: 1 });
        sketch(openings, "line", [d.x2, y, d.x2, y - dw], { strokeWidth: 3.5 });
      }
    }

    const dyn = el("g", {}, svg); // people, robots, bubbles
    floorEls[f.id] = { svg, rooms, lamps, doors, dyn, wrap };
  }
  requestAnimationFrame(() => layoutFloors());
}

function showFloor(id) {
  requestAnimationFrame(() => requestAnimationFrame(unclutter));
  sessionStorage.setItem("floor", id);
  document.querySelectorAll(".floor").forEach((n) => n.classList.toggle("active", n.dataset.floor === id));
  document.querySelectorAll("#tabs button").forEach((b, i) => b.setAttribute("aria-selected", String(FLOORS[i].id === id)));
}

// swipe between floors on the phone
let touchX = null;
document.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
document.addEventListener("touchend", (e) => {
  if (touchX == null || !$("#sheet").hidden) return;
  const dx = e.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) < 80 || window.innerWidth > 820) return;
  const cur = FLOORS.findIndex((f) => f.id === (sessionStorage.getItem("floor") ?? FLOORS[0].id));
  const next = Math.max(0, Math.min(FLOORS.length - 1, cur + (dx < 0 ? 1 : -1)));
  showFloor(FLOORS[next].id);
});

// ---------- live rendering ----------
function roomOf(predicate) {
  for (const f of FLOORS) for (const r of f.rooms) if (predicate(r)) return { f, r };
  return null;
}

const IDLE = new Set(["off", "unavailable", "unknown", "standby"]);

// Roborock: which floor comes from the map it has loaded, the room from its "current room" sensor.
const norm = (t) => (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const ROBO_STATE = { charging: "nabíjí se", cleaning: "uklízí", returning_home: "vrací se do doku", idle: "stojí",
  paused: "pauza", error: "chyba", spot_cleaning: "uklízí místo", segment_cleaning: "uklízí místnosti",
  zoned_cleaning: "uklízí zónu", charging_complete: "nabito", emptying_the_bin: "vysypává prach",
  washing_the_mop: "pere mop", going_to_wash_the_mop: "jede prát mop", charger_disconnected: "mimo dok",
  manual_mode: "ruční režim", starting: "startuje", charging_problem: "problém s nabíjením" };
function robotWhere() {
  const floor = norm(S(ROBOT.map)).startsWith("priz") ? "prizemi" : "patro";
  const f = FLOORS.find((x) => x.id === floor);
  const want = norm(S(ROBOT.room));
  const r = f.rooms.find((x) => want && [x.robot, x.name, ...(x.areas || [])].some((n) => norm(n) === want))
    ?? f.rooms.find((x) => x.id === ROBOT.home[floor]);
  return { f, r };
}
const DOCKED = new Set(["charging", "charging_complete", "emptying_the_bin", "washing_the_mop", "going_to_wash_the_mop", "charging_problem"]);
function robotDocked() { return S(ROBOT.vacuum) === "docked" || DOCKED.has(S(ROBOT.status)); }
function robotBusy() { return ["cleaning", "returning"].includes(S(ROBOT.vacuum)); }
function robot() {
  dock();
  rover();
  if (!known(ROBOT.vacuum)) return;
  const err = S(ROBOT.error) && !["none", "unknown"].includes(S(ROBOT.error));
  let pos;
  if (robotDocked()) pos = el("g", { transform: `translate(${DOCK.x + 46} ${DOCK.y})` }, floorEls[DOCK.floor].dyn);
  else {
    const { f, r } = robotWhere();
    const [x, y, w, h] = r.rect;
    pos = el("g", { transform: `translate(${x + w / 2} ${y + h - 70})` }, floorEls[f.id].dyn);
  }
  const g = el("g", { class: "robot" + (robotBusy() ? " busy" : "") + (err ? " err" : "") }, pos);
  el("circle", { r: 30, class: "body" }, g);
  el("path", { d: "M -24 -17 A 30 30 0 0 1 24 -17", class: "bumper" }, g);
  el("circle", { r: 9, cy: 4, class: "lidar" }, g);
  el("circle", { r: 34, class: "dust" }, g);
  el("circle", { r: 46, class: "hit" }, g); // easier to tap
  el("title", {}, g).textContent = "Roborock: " + roboText();
  g.addEventListener("click", (e) => { e.stopPropagation(); openRobot(); });
}
// ETA Rover: no room sensor, it only ever cleans Předsíň. At the dock unless it is cleaning or going home.
function rover() {
  const i = INFO.rover;
  const g0 = floorEls[ROVER_DOCK.floor].dyn;
  const d = el("g", { class: "dock", transform: `translate(${ROVER_DOCK.x} ${ROVER_DOCK.y})` }, g0);
  el("rect", { x: -24, y: -14, width: 48, height: 22, rx: 5, class: "dock-body" }, d);
  if (!known(i.vacuum)) return;
  const s = S(i.vacuum);
  const busy = ["cleaning", "returning"].includes(s);
  const err = on(i.problem) || s === "error";
  const room = FLOORS.find((f) => f.id === ROVER_DOCK.floor).rooms.find((r) => r.id === ROVER_DOCK.room);
  const [x, y, w, h] = room.rect;
  const pos = el("g", { transform: busy ? `translate(${x + w / 2 - 40} ${y + h / 2})` : `translate(${ROVER_DOCK.x} ${ROVER_DOCK.y + 34})` }, g0);
  const g = el("g", { class: "robot rover" + (busy ? " busy" : "") + (err ? " err" : "") }, pos);
  el("circle", { r: 22, class: "body" }, g);
  el("path", { d: "M -17 -12 A 22 22 0 0 1 17 -12", class: "bumper" }, g);
  el("circle", { r: 5, cy: 3, class: "lidar" }, g);
  el("circle", { r: 26, class: "dust" }, g);
  el("circle", { r: 40, class: "hit" }, g);
  el("title", {}, g).textContent = "ETA Rover: " + (VACUUM[s] ?? s);
  const open = (e) => { e.stopPropagation(); const r = roomOf((x) => x.id === ROVER_DOCK.room); openSheet(r.f, r.r); };
  g.addEventListener("click", open); d.addEventListener("click", open);
}

function dockProblems() {
  const p = [];
  const e = S(DOCK.status.error);
  if (e && !["ok", "unknown"].includes(e)) p.push(e.replaceAll("_", " "));
  if (on(DOCK.status.cleanWater) || on(DOCK.status.waterLow)) p.push("dolij čistou vodu");
  if (on(DOCK.status.dirtyWater)) p.push("vylij špinavou vodu");
  return p;
}
function dock() {
  const bad = dockProblems().length > 0;
  const g = el("g", { class: "dock" + (bad ? " err" : ""), transform: `translate(${DOCK.x} ${DOCK.y})` }, floorEls[DOCK.floor].dyn);
  el("rect", { x: -26, y: -34, width: 30, height: 68, rx: 6, class: "dock-body" }, g);
  el("path", { d: "M4 -22 L14 -22 M4 22 L14 22", class: "dock-pins" }, g);
  if (on(DOCK.status.drying)) el("path", { d: "M-16 -44 q4 -8 0 -16 M-6 -44 q4 -8 0 -16", class: "dock-steam" }, g);
  el("rect", { x: -40, y: -50, width: 60, height: 100, class: "hit" }, g);
  el("title", {}, g).textContent = "Dok Roborocku" + (bad ? ": " + dockProblems().join(", ") : "");
  g.addEventListener("click", (e) => { e.stopPropagation(); openRobot(); });
}
function roboText() {
  const s = S(ROBOT.status);
  return ROBO_STATE[s] ?? (VACUUM[S(ROBOT.vacuum)] ?? s ?? "?");
}
// colour presets for colour bulbs: [name, "r,g,b"]
const SWATCHES = [["červená", "255,40,20"], ["oranžová", "255,120,0"], ["žlutá", "255,210,40"], ["zelená", "40,200,60"],
  ["tyrkysová", "0,200,200"], ["modrá", "30,80,255"], ["fialová", "150,50,255"], ["růžová", "255,60,160"]];
const toHex = (rgb) => "#" + (Array.isArray(rgb) ? rgb : [255, 200, 120]).map((v) => Number(v).toString(16).padStart(2, "0")).join("");

// rooms picked for a multi-room clean (HA area ids), all on one floor
let agenda = [], done = {}, dismissed = {};
let mapView = null; // which Roborock map the card shows; null = the one it has loaded
const picked = new Set();
let pickedFloor = null;
function pickedRooms() {
  const out = new Set();
  for (const f of FLOORS) for (const r of f.rooms) if ((r.areas || []).some((a) => picked.has(a))) out.add(r.id);
  return out;
}

// one card per thing on the map: a lamp, the TV, the tree, the robot
let openWhat = null; // { kind, id, f, r }
function openThing(kind, id, f, r, refresh = false) {
  if (kind === "robot") return openRobot(refresh);
  if (kind === "agenda") return openAgenda();
  openRoom = null; openWhat = { kind, id, f, r };
  if (refresh && ["range", "select-one"].includes(document.activeElement?.type)) return;
  const row = (n, v) => `<div class="row"><span class="name">${n}</span><span class="val">${v}</span></div>`;
  const back = f && r ? `<button class="btn wide ghost" data-act="room" data-floor="${f.id}" data-room="${r.id}">Celá místnost: ${esc(r.name)}</button>` : "";
  let html = "";
  if (kind === "light") {
    const s = st[id], a = s?.a ?? {};
    const modes = a.supported_color_modes ?? [];
    html += `<h3>${esc(name(id))}</h3><p class="sub">${r ? esc(r.name) + " · " : ""}${known(id) ? (on(id) ? "svítí" : "zhasnuto") : "nedostupné (vypnuté vypínačem?)"}</p>`;
    html += `<div class="row"><span class="name">Světlo</span><button class="toggle" data-act="light" data-id="${id}" aria-pressed="${on(id)}" aria-label="Přepnout"></button></div>`;
    if (on(id) && modes.some((m) => m !== "onoff")) {
      const pct = a.brightness ? Math.round((a.brightness / 255) * 100) : 0;
      html += `<div class="dim"><span>Jas</span><input type="range" min="1" max="100" value="${pct}" data-id="${id}" aria-label="Jas"></div>`;
    }
    if (on(id) && modes.includes("color_temp") || (on(id) && a.min_color_temp_kelvin && modes.some((m) => ["xy", "hs", "rgb"].includes(m)))) {
      const lo = a.min_color_temp_kelvin ?? 2700, hi = a.max_color_temp_kelvin ?? 6500, k = a.color_temp_kelvin ?? lo;
      html += `<div class="dim"><span>Teplota</span><input type="range" class="kelvin" min="${lo}" max="${hi}" step="50" value="${k}" data-id="${id}" data-kind="kelvin" aria-label="Teplota barvy"></div>
        <div class="row"><span class="btns" style="flex:1">
          <button class="btn sm" style="flex:1" data-act="kelvin" data-id="${id}" data-k="${lo}">teplá</button>
          <button class="btn sm" style="flex:1" data-act="kelvin" data-id="${id}" data-k="${Math.round((lo + hi) / 2)}">neutrální</button>
          <button class="btn sm" style="flex:1" data-act="kelvin" data-id="${id}" data-k="${hi}">studená</button></span></div>`;
    }
  } else if (kind === "tv") {
    const s = S(id), a = A(id);
    const isOn = known(id) && !IDLE.has(s);
    const scr = FLOORS.flatMap((fl) => fl.rooms.flatMap((rm) => rm.screens ?? [])).find((x) => x.entity === id);
    const tvName = scr?.name ?? "Televize";
    html += `<h3>${esc(tvName)}</h3><p class="sub">${r ? esc(r.name) : "Obývák"} · ${isOn ? (s === "paused" ? "pauza" : s === "playing" ? "hraje" : "zapnutá") : "vypnutá"}</p>`;
    if (isOn) {
      if (a.source) html += row("Zdroj", esc(a.source));
      if (a.media_title) html += row("Běží", esc(a.media_title));
      if (a.volume_level != null) html += row("Hlasitost", `${Math.round(a.volume_level * 100)} %${a.is_volume_muted ? " · ztlumeno" : ""}`);
      html += `<div class="row"><span class="btns" style="flex:1">
        <button class="btn" style="flex:1" data-act="tv" data-id="${id}" data-svc="media_play_pause">${s === "playing" ? "Pauza" : "Přehrát"}</button>
        <button class="btn" data-act="tv" data-id="${id}" data-svc="volume_down" aria-label="Tišeji">−</button>
        <button class="btn" data-act="tv" data-id="${id}" data-svc="volume_up" aria-label="Hlasitěji">+</button>
        <button class="btn" data-act="tv" data-id="${id}" data-svc="volume_mute" data-mute="${!a.is_volume_muted}">${a.is_volume_muted ? "Zvuk" : "Ztlumit"}</button></span></div>
        <button class="btn wide" data-act="tv" data-id="${id}" data-svc="turn_off">Vypnout</button>`;
    } else html += `<button class="btn wide" data-act="tv" data-id="${id}" data-svc="turn_on">Zapnout</button>`;
  } else if (kind === "tree") {
    const t = INFO.tree;
    html += `<h3>Stromeček</h3><p class="sub">Obývák · ${on(t.switch) ? "svítí" : "nesvítí"}</p>`;
    html += `<div class="row"><span class="name">Stromeček</span><button class="toggle" data-act="switch" data-id="${t.switch}" aria-pressed="${on(t.switch)}" aria-label="Přepnout"></button></div>`;
    if (known(t.power)) html += row("Právě teď", `${S(t.power)} W`);
    if (known(t.today)) html += row("Dnes", `${Number(S(t.today)).toFixed(2)} kWh`);
    if (known(t.month)) html += row("Tento měsíc", `${Number(S(t.month)).toFixed(2)} kWh`);
  }
  $("#sheet-body").innerHTML = html + back;
  $("#sheet").hidden = false;
}
function openRobot(refresh = false) {
  openRoom = null; openWhat = { kind: "robot" };
  const { f, r } = robotWhere();
  const err = S(ROBOT.error), dockErr = S(ROBOT.dockError);
  const busy = robotBusy();
  const row = (n, v) => `<div class="row"><span class="name">${n}</span><span class="val">${v}</span></div>`;
  const where = robotDocked() ? "v doku · Obývák, Přízemí" : `${esc(r.name)}, ${f.name}`;
  let html = `<h3>Roborock</h3><p class="sub">${where}</p>`;
  if (err && !["none", "unknown"].includes(err)) html += `<div class="row alert">Chyba: ${esc(err.replaceAll("_", " "))}</div>`;
  if (dockErr && !["ok", "unknown"].includes(dockErr)) html += `<div class="row alert">Dok: ${esc(dockErr.replaceAll("_", " "))}</div>`;
  html += row("Stav", roboText());
  html += row("Baterie", `${S(ROBOT.battery) ?? "?"} %`);
  html += row("Mapa", esc(S(ROBOT.map) ?? "?"));
  if (busy) html += row("Průběh", `${S(ROBOT.progress) ?? "?"} % · ${S(ROBOT.area) ?? "?"} m²`);
  else if (known(ROBOT.lastEnd)) html += row("Naposledy uklízel", new Date(S(ROBOT.lastEnd)).toLocaleString("cs", { weekday: "short", hour: "2-digit", minute: "2-digit" }) + ` · ${S(ROBOT.area) ?? "?"} m²`);
  html += `<div class="row"><span class="btns" style="flex:1">
    <button class="btn" style="flex:1" data-act="vac" data-svc="${busy ? "pause" : "start"}">${busy ? "Pauza" : "Uklidit"}</button>
    <button class="btn" style="flex:1" data-act="vac" data-svc="return_to_base">Domů do doku</button></span></div>`;
  html += `<div class="row"><span class="btns" style="flex:1">${DOCK.buttons.map(([id, label]) =>
    `<button class="btn" style="flex:1" data-act="press" data-id="${id}">${label}</button>`).join("")}</span></div>`;

  // its own map of the floor it is on (or the one picked)
  const mapFloor = mapView ?? (norm(S(ROBOT.map)).startsWith("priz") ? "prizemi" : "patro");
  if (known(ROBOT.maps[mapFloor])) {
    html += `<div class="robo-map"><img src="${BASE}/api/robot-map?floor=${mapFloor}&v=${encodeURIComponent(S(ROBOT.maps[mapFloor]))}" alt="Mapa Roborocku" loading="lazy">
      <span class="btns">${FLOORS.map((fl) => `<button class="btn sm${fl.id === mapFloor ? " on" : ""}" data-act="robomap" data-floor="${fl.id}">${fl.name}</button>`).join("")}</span></div>`;
  }

  // multi-room clean: pick rooms (one floor at a time), then go
  html += `<h4>Uklidit místnosti</h4>`;
  for (const fl of FLOORS) {
    const list = ROBOT.cleanable[fl.id] ?? [];
    const rooms = fl.rooms.map((x) => [x, (x.areas || []).filter((a) => list.includes(a))]).filter(([, a]) => a.length);
    if (!rooms.length) continue;
    html += `<div class="pick-floor">${fl.name}</div><div class="chips">` + rooms.map(([x, a]) =>
      `<button class="chip" data-act="pick" data-floor="${fl.id}" data-areas="${a.join(",")}" aria-pressed="${a.every((y) => picked.has(y))}">${esc(x.name)}</button>`).join("") + `</div>`;
  }
  html += `<button class="btn wide" data-act="clean-picked" ${picked.size ? "" : "disabled"}>Uklidit vybrané${picked.size ? ` (${[...pickedRooms()].length})` : ""}</button>`;

  html += `<h4>Dok</h4>`;
  for (const p of dockProblems()) html += `<div class="row alert">${esc(p)}</div>`;
  if (on(DOCK.status.drying)) html += row("Mop schne", `ještě ${Math.round(Number(S(DOCK.status.dryLeft) ?? 0) * 60)} min`);
  for (const [id, label] of DOCK.switches) {
    html += `<div class="row"><span class="name">${label}</span><button class="toggle" data-act="switch" data-id="${id}" aria-pressed="${on(id)}" aria-label="${label}"></button></div>`;
  }

  html += `<h4>Nastavení</h4>`;
  const sel = (act, id, cur, opts, labels) => `<select class="pick" data-act="${act}" data-id="${id}">${opts.map((o) =>
    `<option value="${esc(o)}"${o === cur ? " selected" : ""}>${esc(labels[o] ?? o)}</option>`).join("")}</select>`;
  const fans = A(ROBOT.vacuum).fan_speed_list ?? [];
  if (fans.length) html += `<div class="row"><span class="name">Sání</span>${sel("fan", ROBOT.vacuum, A(ROBOT.vacuum).fan_speed, fans, DOCK.fan)}</div>`;
  for (const [id, label, labels] of DOCK.selects) {
    if (!known(id)) continue;
    html += `<div class="row"><span class="name">${label}</span>${sel("select", id, S(id), A(id).options ?? [], labels)}</div>`;
  }
  if (refresh && document.activeElement?.tagName === "SELECT") return; // don't rebuild under an open dropdown
  $("#sheet-body").innerHTML = html;
  $("#sheet").hidden = false;
}

// ---------- wide screens: a side column with the calendar and the assistant; floors pulled together ----------
const WIDE = matchMedia("(min-width: 1180px)");
let lastAgenda = "";
function renderSide() {
  const side = $("#side");
  if (!side) return;
  if (!WIDE.matches) return;
  const html = TODAY ? todayHtml(TODAY) : agendaHtml();
  if (html !== lastAgenda) { lastAgenda = html; $("#side-cal").innerHTML = html; }
}

// ---------- "Dnes": what matters now (events, packages, lunch, what's waiting, reminders, what's coming) ----------
let TODAY = null;
async function loadToday() {
  try { const r = await fetch(BASE + "/api/today"); if (r.ok) { TODAY = await r.json(); lastAgenda = ""; renderSide(); calFab(); if (openWhat?.kind === "agenda") $("#sheet-body").innerHTML = todayHtml(TODAY); } } catch {}
}
setInterval(loadToday, 5 * 60e3);
setTimeout(loadToday, 1500);
const dayWord = (d) => d === "today" ? "dnes" : d === "tomorrow" ? "zítra" : d ? new Date(d + "T12:00").toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric" }) : "";
const inDays = (d) => { const n = Math.round((new Date(d + "T12:00") - new Date(dayKey(new Date()) + "T12:00")) / 864e5); return n <= 0 ? "dnes" : n === 1 ? "zítra" : `za ${n} dní`; };
function todayHtml(t) {
  const sec = (title, rows) => rows.length ? `<h4>${title}</h4>${rows.join("")}` : "";
  const row = (name, val = "", extra = "") => `<div class="row"><span class="name">${name}</span><span class="val">${val}</span></div>${extra}`;
  const heading = t.evening ? "Dnes večer a zítra" : "Dnes";
  let html = `<h3>${heading}</h3><p class="sub">${new Date().toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" })}</p>`;
  if (t.away) html += `<div class="away-on"><span>🧳 Režim pryč${t.away.since ? ` od ${esc(new Date(t.away.since).toLocaleDateString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric" }))}` : ""}</span><button type="button" class="link-btn" data-away="off">Jsme doma</button></div>`;
  if (t.summary) html += `<p class="today-sum">${esc(t.summary)}</p>`;
  const evToday = t.events.filter((e) => e.day === "today"), evTomorrow = t.events.filter((e) => e.day === "tomorrow");
  const span = (e) => e.until ? `do ${esc(dayWord(e.until))}` : e.allDay ? "celý den" : esc(e.time);
  html += sec("Program", evToday.map((e) => row(esc(e.title), span(e))));
  if (t.evening) html += sec("Zítra", evTomorrow.map((e) => row(esc(e.title), span(e))));
  html += sec("Čeká", t.notices.map((n) => row(`<i class="dot" style="background:rgb(${(n.color ?? [128, 128, 128]).join(",")})"></i>${esc(n.name)}`, "", n.message ? `<div class="row-sub">${esc(n.message)}</div>` : "")));
  html += sec("Balíky", t.packages.map((p) => row(`📦 ${esc(p.shop ?? "Balík")}`,
    p.status === "ready_for_pickup" ? `k vyzvednutí${p.until ? ` do ${esc(dayWord(p.until))}` : ""}` : p.when ? `${esc(dayWord(p.when))}` : "na cestě",
    `<div class="row-sub">${p.status === "ready_for_pickup" && p.place ? `📍 ${esc(p.place)} · ` : ""}<button type="button" class="link-btn" data-picked="${esc(p.key)}">Už ho máme</button></div>`)));
  if (t.lunch) html += sec(`Oběd ve škole${t.lunch.who ? ` (${esc(t.lunch.who)})` : ""}${t.lunch.day !== "today" ? `, ${esc(dayWord(t.lunch.day))}` : ""}`, t.lunch.meals.map((m) => row(esc(m.name), m.ordered ? "objednáno" : esc(m.type))));
  if (t.school) {
    const s = t.school, rows = [
      ...s.messages.map((m) => row(`✉️ ${esc(m.title)}`, "nová zpráva", `<div class="row-sub">${esc(m.from)}</div>`)),
      ...s.homework.map((x) => row(`📝 ${esc(x.task)}`, x.due ? (x.due === dayKey(new Date(Date.now() + 864e5)) ? "na zítra" : `do ${esc(dayWord(x.due))}`) : "", x.subject ? `<div class="row-sub">${esc(x.subject)}</div>` : "")),
      ...s.payments.map((p) => row(`💳 ${esc(p.title)}`, `${Number(p.amount).toLocaleString("cs-CZ")} Kč`, p.due ? `<div class="row-sub">splatnost ${esc(dayWord(p.due))}</div>` : "")),
      ...s.special.map((l) => row(`🎒 ${esc(l.subject || l.note || l.kind)}`, `${esc(dayWord(l.day))} ${esc(l.time)}`, `<div class="row-sub">${esc(l.kind)}${l.note && l.note !== l.subject ? ` · ${esc(l.note)}` : ""}</div>`)),
    ];
    html += sec(`Škola${s.who ? ` (${esc(s.who)})` : ""}`, rows);
  }
  if (t.chores) html += sec(`Povinnosti${t.chores.day === "tomorrow" ? " zítra" : ""} <span class="sub">(${esc(t.chores.week)} týden)</span>`, t.chores.people.map((p) => row(esc(p.person), "", `<div class="row-sub">${esc(p.chores.join(", "))}</div>`)));
  html += sec("Připomínky", t.reminders.map((r) => row(esc(r.text), esc(r.time))));
  html += sec("Brzy", t.soon.map((e) => row(`${e.kind === "birthdays" ? "🎂 " : e.kind === "school" ? "🎒 " : e.kind === "events" ? "🗓️ " : "✦ "}${esc(e.title)}`, inDays(e.day),
    e.until ? `<div class="row-sub">${esc(dayWord(e.day))} – ${esc(dayWord(e.until))}</div>` : "")));
  if (t.broken?.length) html += sec("Homelab", t.broken.map((b) => row(`⚠️ ${esc(b.name)}`, "", `<div class="row-sub">${esc(b.detail)}</div>`)));
  if (!t.events.length && !t.packages.length && !t.notices.length && !t.reminders.length && !t.lunch && !t.school) html += `<p class="sub">Nic zvláštního, klidný den.</p>`;
  if (t.awayAvailable && !t.away) html += `<p class="away-off"><button type="button" class="link-btn" data-away="on">🧳 Jedeme pryč</button></p>`;
  return html;
}
/** The button's label: the most important thing right now */
function todayHeadline(t) {
  if (!t) return null;
  const pick = t.packages.find((p) => p.status === "ready_for_pickup");
  if (pick) return `📦 ${pick.shop ?? "balík"} k vyzvednutí`;
  if (t.notices.length) return t.notices[0].name;
  const ev = t.events.find((e) => e.day === "today") ?? (t.evening ? t.events[0] : null);
  if (ev) return `${ev.time ? ev.time + " " : ""}${ev.title}`;
  if (t.packages.some((p) => p.when === "today")) return "📦 dnes přijde balík";
  return null;
}
function layoutFloors() {
  const floors = [...document.querySelectorAll("#floors .floor svg")];
  floors.forEach((svg, i) => svg.setAttribute("preserveAspectRatio",
    WIDE.matches || matchMedia("(min-width: 821px)").matches ? (floors.length === 2 ? (i === 0 ? "xMaxYMid meet" : "xMinYMid meet") : "xMidYMid meet") : "xMidYMid meet"));
  // each floor's heading spans exactly its drawing, so it sits centred above it
  requestAnimationFrame(() => {
    for (const f of document.querySelectorAll("#floors .floor")) {
      const svg = f.querySelector("svg"), h2 = f.querySelector("h2");
      if (!svg || !h2) continue;
      const vb = svg.viewBox.baseVal, r = svg.getBoundingClientRect();
      if (!r.width || !vb?.height) continue;
      h2.style.width = `${Math.min(r.width, r.height * (vb.width / vb.height))}px`;
      h2.style.textAlign = "center";
    }
    unclutter();
  });
  document.dispatchEvent(new Event("td-layout"));
}
addEventListener("resize", layoutFloors);
WIDE.addEventListener("change", () => { lastAgenda = ""; layoutFloors(); renderSide(); });

function render() {
  renderSide();
  // lamps and lit rooms
  for (const f of FLOORS) {
    const fe = floorEls[f.id];
    for (const r of f.rooms) {
      const anyOn = (r.lights || []).some((l) => on(l.id));
      fe.rooms[r.id].classList.toggle("lit", anyOn);
      for (const l of r.lights || []) fe.lamps[l.id].classList.toggle("on", on(l.id));
    }
    fe.svg.querySelectorAll(".glow").forEach((g) => { g.style.opacity = on(g.dataset.lamp) ? 1 : 0; });
  }

  // garage door
  const gd = floorEls.prizemi.doors;
  if (gd.garage) {
    const s = S(INFO.garage.cover);
    const open = s && s !== "closed";
    gd.garage.classList.toggle("open", !!open);
    gd.garageLabel.textContent = open ? (COVER[s] ?? s) : "";
  }

  // the moving layer (robots, seals, bubbles, tree, TV) is rebuilt only when what it shows changes:
  // rebuilding it on every sensor update swallowed taps (the element vanished between press and release)
  const k = dynKey();
  if (k !== lastDynKey) {
    lastDynKey = k;
    for (const f of FLOORS) floorEls[f.id].dyn.innerHTML = "";
    drawDyn();
  }
  setNight();

  renderStatus();
  renderPeople();
  if (openRoom) openSheet(openRoom.f, openRoom.r, true);
  else if (openWhat && !$("#sheet").hidden) openThing(openWhat.kind, openWhat.id, openWhat.f, openWhat.r, true);
}

let lastDynKey = null;
function dynKey() {
  const ids = [...Object.values(ROBOT).filter((v) => typeof v === "string"), ...Object.values(DOCK.status), ...Object.values(INFO.rover),
    INFO.washer.state, INFO.dryer.state, INFO.dishwasher.state, INFO.washer.phase, INFO.dryer.phase, INFO.hob.state, INFO.hob.power, INFO.tree.switch, INFO.tv?.state, ...FLOORS.flatMap((f) => f.rooms.flatMap((r) => (r.screens ?? []).map((x) => x.entity)))];
  return JSON.stringify([ids.map((id) => S(id)), done, dismissed, layoutKey.length, Math.floor(Date.now() / 60000)]);
}
function drawDyn() {
  robot();

  // machines doing something
  const dynG = floorEls.prizemi.dyn;
  // finished: dishwasher says "finished", washer/dryer stay "run"/"active" with the phase "finish" until the door opens
  const finishedAt = (k) => {
    const i = INFO[k];
    const e = k === "dishwasher" ? st[i.state] : st[i.phase];
    const isDone = k === "dishwasher" ? e?.s === "finished" : e?.s === "finish";
    if (isDone) return Date.parse(e.lc);
    return done[k] ?? null; // a run that ended without the finish phase (server noticed run → stop)
  };
  const showDone = (k) => { const t = finishedAt(k); return t && Date.now() - t < 2 * 3600e3 && !((dismissed[k] ?? 0) > t); };
  const running = (k) => RUN.has(S(INFO[k].state)) && !showDone(k) && !stale(INFO[k]);
  if (running("washer") || running("dryer")) bubbles(dynG, 60, 900);
  if (running("dishwasher")) bubbles(dynG, 805, 640);
  // just finished: a flashing seal for 2 hours, until it starts again, or until someone taps it
  const laundry = ["washer", "dryer"].filter(showDone);
  if (laundry.length) doneSeal(dynG, 130, 880, laundry.length === 2 ? "hotovo ×2" : "hotovo", laundry);
  if (showDone("dishwasher")) doneSeal(dynG, 760, 640, "hotovo", ["dishwasher"]);
  if (on(INFO.hob.power) && running("hob")) steam(dynG, 810, 380);
  tree(dynG, 62, 78, on("switch.obyvak_stromecek"));
  // screens placed in the house plan (rooms[].screens)
  for (const f of FLOORS) for (const r of f.rooms) for (const sc of r.screens ?? [])
    tv(floorEls[f.id].dyn, sc.x, sc.y, known(sc.entity) && !IDLE.has(S(sc.entity)), { entity: sc.entity, name: sc.name, room: r.id, rot: sc.rot, scale: sc.scale });

}

// night from the sun's own timestamps, so it flips right at the sunset time shown in the status line
function setNight() {
  const sun = st["sun.sun"];
  let night = sun?.s === "below_horizon";
  if (sun?.s === "above_horizon" && sun.a?.next_setting && Date.now() >= Date.parse(sun.a.next_setting)) night = true;
  document.body.classList.toggle("night", night);
}
setInterval(setNight, 15000);

function doneSeal(parent, x, y, text, machines) {
  const g = el("g", { class: "seal", transform: `translate(${x} ${y})` }, parent);
  el("title", {}, g).textContent = "Hotovo – klepnutím schováš";
  g.addEventListener("click", (e) => {
    e.stopPropagation();
    g.remove();
    for (const k of machines) fetch(`/api/dismiss?machine=${k}`, { method: "POST" }).catch(() => {});
  });
  el("circle", { r: 26 }, g);
  el("circle", { r: 48, class: "hit" }, g);
  const t = el("text", { y: 9 }, g); t.textContent = "✓";
  const l = el("text", { y: 50, class: "seal-label" }, g); l.textContent = text;
}
function bubbles(parent, x, y) {
  const g = el("g", { class: "bubbles", transform: `translate(${x} ${y})` }, parent);
  el("circle", { cx: 0, cy: 0, r: 7 }, g);
  el("circle", { cx: 14, cy: 4, r: 5 }, g);
  el("circle", { cx: -10, cy: 6, r: 6 }, g);
}
function steam(parent, x, y) {
  const g = el("g", { class: "steam", transform: `translate(${x} ${y})` }, parent);
  el("path", { d: "M0 0 q 10 -15 0 -30 q -10 -15 0 -30" }, g);
  el("path", { d: "M20 0 q 10 -15 0 -30 q -10 -15 0 -30" }, g);
}
/** A TV or monitor seen from above: drawn against a wall, facing into the room. opts: entity, name, room id,
 *  rot (degrees; 0 = on a left wall facing right, -90 = on a bottom wall facing up), scale */
function tv(parent, x, y, lit, opts = {}) {
  const entity = opts.entity ?? INFO.tv?.state, label = (opts.name ?? "Televize").toLowerCase(), roomId = opts.room ?? "obyvak";
  const rot = Number(opts.rot ?? 0), k = Number(opts.scale ?? 1);
  const g = el("g", { transform: `translate(${x} ${y}) rotate(${rot})`, class: "tv" + (lit ? " lit" : "") }, parent);
  const body = el("g", { transform: `scale(${k})` }, g); // the screen scales; its label stays readable
  if (lit) el("ellipse", { cx: 80, cy: 0, rx: 130, ry: 150, class: "tv-glow" }, body);
  el("rect", { x: 0, y: -85, width: 24, height: 170, rx: 4, class: "tv-body" }, body);
  el("rect", { x: 24, y: -76, width: 5, height: 152, class: "tv-screen" }, body);
  el("rect", { x: -10, y: -95, width: 80, height: 190, class: "hit" }, body);
  // the label reads along the screen: upright for a screen on a side wall, level for one on a top or bottom wall
  const lx = 29 * k + 19, lrot = rot === 0 ? -90 : -rot;
  const t = el("text", { x: lx, y: 0, class: "tv-label", transform: `rotate(${lrot} ${lx} 0)` }, g);
  t.textContent = lit ? `${label} ✦` : label;
  el("title", {}, g).textContent = lit ? `${opts.name ?? "Televize"} běží` : (opts.name ?? "Televize");
  g.addEventListener("click", (e) => { e.stopPropagation(); const o = roomOf((x) => x.id === roomId); openThing("tv", entity, o?.f, o?.r); });
}
function tree(parent, x, y, lit) {
  const g = el("g", { transform: `translate(${x} ${y})`, class: "xmas" + (lit ? " lit" : "") }, parent);
  if (lit) el("circle", { r: 75, class: "tree-glow" }, g);
  el("path", { d: "M0 -50 L22 -10 L10 -10 L28 22 L-28 22 L-10 -10 L-22 -10 Z", fill: "#3f6b3a", stroke: "#3b2414", "stroke-width": 3 }, g);
  for (const [cx, cy, c] of [[-8, -14, "#e8a92c"], [10, 4, "#8e1f1a"], [-14, 12, "#8e1f1a"], [4, -30, "#e8a92c"]]) {
    el("circle", { cx, cy, r: 4, fill: c }, g);
  }
  el("title", {}, g).textContent = lit ? "Stromeček svítí" : "Stromeček nesvítí";
  el("circle", { r: 50, class: "hit" }, g);
  g.addEventListener("click", (e) => { e.stopPropagation(); const o = roomOf((x) => x.id === "obyvak"); openThing("tree", INFO.tree.switch, o?.f, o?.r); });
}

function renderStatus() {
  const w = st["weather.forecast_home"];
  const parts = [];
  parts.push(`<span><b id="clock">${new Date().toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}</b></span>`);
  if (w) parts.push(`<span>${WEATHER[w.s] ?? w.s}, <b>${Math.round(w.a.temperature)} °C</b></span>`);
  const sun = st["sun.sun"];
  if (sun?.a?.next_setting && sun.s === "above_horizon" && Date.now() < Date.parse(sun.a.next_setting)) parts.push(`<span>slunce zapadá v <b>${fmtTime(sun.a.next_setting)}</b></span>`);
  else if (sun?.a?.next_rising) parts.push(`<span>slunce vyjde v <b>${fmtTime(sun.a.next_rising)}</b></span>`);
  if (parts.length && /slunce/.test(parts.at(-1))) parts[parts.length - 1] = parts.at(-1).replace("<span>", '<span class="sun">');
  const lit = new Set(FLOORS.flatMap((f) => f.rooms.flatMap((r) => r.lights || [])).map((l) => l.id).filter(on)).size; // stairs lights are drawn on both floors
  parts.push(`<span>svítí <b>${lit}</b> ${lit === 1 ? "světlo" : lit >= 2 && lit <= 4 ? "světla" : "světel"}</span>`);
  if (known(INFO.garage.cover)) parts.push(`<span>garáž <b>${COVER[S(INFO.garage.cover)] ?? S(INFO.garage.cover)}</b></span>`);
  const next = agendaNow();
  parts.push(`<button class="cal" id="cal-open" title="Kalendář">📜 ${next ? esc(next) : "kalendář"}</button>`);
  $("#status").innerHTML = parts.join("");
  calFab(next);
}
function calFab(next) {
  let fab = document.getElementById("cal-fab");
  if (!fab) { fab = document.createElement("button"); fab.id = "cal-fab"; fab.className = "cal-fab"; fab.type = "button"; fab.onclick = openAgenda; document.body.append(fab); }
  const label = todayHeadline(TODAY) ?? next ?? null;
  fab.innerHTML = `<span aria-hidden="true">☀️</span><span>${label ? esc(label) : "Dnes"}</span>`;
  fab.setAttribute("aria-label", `Dnes${label ? `: ${label}` : ""}`);
}

// ---------- calendar note ----------
const dayKey = (d) => d.toLocaleDateString("sv"); // YYYY-MM-DD in local time
function evDay(e) { return e.allDay ? e.start : dayKey(new Date(e.start)); }
function agendaNow() {
  const today = dayKey(new Date());
  const now = Date.now();
  const t = agenda.filter((e) => (e.kind === "events" || e.kind === "birthdays") && evDay(e) === today && (e.allDay || Date.parse(e.end) > now));
  if (!t.length) return null;
  const e = t[0];
  return (e.allDay ? "" : fmtTime(e.start) + " ") + e.summary + (t.length > 1 ? ` +${t.length - 1}` : "");
}
function openAgenda() {
  openRoom = null; openWhat = { kind: "agenda" };
  $("#sheet-body").innerHTML = TODAY ? todayHtml(TODAY) : agendaHtml();
  $("#sheet").hidden = false;
}
function agendaHtml() {
  const today = new Date(), tomorrow = new Date(Date.now() + 864e5);
  const fmtDay = (k) => new Date(k + "T12:00").toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
  const daysTo = (k) => Math.round((new Date(k + "T00:00") - new Date(dayKey(today) + "T00:00")) / 864e5);
  const item = (e) => `<div class="row"><span class="name">${esc(e.summary)}</span><span class="val">${e.allDay ? "celý den" : fmtTime(e.start)}</span></div>`;
  let html = `<h3>Kalendář</h3><p class="sub">${fmtDay(dayKey(today))}</p>`;
  for (const [label, k] of [["Dnes", dayKey(today)], ["Zítra", dayKey(tomorrow)]]) {
    const evs = agenda.filter((e) => e.kind === "events" && evDay(e) === k);
    html += `<h4>${label}</h4>` + (evs.length ? evs.map(item).join("") : `<div class="row muted">nic v plánu</div>`);
  }
  const bdays = agenda.filter((e) => e.kind === "birthdays");
  if (bdays.length) html += `<h4>Narozeniny</h4>` + bdays.map((e) => `<div class="row"><span class="name">🎂 ${esc(e.summary)}</span><span class="val">${daysTo(evDay(e)) === 0 ? "dnes!" : fmtDay(evDay(e))}</span></div>`).join("");
  const soon = agenda.filter((e) => e.kind === "holidays" || e.kind === "school");
  if (soon.length) html += `<h4>Brzy</h4>` + soon.map((e) => { const n = daysTo(evDay(e));
    return `<div class="row"><span class="name">${e.kind === "school" ? "🎒 " : "✦ "}${esc(e.summary)}</span><span class="val">${n <= 0 ? "teď" : n === 1 ? "zítra" : `za ${n} dní`}</span></div>`; }).join("");
  return html;
}
$("#status").addEventListener("click", (e) => { if (e.target.closest("#cal-open")) openAgenda(); });
// "Už ho máme": mark a package picked up, from the today panel (side box or sheet)
// away mode: "Jedeme pryč" / "Jsme doma"
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-away]");
  if (!b) return;
  const on = b.dataset.away === "on";
  if (on && !confirm("Zapnout režim pryč? Vypne stromeček a další věci a upozornění nebude Echo hlásit.")) return;
  b.disabled = true; const label = b.textContent; b.textContent = "…";
  const r = await fetch(BASE + "/api/away", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on }) }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (r?.ok) { toast(on ? "Režim pryč zapnutý. Šťastnou cestu!" : "Vítejte doma, vše je zpátky."); if (d.failed?.length) toast(`Nepovedlo se: ${d.failed.join(", ")}`); loadToday(); }
  else { b.disabled = false; b.textContent = label; toast(r?.status === 403 ? "Na tohle nemáš oprávnění." : d.error || "Nepovedlo se."); }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-picked]");
  if (!b) return;
  b.disabled = true; b.textContent = "…";
  const r = await fetch(BASE + "/api/package-picked-up", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: b.dataset.picked }) }).catch(() => null);
  if (r?.ok) { toast("Balík odškrtnutý ✓"); loadToday(); } else { b.disabled = false; b.textContent = "Už ho máme"; toast(r?.status === 403 ? "Na tohle nemáš oprávnění." : "Nepovedlo se."); }
});
calFab(null);

function renderPeople() {
  const extra = unplaced.length ? `<span class="muted" title="${esc(unplaced.join(", "))}">${unplaced.length} ${unplaced.length === 1 ? "věc" : unplaced.length < 5 ? "věci" : "věcí"} z HA bez místnosti na mapě</span>` : "";
  $("#people").innerHTML = PEOPLE.map((p) => {
    const s = S(p.id);
    const where = s === "home" ? "doma" : s === "not_home" ? "mimo hrad" : !s || s === "unknown" ? "neznámo kde" : s;
    return `<span><b>${esc(p.name)}</b> – ${esc(where)}</span>`;
  }).join("") + extra;
}

// ---------- room sheet ----------
function openSheet(f, r, refresh = false) {
  openRoom = { f, r }; openWhat = null;
  const body = $("#sheet-body");
  const focused = refresh && ["range", "select-one", "color"].includes(document.activeElement?.type) ? document.activeElement.dataset.id : null;
  if (focused) return; // don't rebuild while dragging a slider
  let html = `<h3>${esc(r.name)}</h3><p class="sub">${f.name}</p>`;

  // lights and sockets: a grid of tiles, tap to toggle
  const tiles = [...(r.lights || []).map((l) => ["light", l.id]), ...(r.switches || []).map((id) => ["switch", id])];
  if (tiles.length) {
    html += `<h4>Světla</h4><div class="chips">` + tiles.map(([act, id]) =>
      `<button class="chip" data-act="${act}" data-id="${id}" aria-pressed="${on(id)}">${act === "switch" ? "✦" : "☀"} ${esc(name(id))}${known(id) ? "" : ' <span class="muted">(nedostupné)</span>'}</button>`).join("") + `</div>`;
    // every light that is on: brightness and colour temperature
    for (const l of r.lights || []) {
      const a = st[l.id]?.a ?? {};
      const modes = a.supported_color_modes ?? [];
      if (!on(l.id) || !modes.some((m) => m !== "onoff")) continue;
      const pct = a.brightness ? Math.round((a.brightness / 255) * 100) : 0;
      const ct = a.min_color_temp_kelvin && modes.some((m) => ["color_temp", "xy", "hs", "rgb"].includes(m));
      const lo = a.min_color_temp_kelvin ?? 2700, hi = a.max_color_temp_kelvin ?? 6500;
      html += `<div class="light-ctl"><div class="lc-name">${esc(name(l.id))}</div>
        <label class="dim"><span>☀ jas</span><input type="range" min="1" max="100" value="${pct}" data-id="${l.id}" aria-label="Jas"></label>
        ${ct ? `<label class="dim"><span>🕯 teplota</span><input type="range" class="kelvin" min="${lo}" max="${hi}" step="50" value="${a.color_temp_kelvin ?? lo}" data-id="${l.id}" data-kind="kelvin" aria-label="Teplota barvy"></label>` : ""}
        ${modes.some((m) => ["xy", "hs", "rgb", "rgbw", "rgbww"].includes(m)) ? `<div class="swatches"><span>🎨 barva</span>${SWATCHES.map(([n, c]) =>
          `<button class="sw" style="background:rgb(${c})" data-act="rgb" data-id="${l.id}" data-rgb="${c}" aria-label="${n}" title="${n}"></button>`).join("")}
          <input type="color" class="sw-pick" data-id="${l.id}" data-kind="rgb" value="${toHex(a.rgb_color)}" aria-label="Vlastní barva"></div>` : ""}</div>`;
    }
    if ((r.lights || []).filter((l) => on(l.id)).length > 1) html += `<button class="btn wide" data-act="all-off">Zhasnout vše</button>`;
  }

  if (r.covers?.length) {
    html += `<h4>Žaluzie</h4><div class="covers">`;
    for (const c of r.covers) {
      const short = r.covers.length > 1 ? name(c).replace(/^.*?(\d+)$/, "Žaluzie $1") : "Žaluzie";
      html += `<div class="cover"><span>${esc(short)}</span><span class="btns">
        <button class="btn sm" data-act="cover" data-svc="open_cover" data-id="${c}" aria-label="Nahoru">▲</button>
        <button class="btn sm" data-act="cover" data-svc="stop_cover" data-id="${c}" aria-label="Stop">■</button>
        <button class="btn sm" data-act="cover" data-svc="close_cover" data-id="${c}" aria-label="Dolů">▼</button>
        <button class="btn sm vent" data-act="vent" data-id="${c}" aria-label="Větrání" title="Větrání: dolů, lamely na 75 %">≋</button></span></div>`;
    }
    html += `</div>`;
  }

  // screens in this room: a row each, tap opens its card
  const screenRows = (r.screens ?? []).map((sc) => { const v = S(sc.entity), a = A(sc.entity), isOn = known(sc.entity) && !IDLE.has(v);
    return `<div class="row clickable" data-act="screen" data-id="${esc(sc.entity)}" data-floor="${f.id}" data-room="${r.id}"><span class="name">${esc(sc.name ?? name(sc.entity))}</span><span class="val">${isOn ? (v === "paused" ? "pauza" : "zapnutá") + (a.source ? ` · ${esc(a.source)}` : "") : "vypnutá"}</span></div>`; }).join("");
  const facts = screenRows + (r.info || []).map(infoBlock).join("");
  if (facts) html += `<div class="facts">${facts}</div>`;
  body.innerHTML = html;
  if (!refresh) $("#sheet").hidden = false;
}

/** A machine that says it's running, but should have finished hours ago: its integration stopped sending updates */
function stale(i) {
  if (!i?.end || !known(i.end) || !(RUN.has(S(i.state)) || S(i.state) === "pause")) return false;
  const end = Date.parse(S(i.end));
  return !isNaN(end) && Date.now() - end > 2 * 3600e3;
}
function machine(i) {
  const s = S(i.state);
  if (!known(i.state)) return `<div class="row"><span class="name">${i.name}</span><span class="muted">nedostupné</span></div>`;
  if (stale(i)) return `<div class="row" style="flex-wrap:wrap"><span class="name">${i.name}</span><span class="muted">stav neznámý</span><span class="muted" style="flex-basis:100%">Hlásí „běží“, ale měla skončit ${esc(new Date(S(i.end)).toLocaleString("cs-CZ", { weekday: "short", hour: "2-digit", minute: "2-digit" }))}; data se neaktualizují.</span></div>`;
  const finished = i.phase && S(i.phase) === "finish";
  const running = (RUN.has(s) || s === "pause") && !finished;
  const label = finished ? "hotovo ✓" : (MACHINE[s] ?? HC[s] ?? s) + (i.phase && PHASE[S(i.phase)] ? ` – ${PHASE[S(i.phase)]}` : "");
  let html = `<div class="row" style="flex-wrap:wrap"><span class="name">${i.name}</span><span class="val">${esc(label)}</span>`;
  if (running && i.progress && known(i.progress)) html += `<div class="bar"><i style="width:${Number(S(i.progress))}%"></i></div>`;
  if (running && i.end && known(i.end)) html += `<span class="muted" style="flex-basis:100%">hotovo v ${fmtTime(S(i.end))}</span>`;
  return html + `</div>`;
}

function infoBlock(key) {
  const i = INFO[key];
  switch (key) {
    case "washer": case "dryer": case "dishwasher": case "hob":
      return (key === "washer" || key === "dishwasher" ? `<h4>Spotřebiče</h4>` : "") + machine(i);
    case "fridge": {
      const open = on(i.fridgeDoor) || on(i.freezerDoor);
      return `<div class="row"><span class="name">Lednice</span><span class="val">${S(i.fridge) ?? "?"} °C · mrazák ${S(i.freezer) ?? "?"} °C</span></div>` +
        (open ? `<div class="row alert">Dvířka ${on(i.fridgeDoor) ? "lednice" : "mrazáku"} jsou otevřená!</div>` : "");
    }
    case "tv":
      const s = S(i.state), a = A(i.state);
      const tvOn = known(i.state) && !IDLE.has(s);
      const what = tvOn && a.source ? ` · ${esc(a.source)}` : "";
      return `<div class="row"><span class="name">Televize</span><span class="val">${tvOn ? (s === "paused" ? "pauza" : "zapnutá") + what : "vypnutá"}</span></div>`;
    case "garage": {
      const s = S(i.cover);
      return `<h4>Vrata</h4><div class="row"><span class="name">Garážová vrata</span><span class="val">${COVER[s] ?? s ?? "?"}</span></div>
        <div class="row"><span class="btns" style="flex:1">
          <button class="btn" style="flex:1" data-act="garage" data-svc="open_cover">Otevřít</button>
          <button class="btn" data-act="garage" data-svc="stop_cover">■</button>
          <button class="btn" style="flex:1" data-act="garage" data-svc="close_cover">Zavřít</button></span></div>
        <div class="row"><span class="name">Světlo na pohonu</span><button class="toggle" data-act="switch" data-id="${i.light}" aria-pressed="${on(i.light)}"></button></div>`;
    }
    case "rover": {
      const s = S(i.vacuum);
      const busy = ["cleaning", "returning"].includes(s);
      const mopLabels = { off: "vypnuto", low: "málo", medium: "středně", high: "hodně" };
      const mop = known(i.mop) ? `<div class="row"><span class="name">Vytírání</span><select class="pick" data-act="select" data-id="${i.mop}">${(A(i.mop).options ?? []).map((o) =>
        `<option value="${esc(o)}"${o === S(i.mop) ? " selected" : ""}>${esc(mopLabels[o] ?? o)}</option>`).join("")}</select></div>` : "";
      return `<h4>Vysavač</h4><div class="row"><span class="name">ETA Rover</span><span class="val">${VACUUM[s] ?? s ?? "?"} · ${S(i.battery) ?? "?"} %</span></div>` +
        (on(i.problem) ? `<div class="row alert">Vysavač hlásí problém</div>` : "") +
        (known(i.time) ? `<div class="row"><span class="name">Poslední úklid</span><span class="val">${S(i.time)} min</span></div>` : "") + mop +
        `<div class="row"><span class="btns" style="flex:1">
          <button class="btn" style="flex:1" data-act="rover" data-svc="${busy ? "pause" : "start"}">${busy ? "Pauza" : "Uklidit"}</button>
          <button class="btn" style="flex:1" data-act="rover" data-svc="return_to_base">Domů do doku</button></span></div>`;
    }
    case "office":
      return known(i.temp) ? `<h4>Klima</h4><div class="row"><span class="name">Teplota</span><span class="val">${S(i.temp)} °C · ${S(i.humidity)} %</span></div>` : "";
  }
  return "";
}

function closeSheet() { $("#sheet").hidden = true; openRoom = null; openWhat = null; mapView = null; }
$("#sheet-close").onclick = closeSheet;
$("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

$("#sheet-body").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const { act, id, svc } = b.dataset;
  if (act === "light") call("light", "toggle", id);
  else if (act === "switch") call("switch", "toggle", id);
  else if (act === "cover") call("cover", svc, id);
  else if (act === "vent") call("script", "zaluzie_preset_dolu", id, { tilt: 75 });
  else if (act === "tv") call("media_player", svc, b.dataset.id || INFO.tv?.state, svc === "volume_mute" ? { is_volume_muted: b.dataset.mute === "true" } : undefined);
  else if (act === "kelvin") call("light", "turn_on", id, { color_temp_kelvin: Number(b.dataset.k) });
  else if (act === "rgb") call("light", "turn_on", id, { rgb_color: b.dataset.rgb.split(",").map(Number) });
  else if (act === "room") { const o = roomOf((x) => x.id === b.dataset.room); if (o) openSheet(o.f, o.r); }
  else if (act === "all-off") call("light", "turn_off", openRoom.r.lights.map((l) => l.id).filter(on));
  else if (act === "vac") call("vacuum", svc, ROBOT.vacuum);
  else if (act === "press") call("button", "press", id);
  else if (act === "robomap") { mapView = b.dataset.floor; openRobot(true); }
  else if (act === "pick") {
    const areas = b.dataset.areas.split(",");
    if (pickedFloor !== b.dataset.floor) { picked.clear(); pickedFloor = b.dataset.floor; }
    const all = areas.every((a) => picked.has(a));
    for (const a of areas) all ? picked.delete(a) : picked.add(a);
    openRobot(true);
  }
  else if (act === "clean-picked" && picked.size) {
    call("vacuum", "clean_area", ROBOT.vacuum, { cleaning_area_id: [...picked] });
    toast(`Roborock jde uklízet: ${[...pickedRooms()].map((id) => roomOf((r) => r.id === id).r.name).join(", ")}`);
    picked.clear(); pickedFloor = null; openRobot(true);
  }
  else if (act === "rover") call("vacuum", svc, INFO.rover.vacuum);
  else if (act === "screen") { const o = roomOf((x) => x.id === b.dataset.room); openThing("tv", id, o?.f, o?.r); }
  else if (act === "garage") {
    if (svc !== "stop_cover" && !confirm(svc === "open_cover" ? "Otevřít garáž?" : "Zavřít garáž?")) return;
    call("cover", svc, INFO.garage.cover);
  }
});
$("#sheet-body").addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.act === "select") return call("select", "select_option", t.dataset.id, { option: t.value });
  if (t.dataset.act === "fan") return call("vacuum", "set_fan_speed", t.dataset.id, { fan_speed: t.value });
  if (t.dataset.kind === "rgb") return call("light", "turn_on", t.dataset.id, { rgb_color: [1, 3, 5].map((i) => parseInt(t.value.slice(i, i + 2), 16)) });
  if (e.target.type === "range") call("light", "turn_on", e.target.dataset.id,
    e.target.dataset.kind === "kelvin" ? { color_temp_kelvin: Number(e.target.value) } : { brightness_pct: Number(e.target.value) });
});

// ---------- connection ----------
function connect() {
  const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + BASE + "/ws");
  const conn = $("#conn");
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "snapshot") {
      // new deploy: this page still runs the old code, so load the new one
      if (m.version && window.__ver && m.version !== window.__ver) { location.reload(); return; }
      window.__ver = m.version;
      agenda = m.agenda ?? []; done = m.done ?? {}; dismissed = m.dismissed ?? {};
      for (const k of Object.keys(st)) delete st[k];
      Object.assign(st, m.states);
      if (m.layout && JSON.stringify(m.layout) !== layoutKey) {
        layoutKey = JSON.stringify(m.layout);
        FLOORS = m.layout;
        buildFloors();
      }
      unplaced = m.unplaced ?? [];
    } else if (m.type === "agenda") {
      agenda = m.agenda;
      loadToday();
    } else if (m.type === "done") {
      done = m.done; dismissed = m.dismissed ?? dismissed;
      if (m.machine) toast(`${INFO[m.machine].name}: hotovo ✓`);
    } else if (m.type === "state") {
      if (m.st) st[m.id] = m.st; else delete st[m.id];
    }
    if ("ha" in m) {
      conn.textContent = m.ha ? "" : "Home Assistant mlčí…";
      conn.className = "conn" + (m.ha ? "" : " off");
    }
    scheduleRender();
  };
  ws.onclose = () => {
    conn.textContent = "spojení přerušeno, zkouším znovu…";
    conn.className = "conn off";
    setTimeout(connect, 2500);
  };
}
let raf = 0;
function scheduleRender() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }
setInterval(() => { const c = $("#clock"); if (c) c.textContent = new Date().toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }); }, 15000);

buildFloors();
fetch(BASE + "/api/me").then((r) => r.json()).then((m) => { me = m; }).catch(() => {});
connect();
// draw the map in ink on load
document.querySelectorAll(".floor svg").forEach((s) => s.classList.add("reveal"));


// ---------- room names that fit their rooms ----------
function fitLabels() {
  for (const t of document.querySelectorAll("text.room-label[data-fit]")) {
    t.style.fontSize = "";
    const max = Number(t.dataset.fit), len = t.getComputedTextLength();
    if (len > max && len > 0) t.style.fontSize = `${Math.max(11, parseFloat(getComputedStyle(t).fontSize) * (max / len))}px`;
  }
  unclutter();
}
/** Room names step away from lamps and from each other: try small shifts along the label until nothing overlaps */
function unclutter() {
  const hit = (a, b, pad = 2) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
  for (const svg of document.querySelectorAll("#floors svg")) {
    if (!svg.getBoundingClientRect().width) continue; // hidden floor (phones): done when shown
    const k = svg.getScreenCTM()?.a || 1;
    const lamps = [...svg.querySelectorAll(".lamp-icon")].map((c) => c.getBoundingClientRect());
    const placed = [];
    for (const t of svg.querySelectorAll("text.room-label")) {
      if (t.dataset.rot === undefined) t.dataset.rot = t.getAttribute("transform") ?? "";
      t.setAttribute("transform", t.dataset.rot);
      const vertical = /rotate\(-90/.test(t.dataset.rot);
      const base = t.getBoundingClientRect();
      const room = t.closest("g")?.querySelector(".room-shape")?.getBoundingClientRect();
      const inside = (r) => !room || (r.left >= room.left + 2 && r.right <= room.right - 2 && r.top >= room.top + 2 && r.bottom <= room.bottom - 2);
      const clear = (r) => inside(r) && !lamps.some((l) => hit(r, l)) && !placed.some((p) => hit(r, p));
      let best = 0;
      if (!(!lamps.some((l) => hit(base, l)) && !placed.some((p) => hit(base, p)))) {
        for (const d of [14, -14, 24, -24, 34, -34, 46, -46, 60, -60]) {
          const px = d * k;
          const r = vertical ? { left: base.left + px, right: base.right + px, top: base.top, bottom: base.bottom } : { left: base.left, right: base.right, top: base.top + px, bottom: base.bottom + px };
          if (clear(r)) { best = d; break; }
        }
      }
      if (best) t.setAttribute("transform", `${vertical ? `translate(${best} 0)` : `translate(0 ${best})`} ${t.dataset.rot}`.trim());
      placed.push(t.getBoundingClientRect());
    }
  }
}
addEventListener("resize", () => requestAnimationFrame(unclutter));
new MutationObserver(() => requestAnimationFrame(fitLabels)).observe(document.getElementById("floors"), { childList: true, subtree: false });
document.fonts?.ready.then(fitLabels);

// ---------- the assistant: ask by text or voice, with the open room as context ----------
(() => {
  const btn = document.createElement("button");
  btn.className = "ask-fab"; btn.type = "button"; btn.setAttribute("aria-label", "Napsat Tomu druhému");
  btn.innerHTML = '<span class="ask-ring" aria-hidden="true"></span><span>Ten druhý</span>';
  const panel = document.createElement("section");
  panel.className = "ask-panel parchment"; panel.hidden = true; panel.setAttribute("aria-label", "Ten druhý");
  panel.innerHTML = `<header><b>Ten druhý</b><span class="ask-room"></span><button type="button" class="close" aria-label="Zavřít">×</button></header>
    <div class="ask-log" aria-live="polite"><p class="ask-hint">Zeptej se na cokoli v domě: „zhasni v obýváku“, „kdy dopere pračka?“, „co mám zítra?“</p></div>
    <form class="ask-form"><input type="text" name="q" placeholder="Napiš, nebo klepni na mikrofon…" autocomplete="off" aria-label="Otázka">
      <button type="button" class="ask-mic" aria-label="Mluvit">🎤</button><button type="submit" class="ask-send">Poslat</button></form>
    <label class="ask-speak"><input type="checkbox"> číst odpovědi nahlas</label>`;
  document.body.append(btn, panel);
  const dock = () => {
    const slot = document.getElementById("side-ask");
    if (WIDE.matches && slot) { slot.append(panel); panel.hidden = false; btn.hidden = true; panel.classList.add("docked"); }
    else { document.body.append(panel); panel.classList.remove("docked"); panel.hidden = true; btn.hidden = false; }
  };
  dock(); WIDE.addEventListener("change", dock);
  const log = panel.querySelector(".ask-log"), form = panel.querySelector("form"), input = form.querySelector("input"), mic = panel.querySelector(".ask-mic");
  const speak = panel.querySelector(".ask-speak input");
  try { speak.checked = localStorage.getItem("td-speak") === "1"; } catch {}
  speak.onchange = () => { try { localStorage.setItem("td-speak", speak.checked ? "1" : "0"); } catch {} };
  const openRoom = () => document.querySelector("#sheet:not([hidden]) h2, #sheet:not([hidden]) h3")?.textContent?.trim() || "";
  const add = (who, text) => { log.querySelector(".ask-hint")?.remove(); const p = document.createElement("p"); p.className = `msg ${who}`; p.textContent = text; log.append(p); log.scrollTop = log.scrollHeight; return p; };
  const open = () => { panel.hidden = false; btn.hidden = true; const r = openRoom(); panel.querySelector(".ask-room").textContent = r ? `· ${r}` : ""; input.focus(); };
  new MutationObserver(() => { if (panel.classList.contains("docked")) { const r = openRoom(); panel.querySelector(".ask-room").textContent = r ? `· ${r}` : ""; } }).observe(document.getElementById("sheet"), { attributes: true, attributeFilter: ["hidden"] });
  btn.onclick = open;
  panel.querySelector(".close").onclick = () => { if (panel.classList.contains("docked")) return; panel.hidden = true; btn.hidden = false; };
  async function ask(text) {
    if (!text.trim()) return;
    add("me", text); const wait = add("bot", "…");
    try {
      const r = await fetch(BASE + "/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, room: openRoom() || undefined }) });
      const j = await r.json();
      wait.textContent = j.answer || j.error || "?";
      if (speak.checked && j.answer && "speechSynthesis" in window) { const u = new SpeechSynthesisUtterance(j.answer); u.lang = "cs-CZ"; speechSynthesis.cancel(); speechSynthesis.speak(u); }
    } catch { wait.textContent = "Nepovedlo se spojit."; }
  }
  form.onsubmit = (e) => { e.preventDefault(); const t = input.value; input.value = ""; ask(t); };
  async function toWav16k(blob) {
    const ctx = new AudioContext(); const dec = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close();
    const off = new OfflineAudioContext(1, Math.ceil(dec.duration * 16000), 16000); const src = off.createBufferSource(); src.buffer = dec; src.connect(off.destination); src.start();
    const pcm = (await off.startRendering()).getChannelData(0);
    const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf), w = (o, x) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.length * 2, true);
    pcm.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
    return new Blob([buf], { type: "audio/wav" });
  }
  // microphone: the server's speech-to-text when it has one, otherwise the browser's own recognition.
  // Every step says what's happening, so a blocked microphone is never a silent click.
  let rec = null;
  const micState = (on) => { mic.classList.toggle("rec", on); mic.setAttribute("aria-pressed", String(on)); input.placeholder = on ? "Poslouchám… klepni znovu a pošlu to" : "Napiš, nebo klepni na mikrofon…"; };
  const micError = (e) => {
    const n = e?.name ?? "";
    add("bot", n === "NotAllowedError" || n === "SecurityError" ? "Mikrofon je zakázaný. Povol ho v prohlížeči (ikona vedle adresy) a zkus to znovu."
      : n === "NotFoundError" ? "Nenašel jsem žádný mikrofon." : `Mikrofon nejde: ${e?.message ?? n ?? "neznámá chyba"}`);
  };
  mic.onclick = async () => {
    if (rec) { rec.stop(); return; }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { add("bot", "Mikrofon jde jen přes zabezpečené spojení (https)."); return; }
    // ask for the microphone first, inside the click, so the browser shows its prompt
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { micError(e); return; }
    const server = await fetch(BASE + "/api/stt").then((r) => r.ok).catch(() => false);
    if (server && window.MediaRecorder) {
      const chunks = []; rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop()); micState(false); const type = rec.mimeType; rec = null;
        const wait = add("bot", "Přepisuju…");
        const wav = await toWav16k(new Blob(chunks, { type })).catch(() => null);
        if (!wav) { wait.textContent = "Nahrávka se nepovedla."; return; }
        const r = await fetch(BASE + "/api/stt", { method: "POST", headers: { "content-type": "audio/wav" }, body: wav }).then((r) => r.json()).catch(() => ({}));
        wait.remove();
        if (r.text) ask(r.text); else add("bot", "Nerozuměl jsem, zkus to znovu.");
      };
      rec.start(); micState(true); setTimeout(() => rec?.state === "recording" && rec.stop(), 12000);
      return;
    }
    stream.getTracks().forEach((t) => t.stop());
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { add("bot", "Tady mikrofon neumím, napiš to prosím."); return; }
    const r = new SR(); r.lang = "cs-CZ"; micState(true);
    r.onresult = (e) => ask(e.results[0][0].transcript); r.onerror = (e) => micError({ name: e.error, message: e.error }); r.onend = () => micState(false); r.start();
  };
})();

// ---------- the menu: on the main address the map is Ten druhý's front page; admins get the rest from here ----------
const EMBED = new URLSearchParams(location.search).has("embed");
if (EMBED) document.body.classList.add("has-menu");
fetch(BASE + "/api/me").then((r) => r.json()).then((me) => {
  if (!me.admin || EMBED) return;
  if (BASE) { location.replace("/admin/#map"); return; } // admins see the map inside the app
  const MENU = [["", [["home", "Přehled"], ["try", "Vyzkoušet"], ["traces", "Aktivita"]]],
    ["Mozek", [["agents", "Agenti"], ["rules", "Pravidla"], ["personas", "Persony"]]],
    ["Schopnosti", [["tools", "Nástroje"], ["custom", "Vlastní nástroje"], ["reminders", "Připomínky"]]],
    ["Spojení", [["endpoints", "Endpointy"], ["whatsapp", "WhatsApp"]]],
    ["Dům", [["notifications", "Upozornění"], ["house", "Plán domu"]]],
    ["Systém", [["users", "Lidé a klíče"], ["modules", "Moduly"], ["profile", "Profil"], ["docs", "Dokumentace"]]]];
  const btn = document.createElement("button");
  btn.className = "menu-btn"; btn.type = "button"; btn.setAttribute("aria-label", "Menu"); btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = "<span></span><span></span><span></span>";
  const nav = document.createElement("nav");
  nav.className = "drawer"; nav.hidden = true; nav.setAttribute("aria-label", "Ten druhý");
  nav.innerHTML = `<div class="drawer-head"><span class="ask-ring" aria-hidden="true"></span><b>Ten druhý</b></div>` +
    MENU.map(([g, items]) => (g ? `<div class="drawer-group">${g}</div>` : "") + items.map(([id, label]) => `<a href="/admin/#${id}">${label}</a>`).join("")).join("") +
    "";
  const shade = document.createElement("div"); shade.className = "drawer-shade"; shade.hidden = true;
  const set = (open) => { nav.hidden = !open; shade.hidden = !open; btn.setAttribute("aria-expanded", String(open)); };
  btn.onclick = () => set(nav.hidden); shade.onclick = () => set(false);
  addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
  document.body.append(btn, shade, nav);
  document.body.classList.add("has-menu");
}).catch(() => {});
