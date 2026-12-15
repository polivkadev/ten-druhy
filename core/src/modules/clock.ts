import type { Module } from "../types.ts";

/** The current date and time in a configurable time zone. */
const clock: Module = {
  id: "clock",
  name: "Clock",
  description: "Tells the date and time.",
  category: "tools",
  help: 'Gives the agents the current date and time in your time zone. Nothing to set up unless your server runs in another time zone.',
  settings: { timeZone: { label: "Time zone", type: "string", default: Intl.DateTimeFormat().resolvedOptions().timeZone } },
  tools: (config) => [{
    name: "current_time",
    description: "The current date, time and weekday.",
    kind: "read",
    parameters: { type: "object", properties: {} },
    async run() {
      const tz = String(config.timeZone);
      const d = new Date();
      return {
        timeZone: tz,
        date: d.toLocaleDateString("en-CA", { timeZone: tz }),
        time: d.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }),
        weekday: d.toLocaleDateString("en-GB", { timeZone: tz, weekday: "long" }),
      };
    },
  }],
};

export default clock;
