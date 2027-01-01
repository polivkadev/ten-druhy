// Ten druhý, the family web app: today, chat, and the person's devices. Works with a paired device key (phones,
// iPads, installed to the home screen) or behind the reverse-proxy login (then the API goes through /app/api).
const root = document.getElementById("root");
const tabs = document.getElementById("tabs");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let token = store.get("td.key");
let me = null;

async function api(path, opts = {}) {
  const url = token ? `/v1${path}` : `/app/api${path}`;
  const headers = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(url, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
  if (r.status === 401) { const e = new Error("unauthorized"); e.status = 401; throw e; }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status });
  return data;
}

// ---------- days ----------
const dayKey = (d) => d.toLocaleDateString("sv-SE");
function dayWord(iso) {
  if (!iso) return "";
  if (iso === "today") return "dnes";
  if (iso === "tomorrow") return "zítra";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`), t = new Date();
  const diff = Math.round((d - new Date(`${dayKey(t)}T12:00:00`)) / 864e5);
  if (diff === 0) return "dnes";
  if (diff === 1) return "zítra";
  if (diff > 1 && diff < 7) return d.toLocaleDateString("cs-CZ", { weekday: "long" });
  return d.toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });
}
const inDays = (n) => n === 0 ? "dnes" : n === 1 ? "zítra" : n < 5 ? `za ${n} dny` : `za ${n} dní`;

// ---------- today ----------
function section(title, items, cls = "") {
  if (!items.length) return "";
  return `<section class="${cls}"><h2>${title}</h2><div class="list">${items.join("")}</div></section>`;
}
const item = (what, when = "", sub = "", cls = "") =>
  `<div class="item ${cls}"><span class="what">${what}${sub ? `<span class="sub">${sub}</span>` : ""}</span>${when ? `<span class="when">${when}</span>` : ""}</div>`;

function todayHtml(t) {
  const now = new Date();
  let h = `<div class="date">${esc(now.toLocaleDateString("cs-CZ", { weekday: "long" }))}<small>${esc(now.toLocaleDateString("cs-CZ", { day: "numeric", month: "long" }))}${t.away ? " · 🧳 jsme pryč" : ""}</small></div>`;
  if (t.summary) h += `<div class="summary">${esc(t.summary)}</div>`;
  const events = t.events ?? [];
  const span = (e) => e.until ? `do ${esc(dayWord(e.until))}` : e.allDay ? "celý den" : esc(e.time ?? "");
  h += section("Čeká", (t.notices ?? []).map((n) => item(esc(n.name), "", esc(n.message ?? ""), "notice")));
  h += section("Program", events.filter((e) => e.day === "today").map((e) => item(esc(e.title), span(e))));
  h += section("Zítra", events.filter((e) => e.day === "tomorrow").map((e) => item(esc(e.title), span(e))));
  if (t.chores) {
    const mine = me?.user?.name ? t.chores.people.find((p) => p.person.toLowerCase().startsWith(me.user.name.toLowerCase().slice(0, 3))) : null;
    const people = mine ? [mine, ...t.chores.people.filter((p) => p !== mine)] : t.chores.people;
    h += section(`Povinnosti${t.chores.day === "tomorrow" ? " zítra" : ""} <span class="aside">· ${esc(t.chores.week)} týden</span>`,
      people.map((p) => item(`<strong>${esc(p.person)}${p === mine ? " (ty)" : ""}</strong>`, "", esc(p.chores.join(", ")))), "chores");
  }
  h += section("Připomínky", (t.reminders ?? []).map((r) => item(esc(r.text), esc(r.time))));
  h += section("Balíky", (t.packages ?? []).map((p) => item(`📦 ${esc(p.shop ?? "Balík")}`,
    p.status === "ready_for_pickup" ? "k vyzvednutí" : p.when ? esc(dayWord(p.when)) : "na cestě",
    p.status === "ready_for_pickup" && p.place ? `${esc(p.place)}${p.until ? `, do ${esc(dayWord(p.until))}` : ""}` : "")));
  if (t.lunch) h += section(`Oběd${t.lunch.who ? ` · ${esc(t.lunch.who)}` : ""}${t.lunch.day !== "today" ? `, ${esc(dayWord(t.lunch.day))}` : ""}`, t.lunch.meals.map((m) => item(esc(m.name), m.ordered ? "objednáno" : esc(m.type))));
  if (t.school) {
    const s = t.school;
    h += section(`Škola${s.who ? ` · ${esc(s.who)}` : ""}`, [
      ...s.messages.map((m) => item(`✉️ ${esc(m.title)}`, "zpráva", esc(m.from))),
      ...s.homework.map((x) => item(`📝 ${esc(x.task)}`, x.due ? `do ${esc(dayWord(x.due))}` : "", esc(x.subject ?? ""))),
      ...s.payments.map((p) => item(`💳 ${esc(p.title)}`, `${Number(p.amount).toLocaleString("cs-CZ")} Kč`, p.due ? `splatnost ${esc(dayWord(p.due))}` : "")),
      ...s.special.map((l) => item(`🎒 ${esc(l.subject || l.note || l.kind)}`, `${esc(dayWord(l.day))} ${esc(l.time)}`, esc(l.kind))),
    ]);
  }
  h += section("Brzy", (t.soon ?? []).map((e) => item(`${e.kind === "birthdays" ? "🎂 " : ""}${esc(e.title)}`, inDays(e.inDays))));
  if (t.broken?.length) h += section("Homelab", t.broken.map((b) => item(`⚠️ ${esc(b.name)}`, "", esc(b.detail))));
  if (!events.length && !(t.notices ?? []).length && !t.chores && !(t.reminders ?? []).length) h += `<p class="empty">Nic zvláštního, klidný den.</p>`;
  return h;
}

async function showToday() {
  root.innerHTML = `<div class="date">…</div>`;
  try { root.innerHTML = todayHtml(await api("/me/today")); }
  catch (e) { if (e.status === 401) return unpaired(); root.innerHTML = `<p class="error">Dnešek se nepodařilo načíst: ${esc(e.message)}</p>`; }
}

// ---------- chat ----------
const chat = { messages: [], busy: false };
function chatHtml() {
  const msgs = chat.messages.length ? chat.messages : [{ role: "them", text: `Ahoj${me?.user?.name ? ` ${me.user.name}` : ""}! Na co se chceš zeptat? Třeba „co mám dneska udělat?“` }];
  return `<div class="chat" aria-live="polite">${msgs.map((m) => `<div class="msg ${m.role}${m.wait ? " wait" : ""}">${esc(m.text)}</div>`).join("")}</div>
    <div class="composer"><form id="ask"><textarea id="text" rows="1" placeholder="Napiš zprávu…" aria-label="Zpráva" enterkeyhint="send"></textarea><button class="send" ${chat.busy ? "disabled" : ""}>Poslat</button></form></div>`;
}
function renderChat(keepText) {
  if (current !== "chat") return;
  const old = document.getElementById("text")?.value ?? "";
  root.innerHTML = chatHtml();
  const ta = document.getElementById("text");
  if (keepText) ta.value = old;
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight}px`; });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && matchMedia("(hover: hover)").matches) { e.preventDefault(); ask(); } });
  document.getElementById("ask").addEventListener("submit", (e) => { e.preventDefault(); ask(); });
  window.scrollTo(0, document.body.scrollHeight);
}
async function ask() {
  const ta = document.getElementById("text");
  const text = ta.value.trim();
  if (!text || chat.busy) return;
  chat.messages.push({ role: "me", text });
  chat.busy = true;
  const waiting = { role: "them", text: "…", wait: true };
  chat.messages.push(waiting);
  renderChat(false);
  try {
    const r = await api("/turn", { method: "POST", body: JSON.stringify({ text, channel: "app", wait: 30000 }) });
    Object.assign(waiting, { text: r.answer || (r.status === "pending" ? "Chvilku, odpověď přijde sem." : "…"), wait: r.status === "pending" && !r.answer });
    if (r.followUp || r.status === "pending") chat.pending = r.followUp || r.turnId;
  } catch (e) {
    Object.assign(waiting, { text: `Nepodařilo se: ${e.message}`, wait: false });
  }
  chat.busy = false;
  renderChat(false);
}
async function loadHistory() {
  try {
    const h = await api("/me/history");
    if (Array.isArray(h) && h.length) chat.messages = h.filter((m) => m.role === "user" || m.role === "assistant").map((m) => ({ role: m.role === "user" ? "me" : "them", text: m.content }));
  } catch { /* new chat */ }
}

