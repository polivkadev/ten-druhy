// School dashboard: Škola OnLine (timetable, homework, messages, payments, marks) and the canteen menu from
// Strava.cz (School lunch module) at a glance. Data: GET /v1/m/school-online/overview.
import { L, h, api, guard, pageHead, empty, ago, S } from "/admin/ui.js";

const loc = () => (S.LANG === "cs" ? "cs-CZ" : "en-GB");
const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
const dayName = (iso, long = false) => {
  const d = iso.slice(0, 10), today = ymd(new Date()), t = new Date(); t.setDate(t.getDate() + 1);
  if (d === today) return L("Today", "Dnes");
  if (d === ymd(t)) return L("Tomorrow", "Zítra");
  return new Date(d + "T12:00").toLocaleDateString(loc(), long ? { weekday: "long", day: "numeric", month: "numeric" } : { weekday: "short", day: "numeric", month: "numeric" });
};
const kc = (n) => `${Number(n).toLocaleString(loc())} Kč`;
const overdue = (iso) => iso && iso.slice(0, 10) < ymd(new Date());

let css = false;
function style() {
  if (css) return; css = true;
  document.head.append(h("style", {}, `
.school { display: grid; gap: 22px; }
.glance { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.glance .tile { background: var(--panel); border: 1px solid var(--rule); border-radius: 10px; padding: 14px 16px; display: grid; gap: 2px; text-decoration: none; color: inherit; }
.glance .tile b { font: 800 26px/1.1 var(--display); }
.glance .tile span { color: var(--ink-2); font-size: 13.5px; }
.glance .tile.warn { border-color: color-mix(in srgb, var(--wait) 55%, var(--rule)); }
.glance .tile.warn b { color: var(--wait); }
.sgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 16px; align-items: start; }
.sgrid .panel { gap: 10px; }
.sgrid .panel > h2 { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.sgrid .panel > h2 .hint { font-family: var(--text); }
.srow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 8px 0; border-top: 1px solid var(--rule); }
.srow:first-of-type { border-top: 0; }
.srow .what { min-width: 0; overflow-wrap: anywhere; }
.srow .when { color: var(--ink-2); font-size: 13.5px; white-space: nowrap; text-align: right; }
.srow .more { grid-column: 1 / -1; color: var(--ink-2); font-size: 13.5px; }
.srow.late .when { color: var(--bad); font-weight: 600; }
.srow.special { background: color-mix(in srgb, var(--info) 7%, transparent); border-radius: 6px; padding-inline: 8px; }
.daychips { display: flex; flex-wrap: wrap; gap: 6px; }
.daychips button { font-size: 13px; padding: 4px 10px; }
.daychips button[aria-pressed="true"] { background: var(--accent-wash); border-color: var(--accent); color: var(--ink); font-weight: 600; }
.lesson { display: grid; grid-template-columns: 52px minmax(0, 1fr) auto; gap: 10px; align-items: baseline; padding: 6px 0; border-top: 1px solid var(--rule); }
.lesson:first-of-type { border-top: 0; }
.lesson .t { color: var(--ink-2); font-size: 13.5px; }
.lesson .r { color: var(--ink-3); font-size: 13px; }
.msg summary { cursor: pointer; list-style: none; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 8px 0; }
.msg summary::-webkit-details-marker { display: none; }
.msg { border-top: 1px solid var(--rule); }
.msg:first-of-type { border-top: 0; }
.msg .body { white-space: pre-line; color: var(--ink-2); font-size: 14px; padding: 0 0 12px; }
.msg.unread b::before { content: "● "; color: var(--accent); }
.avgs { display: flex; flex-wrap: wrap; gap: 6px; }
.avg { border: 1px solid var(--rule); border-radius: 999px; padding: 2px 10px; font-size: 13px; color: var(--ink-2); }
.avg b, .mk { font-family: var(--display); color: var(--ink); }
.meal.ordered { font-weight: 600; }
.meal.ordered::before { content: "✓ "; color: var(--ok); }
`));
}

const row = (what, when, more, cls) => h("div", { class: `srow${cls ? " " + cls : ""}` }, h("div", { class: "what" }, what), h("div", { class: "when" }, when ?? ""), more ? h("div", { class: "more" }, more) : null);
const panel = (title, aside, ...body) => h("section", { class: "panel" }, h("h2", {}, h("span", {}, title), aside ? h("span", { class: "hint" }, aside) : null), ...body);

