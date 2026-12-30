import { expect, test } from "bun:test";
import { dateFor, isoWeek, parity, parseCsv, parsePlan } from "../src/modules/chores.ts";

const CSV = `LICHÝ TÝDEN,PONDĚLÍ,ÚTERÝ,STŘEDA,ČTVRTEK,PÁTEK,SOBOTA,NEDĚLE
ELENKA,,ÚKLID POKOJÍČKU,,VYSÁVÁNÍ SCHODŮ,,,
NIKČA,ÚKLID KUCHYNĚ ,UTÍRAT PRACH,ÚKLID KUCHYNĚ ,,,,
PAVEL,,VYNÉST KOŠE,PUSTIT ROBOTA,,,,
,,,,,,,
SUDÝ TÝDEN,PONDĚLÍ,ÚTERÝ,STŘEDA,ČTVRTEK,PÁTEK,SOBOTA,NEDĚLE
NIKČA,VYSÁVÁNÍ,,,,,,
PAVEL,,,PUSTIT ROBOTA,,,,
,,,,,,,
OB DEN,,,,,,,
NIKČA,"UMYVADLA, BATERIE, VANA, SPRCHA",,,,,,
,,,,,,,
DLE POTŘEBY,,,,,,,
KONTROLOVAT,,,,,,,
PAVEL,KOŠE A MYČKA,,,,,,
`;

test("parses the chores sheet", () => {
  const p = parsePlan(parseCsv(CSV));
  expect(p.weeks.odd.length).toBe(3);
  expect(p.weeks.odd[1].days[0]).toBe("ÚKLID KUCHYNĚ");
  expect(p.weeks.odd[2].days[1]).toBe("VYNÉST KOŠE");
  expect(p.weeks.even[0].days[0]).toBe("VYSÁVÁNÍ");
  expect(p.lists).toEqual([
    { title: "OB DEN", person: "NIKČA", text: "UMYVADLA, BATERIE, VANA, SPRCHA" },
    { title: "DLE POTŘEBY – KONTROLOVAT", person: "PAVEL", text: "KOŠE A MYČKA" },
  ]);
});

test("week parity", () => {
  expect(isoWeek(new Date(2026, 11, 30))).toBe(53);
  expect(isoWeek(new Date(2027, 0, 5))).toBe(1);
  expect(parity(new Date(2026, 11, 30), {})).toBe("odd");
  expect(parity(new Date(2027, 0, 5), {})).toBe("odd");
  const alt = { parity: "alternate", anchor: "2026-12-28" };
  expect(parity(new Date(2026, 11, 30), alt)).toBe("odd");
  expect(parity(new Date(2027, 0, 4), alt)).toBe("even");
  expect(parity(new Date(2027, 0, 10), alt)).toBe("even");
  expect(parity(new Date(2027, 0, 11), alt)).toBe("odd");
  expect(parity(new Date(2026, 11, 27), alt)).toBe("even");
});

test("day words", () => {
  const now = new Date(2026, 11, 30, 9); // Wednesday
  expect(dateFor("zítra", now).getDate()).toBe(31);
  expect(dateFor("pondělí", now).getDate()).toBe(4);
  expect(dateFor("středa", now).getDate()).toBe(30);
});
