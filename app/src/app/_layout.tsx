import { useEffect, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts, AtkinsonHyperlegible_400Regular, AtkinsonHyperlegible_700Bold } from "@expo-google-fonts/atkinson-hyperlegible";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { loadSession } from "../lib/api";
import { useColors } from "../lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function Root() {
  const c = useColors();
  const [fonts] = useFonts({ AtkinsonHyperlegible_400Regular, AtkinsonHyperlegible_700Bold });
  const [ready, setReady] = useState(false);
  useEffect(() => { loadSession().finally(() => setReady(true)); }, []);
  useEffect(() => { if (fonts && ready) SplashScreen.hideAsync().catch(() => {}); }, [fonts, ready]);
  if (!fonts || !ready) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="pair" options={{ gestureEnabled: false }} />
      </Stack>
    </SafeAreaProvider>
  );
}
