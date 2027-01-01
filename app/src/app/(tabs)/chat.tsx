// Chat with Ten druhý. Long answers from the deep agent arrive here when ready (and as a notification).
import { useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, ask, session } from "../../lib/api";
import { font, useColors } from "../../lib/theme";

type Msg = { id: string; role: "me" | "them"; text: string; wait?: boolean };
let seq = 0;
const id = () => String(++seq);

export default function ChatScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<FlatList<Msg>>(null);

  useEffect(() => {
    api<{ role: string; content: string }[]>("/me/history").then((h) => {
      setMsgs(h.filter((m) => m.role === "user" || m.role === "assistant").map((m) => ({ id: id(), role: m.role === "user" ? "me" : "them", text: m.content })));
    }).catch(() => {});
  }, []);

  const send = async () => {
    const q = text.trim();
    if (!q || busy) return;
    setText(""); setBusy(true);
    const waiting: Msg = { id: id(), role: "them", text: "…", wait: true };
    setMsgs((m) => [...m, { id: id(), role: "me", text: q }, waiting]);
    const update = (patch: Partial<Msg>) => setMsgs((m) => m.map((x) => (x.id === waiting.id ? { ...x, ...patch } : x)));
    try {
      const answer = await ask(q, () => update({ text: "Chvilku, přemýšlím…" }));
      update({ text: answer, wait: false });
    } catch (e) {
      update({ text: `Nepodařilo se: ${(e as Error).message}`, wait: false });
    }
    setBusy(false);
  };

  const name = session()?.user.name;
  const shown = msgs.length ? msgs : [{ id: "hi", role: "them" as const, text: `Ahoj${name ? ` ${name}` : ""}! Na co se chceš zeptat? Třeba „co mám dneska udělat?“` }];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <FlatList ref={list} data={shown} keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, gap: 10 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        renderItem={({ item: m }) => (
          <View style={[s.msg, m.role === "me" ? [s.me, { backgroundColor: c.pine }] : [s.them, { backgroundColor: c.surface, borderColor: c.line }]]}>
            <Text selectable style={[s.text, { color: m.role === "me" ? c.onPine : m.wait ? c.muted : c.ink }, m.wait && { fontStyle: "italic" }]}>{m.text}</Text>
          </View>
        )} />
      <View style={[s.composer, { borderTopColor: c.line, backgroundColor: c.bg }]}>
        <TextInput value={text} onChangeText={setText} placeholder="Napiš zprávu…" placeholderTextColor={c.muted} multiline
          style={[s.input, { backgroundColor: c.surface, borderColor: c.line, color: c.ink }]} accessibilityLabel="Zpráva" />
        <Pressable onPress={send} disabled={busy || !text.trim()} accessibilityRole="button"
          style={({ pressed }) => [s.send, { backgroundColor: c.pine, opacity: busy || !text.trim() ? 0.5 : pressed ? 0.8 : 1 }]}>
          <Text style={[s.sendText, { color: c.onPine }]}>Poslat</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  msg: { maxWidth: "85%", paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18 },
  me: { alignSelf: "flex-end", borderBottomRightRadius: 6 },
  them: { alignSelf: "flex-start", borderWidth: 1, borderBottomLeftRadius: 6 },
  text: { fontFamily: font.regular, fontSize: 17, lineHeight: 23 },
  composer: { flexDirection: "row", gap: 8, padding: 8, paddingHorizontal: 16, borderTopWidth: 1, alignItems: "flex-end" },
  input: { flex: 1, borderWidth: 1, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, fontFamily: font.regular, fontSize: 17, maxHeight: 120 },
  send: { borderRadius: 22, paddingHorizontal: 18, height: 44, justifyContent: "center" },
  sendText: { fontFamily: font.bold, fontSize: 17 },
});