// ---------- live events (late answers, notices) over SSE with the device key ----------
async function listen() {
  for (;;) {
    try {
      const r = await fetch(token ? "/v1/events" : "/app/api/events", { headers: token ? { authorization: `Bearer ${token}` } : {} });
      if (!r.ok || !r.body) throw new Error(String(r.status));
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = block.match(/^event: (.+)$/m)?.[1], data = block.match(/^data: (.+)$/m)?.[1];
          if (!ev || !data) continue;
          const d = JSON.parse(data);
          if (ev === "answer" && d.text) {
            const w = chat.messages.find((m) => m.wait);
            if (w) Object.assign(w, { text: d.text, wait: false }); else chat.messages.push({ role: "them", text: d.text });
            renderChat(true);
          }
          if ((ev === "notice" || ev === "today") && current === "today") showToday();
        }
      }
    } catch { /* reconnect below */ }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// ---------- me: devices, push, sign out ----------
const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
async function enablePush() {
  const reg = await navigator.serviceWorker.ready;
  if ((await Notification.requestPermission()) !== "granted") throw new Error("upozornění nejsou povolená");
  const { publicKey } = await api("/m/push/vapid");
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) });
  await api("/me/push", { method: "PUT", body: JSON.stringify({ kind: "web", token: sub.toJSON() }) });
}
async function showMe() {
  const pushable = "serviceWorker" in navigator && "PushManager" in window && !!token;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const iosBrowser = /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone;
  let devices = [];
  try { devices = await api("/me/devices"); } catch { /* proxy login: no devices */ }
  const sub = pushable ? await (await navigator.serviceWorker.ready).pushManager.getSubscription().catch(() => null) : null;
  root.innerHTML = `
    <div class="card"><h1>${esc(me?.user?.name ?? "Ty")}</h1>
      <p class="muted">${me?.device ? `Toto zařízení: ${esc(me.device)}` : "Přihlášen přes webové přihlášení"}</p></div>
    <div class="card"><h1>Upozornění</h1>
      ${iosBrowser ? `<p>Na iPhonu a iPadu fungují upozornění jen z aplikace na ploše: Sdílet → Přidat na plochu, pak ji otevři odtamtud.</p>`
        : !pushable ? `<p class="muted">Tady upozornění nejdou (potřebují spárované zařízení).</p>`
        : sub ? `<p>Zapnutá. Odpovědi a důležité zprávy přijdou sem.</p><button class="secondary" id="push-test">Poslat zkušební</button>`
        : `<p>Zapni si upozornění: odpovědi, pračka, balíky a připomínky přijdou sem místo WhatsAppu.</p><button class="primary" id="push-on">Zapnout upozornění</button>`}
      <p class="error" id="push-err"></p></div>
    ${devices.length ? `<div class="card"><h1>Moje zařízení</h1>${devices.map((d) => `<div class="row"><span>${esc(d.name)}<br><span class="muted">${esc(d.platform ?? "")}${d.push ? " · upozornění" : ""}</span></span><span class="muted">${d.lastUsed ? esc(dayWord(d.lastUsed.slice(0, 10))) : ""}</span></div>`).join("")}</div>` : ""}
    ${token ? `<div class="card"><button class="secondary" id="unpair">Odhlásit toto zařízení</button></div>` : ""}`;
  document.getElementById("push-on")?.addEventListener("click", async () => {
    try { await enablePush(); showMe(); } catch (e) { document.getElementById("push-err").textContent = e.message; }
  });
  document.getElementById("push-test")?.addEventListener("click", async () => {
    try { await api("/me/push", { method: "PUT", body: JSON.stringify({ kind: "web", token: sub.toJSON() }) }); document.getElementById("push-err").textContent = ""; alert("Zařízení je registrované. Zkušební upozornění pošle admin (Push → test)."); }
    catch (e) { document.getElementById("push-err").textContent = e.message; }
  });
  document.getElementById("unpair")?.addEventListener("click", () => { if (confirm("Odhlásit toto zařízení?")) { store.set("td.key", null); location.reload(); } });
}

