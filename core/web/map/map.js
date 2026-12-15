// House map: view (live state, controls, ask by text or voice) and edit (plan image, rooms, devices).
const $app = document.getElementById("app");
const NS = "http://www.w3.org/2000/svg";
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
let KEY = store.get("td-map-key") || store.get("td-admin-key") || "";
let proxy = false;
let cfg = null, state = {}, floorId = null, selRoom = null, selDev = null, editing = false, tool = null, draft = [], images = {};
const T = {
  en: { ask: "Ask Ten druhý…", send: "Ask", speak: "Read answers aloud", who: "Who's asking", nobody: "someone", room: "Room", devices: "Devices", none: "Nothing on the map here.", edit: "Edit", done: "Done", save: "Save", saved: "Saved", key: "Enter the map's API key (a channel key) or an admin key.", signin: "Open the map", listening: "Listening…", thinking: "Thinking…", nostt: "Voice isn't set up on the server; type instead.", open: "Open", close: "Close", stop: "Stop", toggle: "Toggle", one: "One moment…" },
  cs: { ask: "Zeptej se…", send: "Zeptat se", speak: "Číst odpovědi nahlas", who: "Kdo se ptá", nobody: "někdo", room: "Místnost", devices: "Zařízení", none: "Tady na mapě nic není.", edit: "Upravit", done: "Hotovo", save: "Uložit", saved: "Uloženo", key: "Zadej klíč API mapy (klíč kanálu) nebo klíč správce.", signin: "Otevřít mapu", listening: "Poslouchám…", thinking: "Přemýšlím…", nostt: "Hlas na serveru není nastavený; napiš to.", open: "Otevřít", close: "Zavřít", stop: "Stop", toggle: "Přepnout", one: "Moment…" },
};
let lang = (navigator.language || "en").startsWith("cs") ? "cs" : "en";
const t = (k) => T[lang][k];
document.documentElement.lang = lang;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (k === "value") el.value = v; else if (k === "checked") el.checked = !!v; else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) { if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null) el.setAttribute(k, v); }
  for (const c of kids.flat()) if (c) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
