// Pairing: scan the QR code from the admin (People → Pair a phone), or type the server and the code.
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { pair, parsePairing } from "../lib/api";
import { font, useColors } from "../lib/theme";

export default function PairScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [perm, requestPerm] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [server, setServer] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async (srv: string, cd: string) => {
    if (!srv || !cd) { setErr("Vyplň adresu serveru i kód."); return; }
    setBusy(true); setErr(null);
    try {
      await pair(srv, cd, Device.modelName ?? (Platform.OS === "ios" ? "iPhone" : "Android"), Platform.OS);
      router.replace("/");
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const scanned = ({ data }: { data: string }) => {
    if (busy) return;
    const p = parsePairing(data);
    if (!p.server || !p.code) { setErr("Tenhle QR kód není od Toho druhého."); return; }
    setScanning(false); setServer(p.server); setCode(p.code);
    go(p.server, p.code);
  };

  const input = [s.input, { backgroundColor: c.bg, borderColor: c.line, color: c.ink }];
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: insets.top + 24 }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { backgroundColor: c.surface, borderColor: c.line }]}>
          <Text style={[s.h1, { color: c.ink }]}>Ten druhý</Text>
          <Text style={[s.body, { color: c.ink }]}>Rodinný asistent. Přihlášení: správce ti v administraci ukáže QR kód (Lidé → Spárovat telefon).</Text>
          {scanning ? (
            <View style={s.cam}>
              <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={scanned} />
            </View>
          ) : (
            <Pressable accessibilityRole="button" style={[s.primary, { backgroundColor: c.pine }]}
              onPress={async () => { if (!perm?.granted && !(await requestPerm()).granted) { setErr("Bez fotoaparátu zadej kód ručně níž."); return; } setScanning(true); }}>
              <Text style={[s.btn, { color: c.onPine }]}>Naskenovat QR kód</Text>
            </Pressable>
          )}
          <Text style={[s.body, { color: c.muted, marginTop: 20 }]}>Nebo ručně:</Text>
          <TextInput style={input} value={server} onChangeText={setServer} placeholder="druhy.example.com" placeholderTextColor={c.muted}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel="Adresa serveru" />
          <TextInput style={[input, s.code]} value={code} onChangeText={setCode} placeholder="ABCD 2345" placeholderTextColor={c.muted}
            autoCapitalize="characters" autoCorrect={false} maxLength={9} accessibilityLabel="Kód" />
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => go(server.trim(), code.trim())}
            style={[s.primary, { backgroundColor: c.pine, opacity: busy ? 0.6 : 1 }]}>
            <Text style={[s.btn, { color: c.onPine }]}>{busy ? "Přihlašuji…" : "Přihlásit"}</Text>
          </Pressable>
          {err ? <Text style={[s.body, { color: c.danger, marginTop: 12 }]}>{err}</Text> : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 20, padding: 20 },
  h1: { fontFamily: font.bold, fontSize: 28, marginBottom: 8 },
  body: { fontFamily: font.regular, fontSize: 17, lineHeight: 24 },
  cam: { height: 280, borderRadius: 16, overflow: "hidden", marginTop: 16 },
  input: { borderWidth: 2, borderRadius: 10, padding: 12, marginTop: 10, fontFamily: font.regular, fontSize: 17 },
  code: { fontSize: 24, letterSpacing: 4, textAlign: "center" },
  primary: { borderRadius: 10, padding: 14, alignItems: "center", marginTop: 16 },
  btn: { fontFamily: font.bold, fontSize: 17 },
});