function timetablePanel(days) {
  if (!days.length) return panel(L("Timetable", "Rozvrh"), null, h("p", { class: "hint" }, L("No lessons in the next week.", "Příští týden žádné hodiny.")));
  const hourNow = new Date().getHours(), today = ymd(new Date());
  let pick = days.find((d) => d.date > today || (d.date === today && hourNow < 14)) ?? days[0];
  const box = h("div", {}), chips = h("div", { class: "daychips" });
  const draw = () => {
    chips.replaceChildren(days.map((d) => h("button", { type: "button", class: "small", "aria-pressed": d === pick ? "true" : "false", onclick: () => { pick = d; draw(); } }, dayName(d.date))));
    const ls = pick.lessons;
    box.replaceChildren(
      h("p", { class: "hint" }, `${dayName(pick.date, true)} · ${ls[0].from}–${ls[ls.length - 1].to} · ${L(`${ls.length} lessons`, `${ls.length} hodin`)}`),
      ls.map((l) => h("div", { class: `lesson${l.kind ? " srow special" : ""}` }, h("span", { class: "t" }, l.from), h("span", {}, l.subject || l.note || l.kind, l.kind ? h("span", { class: "hint" }, ` · ${l.kind}${l.note && l.note !== l.subject ? `: ${l.note}` : ""}`) : null), h("span", { class: "r" }, l.room))));
  };
  draw();
  return panel(L("Timetable", "Rozvrh"), null, chips, box);
}

function lunchPanel(lunch) {
  const title = L("Lunch", "Oběd");
  if (!lunch) return panel(title, "Strava.cz", h("p", { class: "hint" }, L("Turn on the School lunch module to see the canteen's menu here.", "Zapni modul Oběd ve škole a uvidíš tu jídelníček z jídelny. "), h("a", { href: "#modules" }, L("Modules", "Moduly"))));
  if (lunch.error) return panel(title, "Strava.cz", h("p", { class: "hint" }, lunch.error));
  if (!lunch.days?.length) return panel(title, "Strava.cz", h("p", { class: "hint" }, L("No menu published for the coming days.", "Na další dny zatím není jídelníček.")));
  return panel(title, "Strava.cz", lunch.days.map((d) => row(
    h("div", {}, (d.meals.some((m) => m.ordered) ? d.meals.filter((m) => m.ordered || /pol[eé]v/i.test(m.type)) : d.meals.slice(0, 3)).map((m) => h("div", { class: `meal${m.ordered ? " ordered" : ""}` }, m.name))),
    dayName(d.date), d.meals.some((m) => m.ordered) ? null : L("Nothing ordered", "Nic objednáno"))));
}

/** Days off with the same name (Vánoční prázdniny on each weekday) → one range each */
function offRanges(off) {
  const out = [];
  for (const d of off) { const last = out.find((r) => r.title === d.title); if (last) last.to = d.date; else out.push({ title: d.title, from: d.date, to: d.date }); }
  return out;
}
/** When the next school day is: its hours if it's within two days, otherwise "back to school on …" */
function nextTile(next) {
  if (!next) return h("div", { class: "tile" }, h("b", {}, L("Day off", "Volno")), h("span", {}, L("no school in the next 3 weeks", "škola v dalších 3 týdnech není")));
  const n = Math.round((new Date(next.date + "T12:00") - new Date(ymd(new Date()) + "T12:00")) / 864e5);
  const hours = `${next.lessons[0].from}–${next.lessons[next.lessons.length - 1].to}`;
  if (n <= 1) return h("div", { class: "tile" }, h("b", {}, hours), h("span", {}, `${dayName(next.date)} ${L("at school", "ve škole")}`));
  return h("div", { class: "tile" }, h("b", {}, dayName(next.date)), h("span", {}, L(`back to school (${n} days), ${hours}`, `zase do školy (za ${n} dní), ${hours}`)));
}

