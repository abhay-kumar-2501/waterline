/**
 * `npm run check`: runs the site's engine and independent.py on the same random cases. They were written
 * separately, in two languages, one from the IRS worksheets and one from the statutes. Any difference,
 * even one cent, is a failure.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { day, iso } from "../app/engine/dates.ts";
import { owedLater, harvest } from "../app/engine/harvest.ts";
import { sell, type Lot, type Purchase } from "../app/engine/lots.ts";
import { taxFromSlices } from "../app/engine/slices.ts";
import { taxReturn } from "../app/engine/tax.ts";
import { generator } from "../app/random.ts";
import { madeUp } from "./returns.ts";

const COUNT = Number(process.argv[2] ?? 40_000);
const source = generator(Number(process.argv[3] ?? 20260930));
const { next: random, whole, pick } = source;
const { money, randomReturn } = madeUp(source);
function randomSale() {
  const on = day("2024-01-01") + whole(0, 1400);
  const groups = ["A", "B", "C"].slice(0, whole(1, 3));
  const lots: Lot[] = Array.from({ length: whole(1, 6) }, (_, i) => ({
    id: `s${i}`,
    ticker: pick(groups),
    bought: random() < 0.25 ? on - 366 + whole(-3, 3) : on - whole(31, 2500),
    shares: random() < 0.7 ? whole(1, 900) * 1000 : whole(1, 900_000),
    cost: whole(1, 5_000_000),
  }));
  const purchases: Purchase[] = Array.from({ length: whole(0, 7) }, (_, i) => ({
    id: `b${i}`,
    ticker: pick(groups),
    day: on + (random() < 0.3 ? pick([-31, -30, -1, 0, 1, 30, 31]) : whole(-45, 45)),
    shares: random() < 0.6 ? whole(1, 500) * 1000 : whole(1, 300_000),
    ira: random() < 0.35,
  }));
  const proceeds = new Map(lots.map((l) => [l.id, whole(1, 5_000_000)]));
  return { on, lots, purchases, proceeds };
}

const cases: unknown[] = [];
const ours: unknown[] = [];
let slicesOff = 0;
for (let i = 0; i < COUNT; i++) {
  const r = randomReturn();
  const t = taxReturn(r);
  cases.push({ kind: "return", ...r });
  ours.push(t);
  if (taxFromSlices(r) !== t.total) slicesOff++;
}
for (let i = 0; i < COUNT; i++) {
  const s = randomSale();
  cases.push(saleCase(s));
  ours.push(sellAt(s));
}
for (let i = 0; i < COUNT / 2; i++) {
  const [now, s, later] = [randomReturn(), randomSale(), randomReturn()];
  // What all the shares are worth when they are sold in the later year.
  const worth = money(40_000_000);
  const h = harvest(now, s.lots, s.on, s.purchases, (l) => s.proceeds.get(l.id)!);
  const cost = s.lots.reduce((a, l) => a + l.cost, 0);
  cases.push({ kind: "later", now, sale: saleCase(s), later, worth });
  ours.push({ saved: h.saved, owed: owedLater(h, { ...later, long: later.long + worth - cost }) });
}

function saleCase(s: ReturnType<typeof randomSale>) {
  return {
    kind: "sale",
    date: iso(s.on),
    sold: s.lots.map((l) => ({ id: l.id, group: l.ticker, acquired: iso(l.bought), shares: l.shares, cost: l.cost, proceeds: s.proceeds.get(l.id) })),
    bought: s.purchases.map((p) => ({ id: p.id, group: p.ticker, date: iso(p.day), shares: p.shares, ira: p.ira })),
  };
}

function sellAt({ on, lots, purchases, proceeds }: ReturnType<typeof randomSale>) {
  const sold = sell(lots, on, (lot) => proceeds.get(lot.id)!, purchases);
  const matched = sold.flatMap((x) => x.matches);
  const order = [...new Set(matched.map((m) => m.purchase))].sort((a, b) => a.day - b.day || purchases.indexOf(a) - purchases.indexOf(b));
  return {
    sold: sold.map((x) => ({ id: x.lot.id, long: x.long, gain: x.gain, disallowed: x.blocked, counts: x.counts })),
    basis: order.map((p) => {
      const mine = matched.filter((m) => m.purchase === p);
      const loss = mine.reduce((a, m) => a + m.loss, 0);
      return { id: p.id, shares: mine.reduce((a, m) => a + m.shares, 0), added: p.ira ? 0 : loss, lost: p.ira ? loss : 0 };
    }),
  };
}

const dir = mkdtempSync(join(tmpdir(), "waterline-"));
writeFileSync(join(dir, "cases.json"), JSON.stringify(cases));
execFileSync("python3", [join(import.meta.dirname, "independent.py"), join(dir, "cases.json"), join(dir, "results.json")], { stdio: "inherit" });
const theirs = JSON.parse(readFileSync(join(dir, "results.json"), "utf8")) as unknown[];

const kinds = { return: [0, 0], sale: [0, 0], later: [0, 0] };
const examples: string[] = [];
cases.forEach((c, i) => {
  const kind = (c as { kind: keyof typeof kinds }).kind;
  kinds[kind][0]++;
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(ours[i])), theirs[i])) {
    kinds[kind][1]++;
    if (examples.length < 6) examples.push(JSON.stringify({ case: c, ours: ours[i], theirs: theirs[i] }));
  }
});
console.log(`Tax returns: ${kinds.return[0]} compared, ${kinds.return[1]} differ`);
console.log(`Sales: ${kinds.sale[0]} compared, ${kinds.sale[1]} differ`);
console.log(`Tax owed in a later year: ${kinds.later[0]} compared, ${kinds.later[1]} differ`);
console.log(`Slices against worksheets: ${COUNT} compared, ${slicesOff} differ`);
if (examples.length) console.log(examples.join("\n"));
process.exitCode = kinds.return[1] + kinds.sale[1] + kinds.later[1] + slicesOff ? 1 : 0;