// ---------- pairing ----------
function unpaired(prefill = "") {
  tabs.hidden = true;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  root.innerHTML = `<div class="card"><h1>Ten druhý</h1>
    <p>Rodinný asistent. Pro přihlášení potřebuješ kód: ukáže ho správce v administraci (Uživatelé → Spárovat zařízení).</p>
    ${ios && !standalone ? `<p><strong>Na iPhonu nejdřív:</strong></p><ol class="steps"><li>Sdílet → Přidat na plochu</li><li>Otevři Ten druhý z plochy a zadej kód tam</li></ol>` : ""}
    <form id="pair"><input class="code" id="code" maxlength="9" autocomplete="one-time-code" autocapitalize="characters" placeholder="ABCD2345" value="${esc(prefill)}" aria-label="Kód"><button class="primary">Přihlásit</button></form>
    <p class="error" id="err"></p></div>`;
  document.getElementById("pair").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = document.getElementById("code").value.trim();
    const name = ios ? (/iPad/.test(navigator.userAgent) ? "iPad" : "iPhone") : /Android/.test(navigator.userAgent) ? "Android (web)" : "Prohlížeč";
    try {
      const r = await fetch("/v1/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name, platform: ios ? "ios-web" : "web" }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "nepodařilo se");
      token = d.key; store.set("td.key", token);
      history.replaceState(null, "", "/app/");
      start();
    } catch (err) { document.getElementById("err").textContent = err.message === "that code is wrong or has expired" ? "Kód nesedí nebo už vypršel." : err.message; }
  });
}

// ---------- tabs ----------
let current = "today";
function go(tab) {
  current = tab;
  for (const b of tabs.querySelectorAll("button")) b.toggleAttribute("aria-current", b.dataset.tab === tab), b.dataset.tab === tab && b.setAttribute("aria-current", "page");
  window.scrollTo(0, 0);
  if (tab === "today") showToday();
  if (tab === "chat") renderChat(false);
  if (tab === "me") showMe();
}
tabs.addEventListener("click", (e) => { const b = e.target.closest("button[data-tab]"); if (b) go(b.dataset.tab); });
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.open) go(e.data.open); });

async function start() {
  try { me = await api("/me"); }
  catch (e) { if (e.status === 401 || e.status === 403) return unpaired(); root.innerHTML = `<p class="error">Server neodpovídá: ${esc(e.message)}</p>`; return; }
  tabs.hidden = false;
  await loadHistory();
  const want = location.hash.slice(1);
  go(["chat", "me"].includes(want) ? want : "today");
  listen();
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/app/sw.js", { scope: "/app/" }).catch(() => {});
const pairCode = location.hash.match(/pair=([A-Za-z0-9]+)/)?.[1];
if (pairCode && !token) unpaired(pairCode);
else start();