async function api(method, path, body, raw) {
  const r = await fetch(path.replace(/^\/v1\//, "/map/api/"), { method, headers: { ...(KEY ? { authorization: `Bearer ${KEY}` } : {}), ...(raw ? { "content-type": raw } : body !== undefined ? { "content-type": "application/json" } : {}) }, body: raw ? body : body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401) { KEY = ""; proxy = false; render(); throw new Error("key"); }
  const ct = r.headers.get("content-type") || "";
  const data = ct.includes("json") ? await r.json() : await r.blob();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
const floor = () => cfg.house.floors.find((f) => f.id === floorId) ?? cfg.house.floors[0];
const glyph = { light: "✦", switch: "⏻", cover: "▤", sensor: "°", media: "♫", vacuum: "◎", climate: "♨", appliance: "▣" };
let meta = { night: false, events: [] }, confirming = null;

// ---------- drawing ----------
function centroid(poly) { const n = poly.length; return [poly.reduce((a, p) => a + p[0], 0) / n, poly.reduce((a, p) => a + p[1], 0) / n]; }
function svgPoint(svg, ev) { const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; const r = p.matrixTransform(svg.getScreenCTM().inverse()); return [Math.round(r.x), Math.round(r.y)]; }

function drawMap() {
  const f = floor();
  const svg = s("svg", { class: "map", viewBox: `0 0 ${f.width} ${f.height}`, preserveAspectRatio: "xMidYMid meet", role: "img", "aria-label": f.name });
  svg.append(s("defs", {}, s("filter", { id: "rough" }, s("feTurbulence", { type: "fractalNoise", baseFrequency: "0.03", numOctaves: "2", result: "n" }), s("feDisplacementMap", { in: "SourceGraphic", in2: "n", scale: "3" }))));
  if (images[f.id]) svg.append(s("image", { href: images[f.id], x: 0, y: 0, width: f.width, height: f.height, opacity: cfg.skin === "parchment" ? ".55" : ".9", style: cfg.skin === "parchment" ? "mix-blend-mode:multiply" : "" }));
  for (const r of f.rooms) {
    const poly = s("polygon", { class: `room${selRoom === r.id ? " sel" : ""}`, points: r.polygon.map((p) => p.join(",")).join(" "), onclick: (e) => { if (editing && tool) return; e.stopPropagation(); selRoom = r.id; selDev = null; render(); } });
    poly.append(s("title", {}, r.name));
    const [cx] = centroid(r.polygon);
    const top = Math.min(...r.polygon.map((p) => p[1]));
    svg.append(poly, s("text", { class: "room-label", x: cx, y: top + 44 }, r.name));
  }
  for (const d of f.devices) {
    const st = state[d.id] ?? {};
    const g = s("g", { class: `dev${st.on ? " on" : ""}${st.state === "unavailable" ? " unavailable" : ""}${selDev === d.id ? " sel" : ""}`, transform: `translate(${d.x},${d.y})`, tabindex: "0", role: "button", "aria-label": `${d.label || st.name || d.entity}: ${st.state ?? "?"}` },
      s("circle", { class: "halo", r: 42 }), s("circle", { class: "body", r: 20 }), s("text", {}, glyph[d.kind] ?? "•"));
    g.append(s("title", {}, `${d.label || st.name || d.entity}: ${st.state ?? "?"}${st.brightness !== undefined ? ` ${st.brightness} %` : ""}${st.temperature !== undefined ? ` · ${st.temperature}°` : ""}`));
    const activate = (e) => { e.stopPropagation(); if (editing) { selDev = d.id; selRoom = null; render(); return; } quick(d); };
    g.addEventListener("click", activate);
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") activate(e); });
    if (editing) dragDevice(svg, g, d);
    svg.append(g);
  }
  if (draft.length) svg.append(s("polyline", { class: "draft", points: draft.map((p) => p.join(",")).join(" ") }));
  svg.addEventListener("click", (e) => {
    if (!editing) { selRoom = null; selDev = null; render(); return; }
    const p = svgPoint(svg, e);
    if (tool === "room") { draft.push(p); render(); }
    if (tool === "device") { placeDevice(p); }
  });
  return svg;
}
function dragDevice(svg, g, d) {
  let moving = false;
  g.addEventListener("pointerdown", (e) => { moving = true; g.setPointerCapture(e.pointerId); e.stopPropagation(); });
  g.addEventListener("pointermove", (e) => { if (!moving) return; const [x, y] = svgPoint(svg, e); d.x = x; d.y = y; g.setAttribute("transform", `translate(${x},${y})`); });
  g.addEventListener("pointerup", () => { moving = false; });
}

// ---------- actions ----------
async function quick(d) {
  if (["sensor", "appliance", "cover", "vacuum"].includes(d.kind) || d.confirm || d.extra?.length) { selDev = d.id; selRoom = null; renderStage(); return; }
  try { await api("POST", "/v1/m/house-map/action", { device: d.id, action: "toggle" }); await refresh(); } catch (e) { say(e.message); }
}
async function act(d, action, value) {
  if (d.confirm && confirming !== `${d.id}:${action}`) { confirming = `${d.id}:${action}`; renderStage(); return; }
  confirming = null;
  try { await api("POST", "/v1/m/house-map/action", { device: d.id, action, value }); await refresh(); } catch (e) { say(e.message); }
}
async function refresh() {
  try { state = await api("GET", "/v1/m/house-map/state"); } catch {}
  try { meta = await api("GET", "/v1/m/house-map/meta"); document.documentElement.classList.toggle("night", !!meta.night); const n = document.getElementById("note"); if (n) n.textContent = noteText(); } catch {}
  renderStage();
}
const noteText = () => meta.events?.length ? `📜 ${meta.events.join(" · ")}` : "";
/** Redraws only the map and the side card (keeps what's typed in the ask box) */
function renderStage() {
  const stage = document.querySelector(".stage");
  if (!stage || !cfg) { render(); return; }
  stage.replaceChildren(h("div", { class: "paper" }, drawMap()), sidePanel() ?? "");
  loadImages();
}
const imgCache = {};
async function loadImages() {
  for (const img of document.querySelectorAll("img.devimg")) {
    const id = img.dataset.dev;
    if (!imgCache[id] || Date.now() - imgCache[id].at > 30000) {
      try { imgCache[id] = { at: Date.now(), url: URL.createObjectURL(await api("GET", `/v1/m/house-map/devices/${encodeURIComponent(id)}/image`)) }; } catch { continue; }
    }
    img.src = imgCache[id].url;
  }
}

// ---------- ask ----------
let speak = store.get("td-map-speak") === "1", who = store.get("td-map-who") || "", answerText = "";
function say(text) { answerText = text; render(); if (speak && text && "speechSynthesis" in window) { const u = new SpeechSynthesisUtterance(text); u.lang = lang === "cs" ? "cs-CZ" : "en-US"; speechSynthesis.cancel(); speechSynthesis.speak(u); } }
async function ask(text) {
  if (!text.trim()) return;
  answerText = t("thinking"); render();
  const room = floor().rooms.find((r) => r.id === selRoom);
  try {
    const r = await api("POST", "/v1/turn", { channel: cfg.channel, text, user: who || undefined, session: `map-${who || "guest"}`, context: room ? { room: room.name, area: room.area } : undefined, wait: 60000 });
    say(r.answer ?? t("one"));
    if (r.followUp) { for (let i = 0; i < 120; i++) { const x = await api("GET", `/v1/turns/${r.followUp}`); if (x.status !== "pending" && x.status !== "running") { say(x.answer ?? ""); break; } await new Promise((res) => setTimeout(res, 1000)); } }
    refresh();
  } catch (e) { say(e.message); }
}

// voice: server STT (Gemini, recorded as 16 kHz WAV) or the browser's own recognition
let recording = null;
async function toWav16k(blob) {
  const ctx = new AudioContext(); const dec = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close();
  const off = new OfflineAudioContext(1, Math.ceil(dec.duration * 16000), 16000); const src = off.createBufferSource(); src.buffer = dec; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf), w = (o, x) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
  return new Blob([buf], { type: "audio/wav" });
}
async function mic(btn) {
  if (recording) { recording.stop(); return; }
  if (!cfg.stt) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { say(t("nostt")); return; }
    const r = new SR(); r.lang = lang === "cs" ? "cs-CZ" : "en-US"; r.onresult = (e) => ask(e.results[0][0].transcript); r.onerror = () => say(t("nostt"));
    answerText = t("listening"); render(); r.start(); return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = []; const rec = new MediaRecorder(stream); recording = rec;
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((x) => x.stop()); recording = null; answerText = t("thinking"); render();
      try { const wav = await toWav16k(new Blob(chunks, { type: rec.mimeType })); const r = await api("POST", "/v1/stt", wav, "audio/wav"); if (r.text) ask(r.text); else say(lang === "cs" ? "Nerozuměl jsem." : "I didn't catch that."); } catch (e) { say(e.message); }
    };
    rec.start(); answerText = t("listening"); render();
    setTimeout(() => rec.state === "recording" && rec.stop(), 8000);
  } catch { say(t("nostt")); }
}

