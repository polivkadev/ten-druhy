// Ask Ten druhý from the terminal, in-process (no server needed):
//   bun src/cli.ts "turn on the kitchen light"       bun src/cli.ts --trace "co je nového v poznámkách?"
//   bun src/cli.ts --channel voice --user me "rozsviť v kuchyni"
import { createApp } from "./app.ts";

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const trace = args.includes("--trace"); if (trace) args.splice(args.indexOf("--trace"), 1);
const channel = flag("channel") ?? "cli", user = flag("user"), session = flag("session");
const text = args.join(" ").trim();
if (!text) { console.error('usage: bun src/cli.ts [--trace] [--channel voice] [--user id] "your request"'); process.exit(1); }

const app = await createApp({ demo: process.env.TD_DEMO === "1" });
const res = await app.engine.turn({ channel, text, user, session });
const show = (id: string) => {
  const t = app.engine.getTurn(id) as any;
  console.log(`\n${t.answer ?? "(no answer)"}\n  agent ${t.agent ?? "-"} · rule ${t.rule ?? "default"} · ${t.ms} ms · ${t.status}`);
  if (trace) console.log(JSON.stringify(t.trace, null, 2));
};
if (res.status === "pending") console.log("(the deep agent is working on it…)");
else show(res.turnId);
await Promise.allSettled([...app.engine.background]);
if (res.status === "pending") show(res.turnId);
if (res.followUp) show(res.followUp);
app.db.close();
