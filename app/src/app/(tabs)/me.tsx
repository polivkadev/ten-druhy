// Me: who this device belongs to, notifications, my devices, sign out.
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, session, signOut, type Me } from "../../lib/api";
import { registerPush } from "../../lib/push";
import { font, useColors } from "../../lib/theme";

type Device = { id: number; name: string; platform: string | null; push: string | null; lastUsed: string | null };

export default function MeScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [me, setMe] = useState<Me | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [push, setPush] = useState<string | null>(null);
  useEffect(() => {
    api<Me>("/me").then(setMe).catch(() => {});
    api<Device[]>("/me/devices").then(setDevices).catch(() => {});
  }, [push]);
  const card = [s.card, { backgroundColor: c.surface, borderColor: c.line }];
  const enable = async () => {
    const r = await registerPush().catch((e) => `error: ${e.message}`);
    setPush(r === "on" ? "Zapnutá." : r === "denied" ? "Upozornění jsou v nastavení telefonu vypnutá." : r === "unavailable" ? "Na tomhle zařízení upozornění nejdou." : String(r));
  };
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingTop: insets.top + 20 }}>
      <View style={card}>
        <Text style={[s.h1, { color: c.ink }]}>{me?.user?.name ?? session()?.user.name ?? "Ty"}</Text>
        <Text style={[s.body, { color: c.muted }]}>{me?.device ? `Toto zařízení: ${me.device}` : ""}</Text>
        <Text style={[s.body, { color: c.muted }]}>{session()?.server}</Text>
      </View>
      <View style={card}>
        <Text style={[s.h1, { color: c.ink }]}>Upozornění</Text>
        <Text style={[s.body, { color: c.ink }]}>Odpovědi, pračka, balíky a připomínky chodí sem. WhatsApp zůstává na povídání.</Text>
        {push ? <Text style={[s.body, { color: c.muted, marginTop: 8 }]}>{push}</Text> : null}
        <Pressable onPress={enable} style={[s.secondary, { borderColor: c.line }]} accessibilityRole="button"><Text style={[s.btn, { color: c.ink }]}>Zkontrolovat upozornění</Text></Pressable>
      </View>
      {devices.length ? (
        <View style={card}>
          <Text style={[s.h1, { color: c.ink }]}>Moje zařízení</Text>
          {devices.map((d, i) => (
            <View key={d.id} style={[s.row, i > 0 && { borderTopWidth: 1, borderTopColor: c.line }]}>
              <Text style={[s.body, { color: c.ink }]}>{d.name}</Text>
              <Text style={[s.body, { color: c.muted }]}>{[d.platform, d.push ? "upozornění" : null].filter(Boolean).join(" · ")}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={card}>
        <Pressable accessibilityRole="button" style={[s.secondary, { borderColor: c.line }]}
          onPress={() => Alert.alert("Odhlásit toto zařízení?", "Pro nové přihlášení budeš potřebovat kód od správce.", [{ text: "Zrušit", style: "cancel" }, { text: "Odhlásit", style: "destructive", onPress: () => { signOut(); } }])}>
          <Text style={[s.btn, { color: c.danger }]}>Odhlásit toto zařízení</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 20, padding: 20, marginBottom: 16 },
  h1: { fontFamily: font.bold, fontSize: 24, marginBottom: 6 },
  body: { fontFamily: font.regular, fontSize: 17, lineHeight: 24 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10 },
  secondary: { borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 12, alignItems: "center" },
  btn: { fontFamily: font.bold, fontSize: 17 },
});
