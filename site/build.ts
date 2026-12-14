// Renders page.html in every language into public/, and copies the wake word model.
//   bun build.ts
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { strings } from "./strings.ts";

const here = import.meta.dir;
const tpl = readFileSync(`${here}/page.html`, "utf8");
const keys = [...tpl.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);

const out: Record<string, string> = { en: "public/index.html", cs: "public/cs/index.html" };
for (const [lang, file] of Object.entries(out)) {
  const s = (strings as Record<string, Record<string, string>>)[lang];
  const missing = keys.filter((k) => !(k in s));
  if (missing.length) throw new Error(`${lang}: missing ${[...new Set(missing)].join(", ")}`);
  const html = tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => s[k]);
  mkdirSync(`${here}/${file}`.replace(/\/[^/]+$/, ""), { recursive: true });
  writeFileSync(`${here}/${file}`, html);
  console.log("wrote", file);
}

mkdirSync(`${here}/public/wakeword`, { recursive: true });
for (const f of ["hej_druhy.tflite", "hej_druhy.json"]) copyFileSync(`${here}/../wakeword/${f}`, `${here}/public/wakeword/${f}`);
console.log("copied wakeword/");
