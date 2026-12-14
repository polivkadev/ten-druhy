// Small text helpers shared by the router, confirmations and the demo modules.

/** lowercase, no diacritics, single spaces: "Zhasni v Kuchyni!" -> "zhasni v kuchyni" */
export function fold(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** true when `phrase` occurs in `text` as whole words (both folded) */
export function hasPhrase(text: string, phrase: string): boolean {
  const t = ` ${fold(text)} `, p = fold(phrase);
  return p.length > 0 && t.includes(` ${p} `);
}

const YES = ["yes", "yeah", "yep", "sure", "confirm", "do it", "go ahead", "ano", "jo", "jj", "potvrzuji", "potvrzuju", "klidne", "udelej to", "posli to", "ok", "okay"];
const NO = ["no", "nope", "cancel", "stop", "dont", "ne", "nee", "zrus", "zrusit", "nedelej", "neposilej"];

/** "yes" / "no" / null for a short reply to a confirmation question */
export function yesNo(text: string): "yes" | "no" | null {
  const f = fold(text);
  if (!f || f.split(" ").length > 6) return null;
  if (NO.some((w) => hasPhrase(f, w))) return "no";
  if (YES.some((w) => hasPhrase(f, w))) return "yes";
  return null;
}

/** Very small language guess: Czech diacritics or common Czech words -> "cs" */
export function guessLang(text: string, fallback = "en"): string {
  if (/[ěščřžýáíéůúťďň]/i.test(text)) return "cs";
  const f = ` ${fold(text)} `;
  if (/ (je|jak|kde|co|zapni|zhasni|rozsvit|vypni|mam|jsem|prosim|dnes|zitra|pocasi) /.test(f)) return "cs";
  if (/ (the|is|what|how|turn|please|today|tomorrow|weather) /.test(f)) return "en";
  return fallback;
}