// ---------- editing ----------
let haList = null;
async function placeDevice(p) {
  const entity = document.getElementById("new-entity")?.value.trim();
  const kind = document.getElementById("new-kind")?.value || "light";
  if (!entity) { say(lang === "cs" ? "Nejdřív vyber entitu." : "Pick an entity first."); return; }
  const f = floor();
  f.devices.push({ id: `${kind}-${Date.now().toString(36)}`, entity, kind, x: p[0], y: p[1], label: document.getElementById("new-label")?.value.trim() || undefined });
  render();
}
function finishRoom() {
  const name = document.getElementById("room-name")?.value.trim();
  if (draft.length < 3 || !name) { say(lang === "cs" ? "Místnost potřebuje jméno a aspoň 3 body." : "A room needs a name and at least 3 points."); return; }
  floor().rooms.push({ id: name.toLowerCase().normalize("NFKD").replace(/[^\w]+/g, "_") + "_" + Date.now().toString(36).slice(-3), name, area: document.getElementById("room-area")?.value || undefined, polygon: draft });
  draft = []; tool = null; render();
}
async function save() { try { await api("PUT", "/v1/m/house-map/house", cfg.house); say(t("saved")); } catch (e) { say(e.message); } }
async function uploadPlan(file) {
  const f = floor();
  const img = new Image(); const url = URL.createObjectURL(file);
  await new Promise((res) => { img.onload = res; img.src = url; });
  f.width = img.naturalWidth || f.width; f.height = img.naturalHeight || f.height;
  await api("PUT", "/v1/m/house-map/house", cfg.house);
  await api("PUT", `/v1/m/house-map/floors/${encodeURIComponent(f.id)}/image`, file, file.type);
  images[f.id] = url; render();
}