export async function pageSchool(render) {
  style();
  let o;
  try { o = await api("GET", `/v1/m/school-online/overview${location.hash.includes("fresh") ? "?fresh=1" : ""}`); }
  catch (e) { return [pageHead(L("School", "Škola"), ""), empty(L(`Škola OnLine isn't available: ${e.message}`, `Škola OnLine není k dispozici: ${e.message}`), h("a", { href: "#modules", class: "button" }, L("Open Modules", "Otevřít Moduly")))]; }
  const kid = o.children?.[0];
  const who = o.who || kid?.name || "";
  // homework is done before its due day: "to do" is what's due tomorrow or later; the rest is past
  const ahead = (x) => !x.due || x.due.slice(0, 10) > ymd(new Date());
  const todo = o.homework.filter((x) => !x.done && ahead(x));
  const past = o.homework.filter((x) => !todo.includes(x));
  const unpaid = o.payments.reduce((s, p) => s + p.amount, 0);
  const week = Date.now() - 7 * 864e5;
  const recentMsgs = o.messages.filter((m) => Date.parse(m.date) > week);
  const next = o.days.find((d) => d.date > ymd(new Date()) || (d.date === ymd(new Date()) && new Date().getHours() < 12));
  const refresh = h("button", { class: "small", onclick: () => guard(async () => { await api("GET", "/v1/m/school-online/overview?fresh=1"); render(); }) }, L("Refresh", "Načíst znovu"));

  return [
    pageHead(`${L("School", "Škola")}${who ? ` · ${who}` : ""}${kid?.className ? ` (${kid.className})` : ""}`,
      L(`Škola OnLine at a glance. Updated ${ago(o.at)}.`, `Škola OnLine na jeden pohled. Aktualizováno ${ago(o.at)}.`), { actions: refresh }),
    h("div", { class: "school" },
      o.off?.length ? h("div", { class: "notice info" }, offRanges(o.off).map((r, i) => `${i ? " · " : ""}${/vánoč/i.test(r.title) ? "🎄" : "🏖️"} ${r.title}: ${dayName(r.from)}${r.to !== r.from ? ` – ${dayName(r.to)}` : ""}`)) : null,
      o.errors?.length ? h("div", { class: "notice" }, L("Some parts didn't load: ", "Něco se nenačetlo: "), o.errors.join("; ")) : null,
      h("div", { class: "glance" },
        h("a", { class: `tile${todo.length ? " warn" : ""}`, href: "#school" }, h("b", {}, todo.length), h("span", {}, L("homework to do", "úkolů k udělání"))),
        h("div", { class: `tile${unpaid ? " warn" : ""}` }, h("b", {}, unpaid ? kc(unpaid) : "0 Kč"), h("span", {}, L("to pay", "k zaplacení"))),
        h("div", { class: "tile" }, h("b", {}, recentMsgs.length), h("span", {}, L("messages this week", "zpráv za týden"))),
        nextTile(next)),
      h("div", { class: "sgrid" },
        timetablePanel(o.days.slice(0, 5)),
        panel(L("Homework", "Úkoly"), todo.length ? L(`${todo.length} to do`, `${todo.length} k udělání`) : null,
          todo.length ? todo.map((x) => row(x.task, x.due ? `${L("by", "do")} ${dayName(x.due)}` : "", x.subject || null))
            : h("p", { class: "hint" }, L("Nothing to do.", "Nic k udělání.")),
          past.length ? h("details", {}, h("summary", { class: "hint" }, L(`Past (${past.length})`, `Proběhlé (${past.length})`)),
            past.map((x) => row(h("span", { class: "hint" }, x.task), dayName(x.due), x.subject || null))) : null),
        lunchPanel(o.lunch),
        panel(L("Messages", "Zprávy"), L("last 30 days", "posledních 30 dní"),
          o.messages.length ? o.messages.map((m) => h("details", { class: `msg${m.read ? "" : " unread"}` },
            h("summary", {}, h("b", {}, m.title), h("span", { class: "when hint" }, dayName(m.date)), h("span", { class: "hint" }, m.from)),
            h("div", { class: "body" }, m.text, m.attachments?.length ? `\n📎 ${m.attachments.join(", ")}` : "")))
            : h("p", { class: "hint" }, L("No messages.", "Žádné zprávy."))),
        panel(L("Payments", "Platby"), unpaid ? kc(unpaid) : L("all paid", "vše zaplaceno"),
          o.payments.map((p) => row(p.title, kc(p.amount), `${L("due", "splatnost")} ${dayName(p.due)}`, overdue(p.due) ? "late" : null)),
          o.paid.length ? [h("p", { class: "hint" }, L("Recently paid", "Naposledy zaplaceno")), o.paid.map((p) => row(h("span", { class: "hint" }, p.title), kc(p.amount)))] : null),
        panel(L("Marks", "Hodnocení"), o.subjects?.length ? L(`${o.subjects.reduce((n, x) => n + x.count, 0)} this school year`, `${o.subjects.reduce((n, x) => n + x.count, 0)} za letošek`) : null,
          o.subjects?.length ? h("div", { class: "avgs" }, o.subjects.map((x) => h("span", { class: "avg", title: `${x.subject}: ${x.count}×` }, h("b", {}, x.average || "–"), " ", x.abbrev || x.subject))) : null,
          o.marks.length ? [h("p", { class: "hint" }, L("Last 30 days", "Posledních 30 dní")), o.marks.map((m) => row(h("span", {}, h("b", { class: "mk" }, m.mark), " ", m.theme || m.subject), dayName(m.date),
            [m.subject, m.comment ? `„${m.comment}“` : null, m.signed ? null : L("not signed yet", "ještě nepodepsáno")].filter(Boolean).join(" · ")))]
            : h("p", { class: "hint" }, L("No marks in the last 30 days.", "Za posledních 30 dní žádné hodnocení."))))),
  ];
}
