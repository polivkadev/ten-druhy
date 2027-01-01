import { useEffect, useState } from "react";
import { Redirect, Tabs } from "expo-router";
import Svg, { Circle, Path } from "react-native-svg";
import { onSession, session } from "../../lib/api";
import { registerPush } from "../../lib/push";
import { font, useColors } from "../../lib/theme";

const Sun = ({ color }: { color: string }) => (
  <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
    <Circle cx={12} cy={12} r={4.5} /><Path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
  </Svg>
);
const Bubble = ({ color }: { color: string }) => (
  <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round"><Path d="M4 5h16v11H9l-5 4z" /></Svg>
);
const Person = ({ color }: { color: string }) => (
  <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round"><Circle cx={12} cy={8} r={4} /><Path d="M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5" /></Svg>
);

export default function TabsLayout() {
  const c = useColors();
  const [s, setS] = useState(session());
  useEffect(() => onSession(setS), []);
  // ask for notifications once we're paired (the server sends late answers and house notices here)
  const paired = !!s;
  useEffect(() => { if (paired) registerPush().catch(() => {}); }, [paired]);
  if (!s) return <Redirect href="/pair" />;
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: c.pine, tabBarInactiveTintColor: c.muted,
      tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line },
      tabBarLabelStyle: { fontFamily: font.bold, fontSize: 12 },
      sceneStyle: { backgroundColor: c.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: "Dnes", tabBarIcon: ({ color }) => <Sun color={String(color)} /> }} />
      <Tabs.Screen name="chat" options={{ title: "Chat", tabBarIcon: ({ color }) => <Bubble color={String(color)} /> }} />
      <Tabs.Screen name="me" options={{ title: "Já", tabBarIcon: ({ color }) => <Person color={String(color)} /> }} />
    </Tabs>
  );
}
