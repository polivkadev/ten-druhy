import type { Module, Tool } from "../types.ts";

/** A pretend house kept in memory, so everything can be tried without Home Assistant. */
interface Room { id: string; name: string; cs: string; light: boolean; temperature: number }

const rooms: Room[] = [
  { id: "kitchen", name: "kitchen", cs: "kuchyň", light: false, temperature: 21.5 },
  { id: "living_room", name: "living room", cs: "obývák", light: true, temperature: 22.0 },
  { id: "office", name: "office", cs: "pracovna", light: false, temperature: 20.5 },
  { id: "bedroom", name: "bedroom", cs: "ložnice", light: false, temperature: 19.0 },
];
const people = [{ name: "Alex", home: true }, { name: "Sam", home: false }];
const appliances = { washer: "finished 12 minutes ago", dishwasher: "running, 40 minutes left" };
const sent: { to: string; text: string; at: string }[] = [];

export function resetDemoHouse() {
  for (const r of rooms) r.light = r.id === "living_room";
  sent.length = 0;
}
export const demoSent = sent;

const roomHelp = rooms.map((r) => `${r.id} (${r.cs})`).join(", ");

const demoHouse: Module = {
  id: "demo-house",
  name: "Demo house",
  description: "A pretend house with four rooms, lights, temperatures, a washer and two people. For trying Ten druhý without Home Assistant.",
  category: "demo",
  help: 'A pretend house in memory (four rooms, lights, a washer, two people) so you can try Ten druhý without Home Assistant. Turn it off once your real house is connected.',
  context: () => `Demo house. People at home: ${people.filter((p) => p.home).map((p) => p.name).join(", ") || "nobody"}. Rooms: ${roomHelp}.`,
  tools: (): Tool[] => [
    {
      name: "house_status",
      description: "Lights, temperatures, appliances and who is home, for the whole house.",
      kind: "read",
      parameters: { type: "object", properties: {} },
      async run() {
        return { rooms: rooms.map(({ id, cs, light, temperature }) => ({ room: id, cs, light: light ? "on" : "off", temperature })), appliances, people };
      },
    },
    {
      name: "set_light",
      description: `Turn the light in a room on or off. Rooms: ${roomHelp}.`,
      kind: "write",
      parameters: {
        type: "object",
        properties: {
          room: { type: "string", enum: rooms.map((r) => r.id), description: `Room id: ${roomHelp}` },
          on: { type: "boolean", description: "true = on, false = off" },
        },
        required: ["room", "on"],
      },
      async run(args) {
        const r = rooms.find((x) => x.id === args.room);
        if (!r) throw new Error(`no room "${args.room}"`);
        r.light = Boolean(args.on);
        return { room: r.id, cs: r.cs, light: r.light ? "on" : "off" };
      },
    },
    {
      name: "weather",
      description: "Weather now and today's forecast at home.",
      kind: "read",
      parameters: { type: "object", properties: {} },
      async run() {
        return { now: { condition: "cloudy", temperature: 4 }, today: { high: 7, low: 1, rain: "light rain after 15:00" } };
      },
    },
    {
      name: "send_message",
      description: "Send a message to someone's phone. Needs the user's confirmation.",
      kind: "confirm",
      parameters: {
        type: "object",
        properties: { to: { type: "string", description: "Who gets it, e.g. Sam" }, text: { type: "string", description: "The message" } },
        required: ["to", "text"],
      },
      summarize: (a, ctx) => ctx.lang === "cs" ? `poslat ${a.to} zprávu „${a.text}“` : `send ${a.to} the message "${a.text}"`,
      async run(args) {
        sent.push({ to: String(args.to), text: String(args.text), at: new Date().toISOString() });
        return { sent: true, to: args.to };
      },
    },
  ],
};

export default demoHouse;