// ---------- panels ----------
function sidePanel() {
  const f = floor();
  if (editing) {
    const sel = f.devices.find((d) => d.id === selDev), room = f.rooms.find((r) => r.id === selRoom);
    const entityInput = h("input", { id: "new-entity", list: "ents", placeholder: "light.kitchen · demo:kitchen" });
    const areas = haList?.areas ?? [];
    return h("div", { class: "card" }, h("h2", {}, t("edit")),
      h("label", {}, lang === "cs" ? "Půdorys (obrázek)" : "Floor plan (image)", h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/svg+xml", onchange: (e) => e.target.files[0] && uploadPlan(e.target.files[0]) })),
      h("div", { class: "row" },
        h("button", { class: tool === "room" ? "on" : "", onclick: () => { tool = tool === "room" ? null : "room"; draft = []; render(); } }, lang === "cs" ? "Kreslit místnost" : "Draw a room"),
        h("button", { class: tool === "device" ? "on" : "", onclick: () => { tool = tool === "device" ? null : "device"; render(); } }, lang === "cs" ? "Umístit zařízení" : "Place a device")),
      tool === "room" ? h("div", { class: "row" }, h("span", { class: "small muted" }, lang === "cs" ? `Klikej rohy (${draft.length}).` : `Click the corners (${draft.length}).`),
        h("input", { id: "room-name", placeholder: lang === "cs" ? "Jméno" : "Name" }),
        h("select", { id: "room-area" }, h("option", { value: "" }, lang === "cs" ? "(oblast v HA)" : "(HA area)"), areas.map((a) => h("option", { value: a }, a))),
        h("button", { class: "primary", onclick: finishRoom }, t("done")), h("button", { onclick: () => { draft.pop(); render(); } }, "↶")) : null,
      tool === "device" ? h("div", { class: "row" }, entityInput, h("datalist", { id: "ents" }, (haList?.entities ?? []).map((e) => h("option", { value: e.entity_id }, `${e.name}${e.area ? ` · ${e.area}` : ""}`))),
        h("select", { id: "new-kind" }, Object.keys(glyph).map((k) => h("option", { value: k }, k))), h("input", { id: "new-label", placeholder: lang === "cs" ? "Popisek (nepovinné)" : "Label (optional)" }),
        h("span", { class: "small muted" }, lang === "cs" ? "Pak klikni na mapu." : "Then click on the map.")) : null,
      sel ? h("div", { class: "row" }, h("b", {}, sel.label || sel.entity), h("button", { onclick: () => { f.devices = f.devices.filter((d) => d.id !== sel.id); selDev = null; render(); } }, lang === "cs" ? "Smazat" : "Delete")) : null,
      room ? h("div", { class: "row" }, h("b", {}, room.name), h("button", { onclick: () => { f.rooms = f.rooms.filter((r) => r.id !== room.id); selRoom = null; render(); } }, lang === "cs" ? "Smazat" : "Delete")) : null,
      h("div", { class: "row" }, h("button", { class: "primary", onclick: save }, t("save")), h("button", { onclick: () => { editing = false; tool = null; draft = []; render(); } }, t("done"))));
  }
  const dev = f.devices.find((d) => d.id === selDev);
  if (dev) {
    const st = state[dev.id] ?? {};
    const buttons = dev.kind === "cover" ? [["open", t("open")], ["stop", t("stop")], ["close", t("close")]]
      : dev.kind === "vacuum" ? [["start", lang === "cs" ? "Uklidit" : "Clean"], ["stop", t("stop")], ["home", lang === "cs" ? "Domů" : "Dock"]]
      : ["sensor", "appliance"].includes(dev.kind) ? [] : [["toggle", t("toggle")]];
    const ask = confirming?.startsWith(`${dev.id}:`) ? h("div", { class: "row" }, h("b", {}, lang === "cs" ? "Opravdu?" : "Are you sure?"),
      h("button", { class: "primary", onclick: () => act(dev, confirming.split(":")[1]) }, lang === "cs" ? "Ano" : "Yes"), h("button", { onclick: () => { confirming = null; renderStage(); } }, lang === "cs" ? "Ne" : "No")) : null;
    const slider = dev.kind === "light" && st.on ? h("label", {}, lang === "cs" ? "Jas" : "Brightness",
      h("input", { type: "range", min: 1, max: 100, value: st.brightness ?? 100, onchange: (e) => act(dev, "brightness", Number(e.target.value)) })) : null;
    return h("div", { class: "card" }, h("h2", {}, dev.label || st.name || dev.entity), h("div", { class: "muted" }, st.state ?? "?", st.brightness !== undefined ? ` · ${st.brightness} %` : "", st.temperature !== undefined ? ` · ${st.temperature}°` : "", st.unit ? ` ${st.unit}` : ""),
      (st.extras ?? []).map((x) => h("div", { class: "small" }, h("span", { class: "muted" }, `${x.name}: `), `${x.state}${x.unit ? ` ${x.unit}` : ""}`)),
      slider, h("div", { class: "row" }, buttons.map(([a, l]) => h("button", { onclick: () => act(dev, a) }, l))), ask,
      dev.image ? h("img", { class: "devimg", alt: "", "data-dev": dev.id }) : null);
  }
  const room = f.rooms.find((r) => r.id === selRoom);
  if (!room) return null;
  const inside = f.devices.filter((d) => pointIn([d.x, d.y], room.polygon));
  return h("div", { class: "card" }, h("h2", {}, room.name), room.area ? h("div", { class: "small muted" }, room.area) : null,
    h("div", { class: "small muted" }, t("devices")),
    inside.length ? inside.map((d) => { const st = state[d.id] ?? {}; return h("div", { class: "row" }, h("span", {}, glyph[d.kind] ?? "•", " ", d.label || st.name || d.entity, h("span", { class: "muted" }, ` · ${st.state ?? "?"}`)), d.kind !== "sensor" ? h("button", { onclick: () => quick(d) }, t("toggle")) : null); }) : h("div", { class: "muted" }, t("none")));
}
function pointIn([x, y], poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }

// ---------- page ----------
function render() {
  if (!KEY && !proxy) {
    const input = h("input", { type: "password", placeholder: "td_…", id: "k" });
    $app.replaceChildren(h("form", { class: "login", onsubmit: (e) => { e.preventDefault(); KEY = input.value.trim(); store.set("td-map-key", KEY); load(); } }, h("p", {}, t("key")), input, h("button", { class: "primary" }, t("signin"))));
    return;
  }
  if (!cfg) { $app.replaceChildren(h("p", { style: "padding:20px" }, "…")); return; }
  document.documentElement.dataset.skin = cfg.skin;
  const f = floor();
  const text = h("input", { type: "text", id: "ask", placeholder: t("ask"), autocomplete: "off" });
  const side = sidePanel();
  $app.replaceChildren(h("div", { class: "wrap" },
    h("header", {}, h("h1", {}, cfg.title || (lang === "cs" ? "Mapa domu" : "House map")),
      h("div", { class: "tabs" }, cfg.house.floors.map((x) => h("button", { class: x.id === f.id ? "on" : "", onclick: () => { floorId = x.id; selRoom = selDev = null; render(); } }, x.name)),
        h("button", { onclick: async () => { lang = lang === "cs" ? "en" : "cs"; document.documentElement.lang = lang; try { await api("PUT", "/v1/prefs", { lang }); } catch {} render(); } }, lang === "cs" ? "EN" : "CZ"),
        cfg.canEdit ? h("button", { onclick: async () => { editing = !editing; tool = null; draft = []; if (editing && !haList) haList = await api("GET", "/v1/m/house-map/ha").catch(() => ({ areas: [], entities: [] })); render(); } }, editing ? t("done") : t("edit")) : null)),
    h("div", { class: "stage" }, h("div", { class: "paper" }, drawMap()), side),
    h("div", { class: "ask" },
      h("div", { id: "note", class: "small muted" }, noteText()),
      answerText ? h("div", { class: "answer", "aria-live": "polite" }, answerText) : null,
      h("form", { onsubmit: (e) => { e.preventDefault(); ask(text.value); } }, text,
        h("button", { type: "button", class: `mic${recording ? " rec" : ""}`, "aria-label": "Microphone", onclick: (e) => mic(e.currentTarget) }, "🎤"),
        h("button", { class: "primary" }, t("send"))),
      h("div", { class: "small row", style: "display:flex;gap:12px;flex-wrap:wrap;align-items:center" },
        h("label", {}, h("input", { type: "checkbox", checked: speak, onchange: (e) => { speak = e.target.checked; store.set("td-map-speak", speak ? "1" : "0"); } }), " ", t("speak")),
        cfg.users.length ? h("label", {}, t("who"), " ", h("select", { onchange: (e) => { who = e.target.value; store.set("td-map-who", who); } }, h("option", { value: "" }, t("nobody")), cfg.users.map((u) => h("option", { value: u.id, selected: u.id === who }, u.name)))) : null))));
}

async function load() {
  try {
    try { const p = await api("GET", "/v1/prefs"); if (p.lang) { lang = p.lang; document.documentElement.lang = lang; } } catch {}
    cfg = await api("GET", "/v1/m/house-map/config" + location.search);
    floorId = cfg.house.floors[0]?.id ?? null;
    if (!floorId) cfg.house.floors.push({ id: "ground", name: lang === "cs" ? "Přízemí" : "Ground floor", width: 1000, height: 700, rooms: [], devices: [] }), floorId = "ground";
    for (const f of cfg.house.floors) if (f.image) { try { images[f.id] = URL.createObjectURL(await api("GET", `/v1/m/house-map/floors/${encodeURIComponent(f.id)}/image`)); } catch {} }
    await refresh();
    setInterval(() => { if (!editing) refresh(); }, 4000);
  } catch (e) { if (e.message !== "key") $app.replaceChildren(h("p", { style: "padding:20px" }, e.message)); }
}
// Signed in through the proxy (Authelia)? Then no key is needed.
(async () => {
  try { const r = await fetch("/map/api/whoami"); if (r.ok) { KEY = ""; proxy = true; } } catch {}
  render(); if (KEY || proxy) load();
})();
