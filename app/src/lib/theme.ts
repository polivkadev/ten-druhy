// The same palette as the family web app: pale sage and pine, mustard for things that need attention.
import { useColorScheme } from "react-native";

const light = { bg: "#eef1ec", surface: "#ffffff", ink: "#1f2a24", muted: "#5d6b63", line: "#d5ddd6", pine: "#2f6b5a", pineSoft: "#dcebe4", mustard: "#e8b54a", mustardSoft: "#fbefd2", danger: "#a4402f", onPine: "#ffffff" };
const dark: typeof light = { bg: "#141a17", surface: "#1d2521", ink: "#e6ece8", muted: "#9aa8a0", line: "#2c3631", pine: "#6fb59c", pineSoft: "#22352d", mustard: "#e8b54a", mustardSoft: "#3a3020", danger: "#e0836f", onPine: "#10201a" };
export type Colors = typeof light;

export function useColors(): Colors { return useColorScheme() === "dark" ? dark : light; }

export const font = { regular: "AtkinsonHyperlegible_400Regular", bold: "AtkinsonHyperlegible_700Bold" };
