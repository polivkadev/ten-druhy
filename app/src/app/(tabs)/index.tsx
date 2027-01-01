// Today: the same facts as the house map's "today" panel, as plain lists. Pull down to refresh.
import { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, session } from "../../lib/api";
import { font, useColors, type Colors } from "../../lib/theme";

type Today = {
  summary?: string; away?: { since: string | null };
  events?: { title: string; day: string; time: string | null; allDay: boolean; until?: string }[];
  notices?: { name: string; message?: string }[];
  chores?: { day: string; week: string; people: { person: string; chores: string[] }[] } | null;
  reminders?: { time: string; text: string }[];
  packages?: { shop?: string; status: string; when: string | null; place?: string }[];
  lunch?: { who: string | null; day: string; meals: { name: string; type: string; ordered: boolean }[] } | null;
  soon?: { title: string; kind: string; inDays: number }[];
  broken?: { name: string; detail: string }[];
};

const dayWord = (iso?: string | null) => {
  if (!iso) return "";
  if (iso === "today") return "dnes";
  if (iso === "tomorrow") return "zítra";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString("cs-CZ", { weekday: "long" });
};
const inDays = (n: number) => (n === 0 ? "dnes" : n === 1 ? "zítra" : n < 5 ? `za ${n} dny` : `za ${n} dní`);

function Section({ title, aside, children, c }: { title: string; aside?: string; children: React.ReactNode; c: Colors }) {
  return (
    <View style={{ marginTop: 26 }}>
      <Text style={[s.h2, { color: c.pine }]}>{title}{aside ? <Text style={{ color: c.muted, fontFamily: font.regular }}>  {aside}</Text> : null}</Text>
      <View style={[s.list, { backgroundColor: c.surface, borderColor: c.line }]}>{children}</View>
    </View>
  );
}
function Item({ what, when, sub, first, tint, c }: { what: string; when?: string; sub?: string; first?: boolean; tint?: string; c: Colors }) {
  return (
    <View style={[s.item, !first && { borderTopWidth: 1, borderTopColor: c.line }, tint ? { backgroundColor: tint } : null]}>
      <View style={{ flex: 1 }}>
        <Text style={[s.body, { color: c.ink }]}>{what}</Text>
        {sub ? <Text style={[s.sub, { color: c.muted }]}>{sub}</Text> : null}
      </View>
      {when ? <Text style={[s.body, { color: c.muted }]}>{when}</Text> : null}
    </View>
  );
}

export default function TodayScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [t, setT] = useState<Today | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fetchToday = useCallback(async () => {
    try { setT(await api<Today>("/me/today")); setErr(null); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }, []);
  const load = () => { setBusy(true); fetchToday(); };
  useEffect(() => {
    let live = true;
    api<Today>("/me/today").then((d) => { if (live) setT(d); }).catch((e) => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, []);

  const now = new Date();
  const me = session()?.user.name ?? "";
  const events = t?.events ?? [];
  const chores = t?.chores;
  const mine = chores?.people.find((p) => me && p.person.toLowerCase().startsWith(me.toLowerCase().slice(0, 3)));
  const people = chores ? (mine ? [mine, ...chores.people.filter((p) => p !== mine)] : chores.people) : [];
  const nothing = t && !events.length && !(t.notices ?? []).length && !chores && !(t.reminders ?? []).length;

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 20, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} tintColor={c.pine} colors={[c.pine]} />}>
      <Text style={[s.date, { color: c.ink }]}>{now.toLocaleDateString("cs-CZ", { weekday: "long" })}</Text>
      <Text style={[s.body, { color: c.muted }]}>{now.toLocaleDateString("cs-CZ", { day: "numeric", month: "long" })}{t?.away ? " · 🧳 jsme pryč" : ""}</Text>
      {err ? <Text style={[s.body, { color: c.danger, marginTop: 16 }]}>Dnešek se nepodařilo načíst: {err}</Text> : null}
      {t?.summary ? <View style={[s.summary, { backgroundColor: c.pineSoft }]}><Text style={[s.body, { color: c.ink }]}>{t.summary}</Text></View> : null}
      {t?.notices?.length ? <Section title="Čeká" c={c}>{t.notices.map((n, i) => <Item key={i} first={i === 0} what={n.name} sub={n.message} tint={c.mustardSoft} c={c} />)}</Section> : null}
      {events.some((e) => e.day === "today") ? <Section title="Program" c={c}>{events.filter((e) => e.day === "today").map((e, i) => <Item key={i} first={i === 0} what={e.title} when={e.until ? `do ${dayWord(e.until)}` : e.allDay ? "celý den" : e.time ?? ""} c={c} />)}</Section> : null}
      {events.some((e) => e.day === "tomorrow") ? <Section title="Zítra" c={c}>{events.filter((e) => e.day === "tomorrow").map((e, i) => <Item key={i} first={i === 0} what={e.title} when={e.allDay ? "celý den" : e.time ?? ""} c={c} />)}</Section> : null}
      {chores ? <Section title={`Povinnosti${chores.day === "tomorrow" ? " zítra" : ""}`} aside={`${chores.week} týden`} c={c}>
        {people.map((p, i) => <Item key={p.person} first={i === 0} what={`${p.person}${p === mine ? " (ty)" : ""}`} sub={p.chores.join(", ")} c={c} />)}
      </Section> : null}
      {t?.reminders?.length ? <Section title="Připomínky" c={c}>{t.reminders.map((r, i) => <Item key={i} first={i === 0} what={r.text} when={r.time} c={c} />)}</Section> : null}
      {t?.packages?.length ? <Section title="Balíky" c={c}>{t.packages.map((p, i) => <Item key={i} first={i === 0} what={`📦 ${p.shop ?? "Balík"}`} when={p.status === "ready_for_pickup" ? "k vyzvednutí" : p.when ? dayWord(p.when) : "na cestě"} sub={p.place} c={c} />)}</Section> : null}
      {t?.lunch ? <Section title={`Oběd${t.lunch.who ? ` · ${t.lunch.who}` : ""}`} c={c}>{t.lunch.meals.map((m, i) => <Item key={i} first={i === 0} what={m.name} when={m.ordered ? "objednáno" : m.type} c={c} />)}</Section> : null}
      {t?.soon?.length ? <Section title="Brzy" c={c}>{t.soon.map((e, i) => <Item key={i} first={i === 0} what={`${e.kind === "birthdays" ? "🎂 " : ""}${e.title}`} when={inDays(e.inDays)} c={c} />)}</Section> : null}
      {t?.broken?.length ? <Section title="Homelab" c={c}>{t.broken.map((b, i) => <Item key={i} first={i === 0} what={`⚠️ ${b.name}`} sub={b.detail} c={c} />)}</Section> : null}
      {nothing ? <Text style={[s.body, { color: c.muted, marginTop: 24 }]}>Nic zvláštního, klidný den.</Text> : null}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  date: { fontFamily: font.bold, fontSize: 34, lineHeight: 38, marginTop: 8 },
  body: { fontFamily: font.regular, fontSize: 17, lineHeight: 24 },
  sub: { fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  h2: { fontFamily: font.bold, fontSize: 17, marginBottom: 8 },
  list: { borderRadius: 20, borderWidth: 1, overflow: "hidden" },
  item: { flexDirection: "row", gap: 12, paddingVertical: 12, paddingHorizontal: 16, alignItems: "flex-start" },
  summary: { borderRadius: 20, padding: 16, marginTop: 18 },
});
