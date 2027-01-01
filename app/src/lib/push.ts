// Push notifications: ask once, register this device's Expo push token with Ten druhý.
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { api } from "./api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
});

export async function registerPush(): Promise<"on" | "denied" | "unavailable"> {
  if (!Device.isDevice) return "unavailable";
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", { name: "Ten druhý", importance: AndroidImportance.HIGH, lightColor: "#2f6b5a" });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== "granted") return "denied";
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return "unavailable";
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  await api("/me/push", { method: "PUT", body: { kind: "expo", token } });
  return "on";
}
