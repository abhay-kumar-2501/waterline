import loadHighs from "highs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { anyFile, fileCase, largeFile, oddCases, sampleCase, type Case } from "../checks/clients.ts";
import { start } from "../app/choices.ts";
import { planFor, YEAR } from "../app/data/example.ts";
import { day, iso, isTradingDay, longTermFrom, WASH_DAYS, yearOf } from "../app/engine/dates.ts";
import { sum } from "../app/engine/exact.ts";
import { findPlan, isDone, planFrom, returnFor, worthIn, type Plan, type PlanInput, type Trade } from "../app/engine/plan.ts";
import { groupOf } from "../app/engine/same.ts";
import { taxReturn, type Return } from "../app/engine/tax.ts";
import { generator } from "../app/random.ts";
import { total } from "../app/tool/client.ts";

let highs: Awaited<ReturnType<typeof loadHighs>>;
beforeAll(async () => void (highs = await loadHighs()));
// The solver takes seconds, and longer on a busy computer.
vi.setConfig({ testTimeout: 120_000 });
const makePlan = (input: PlanInput): Plan => {
  const { trades, within } = findPlan(highs, input);
  return planFrom(input, trades, within);
};

const value = (trades: readonly Trade[]) => sum(trades, (t) => t.value);
/** Every promise that a plan breaks. checks/plans.py goes over far more of them, and with code of its own. */
function broken(input: PlanInput, plan: Plan): string[] {
  const wrong: string[] = [];
  let [outside, inside] = [input.cash, input.retirementCash ?? 0];
  const left = new Map(input.lots.map((l) => [l, l.shares]));
  const bought = [...input.recent, ...plan.years.flatMap((y) => [...y.bought, ...y.retirement.bought].map((b) => ({ ...b, day: y.on })))];
  if (!(plan.within >= 0 && plan.within < Infinity)) wrong.push(`within ${plan.within}`);
  plan.years.forEach((y, k) => {
    const say = (what: string) => wrong.push(`${iso(y.on)}: ${what}`);
    if (!isTradingDay(y.on) || yearOf(y.on) !== y.year) say("not a day to trade in that tax year");
    if (![y.placed, y.added, ...Object.values(y.holdings)].every(Number.isFinite) || y.placed < -1e-9 || y.placed > 1) say("not a number");
    if (y.added > (isDone(plan.years[k - 1]) ? 0 : input.limit)) say(`${y.added} of tax is over the limit`);
    outside += value(y.sold) - value(y.bought);
    inside += value(y.retirement.sold) - value(y.retirement.bought);
    if (outside < input.reserve || inside < 0) say(`${outside} and ${inside} left in cash`);
    if (outside + inside !== y.holdings.CASH) say("cash does not add up");
    for (const s of y.sold) {
      const after = left.get(s.lot)! - s.shares;
      left.set(s.lot, after);
      if (after < 0 || (after > 0 && (after < 1000 || s.shares % 1000))) say(`${s.shares} thousandths of ${s.ticker} sold`);
      if (s.gain > 1 && y.on < longTermFrom(s.lot.bought)) say(`short-term profit on ${s.ticker}`);
    }
    for (const s of y.sold.filter((x) => x.gain < -1)) {
      const same = (t: string) => groupOf(t) === groupOf(s.ticker);
      if (bought.some((b) => same(b.ticker) && Math.abs(b.day - y.on) <= WASH_DAYS)) say(`blocked loss on ${s.ticker}`);
      if ([...left].some(([l, n]) => l !== s.lot && n > 0 && same(l.ticker) && y.on - l.bought <= WASH_DAYS)) say(`loss on ${s.ticker} blocked by a purchase that stays`);
    }
    for (const b of [...y.bought, ...y.retirement.bought]) if (b.shares <= 0 || b.shares % 1000 || !(b.ticker in input.goal)) say(`${b.shares} thousandths of ${b.ticker} bought`);
  });
  return wrong;
}

describe("a plan keeps its promises", () => {
  it.each([23, 77])("for sample client %i", (index) => {
    const { input } = sampleCase(index);
    expect(broken(input, makePlan(input))).toEqual([]);
  });
  it("for clients and files with random settings", () => {
    for (let i = 0; i < 4; i++) {
      const dice = generator(400 + i);
      const { about, input } = i % 2 ? sampleCase(i * 13, dice) : fileCase(anyFile(dice), dice);
      expect([about, ...broken(input, makePlan(input))]).toEqual([about]);
    }
  });
  it.each(oddCases().map((c): [string, Case] => [c.about, c]))("for %s", (_, { input }) => {
    expect(broken(input, makePlan(input))).toEqual([]);
  });
});

describe("large holdings and large files", () => {
  it("sells the large holding of sample client 14", () => {
    // The solver once gave up on it.
    const { input } = sampleCase(14);
    const plan = makePlan(input);
    expect(broken(input, plan)).toEqual([]);
    expect(plan.years.at(-1)!.placed).toBeGreaterThan(0.99);
  });
  it("buys something for the $616 million it sells", () => {
    // Money was once counted so finely next to such sums that every plan which bought anything looked impossible.
    const { input } = fileCase(anyFile(generator(1_000 + 25 * 7_919)));
    const [first] = makePlan({ ...input, finish: yearOf(input.from), limit: 100_000_000_00 }).years;
    expect(value(first.sold)).toBeGreaterThan(200_000_000_00);
    expect(first.placed).toBeGreaterThan(0.5);
  });
  it.each([
    ["300", largeFile(300, 30, generator(1)), 5_000],
    ["5,000", largeFile(5_000, 40, generator(5)), 15_000],
  ])("plans %s purchases in seconds", (_, csv, most) => {
    const { client, input } = fileCase(csv);
    const started = performance.now();
    const plan = makePlan(input);
    expect(performance.now() - started).toBeLessThan(most);
    expect(broken(input, plan)).toEqual([]);
    // Putting purchases together loses none of them.
    expect(sum(input.lots, (l) => (l as { parts?: number }).parts ?? 1)).toBe(client.lots.length);
    expect(sum(input.lots, (l) => l.cost)).toBe(sum(client.lots, (l) => l.cost));
    const worth = sum(input.lots, (l) => worthIn(input, l.ticker, l.shares)) + sum(input.retirement, (r) => worthIn(input, r.ticker, r.shares)) + input.cash + (input.retirementCash ?? 0);
    expect(Math.abs(worth - total(client))).toBeLessThan(client.lots.length);
    // The plan is a good one too.
    expect(plan.years.at(-1)!.placed).toBeGreaterThan(0.99);
  });
  it("counts selling the purchases one by one in its claim", () => {
    // The claim is about every other plan, and one of them may sell half of what was put together.
    const { input: whole } = fileCase(largeFile(120, 8, generator(2)));
    const input = { ...whole, finish: yearOf(whole.from) };
    const { within } = makePlan(input);
    const { within: pieces } = makePlan({ ...input, lots: input.lots.map(({ of, ...l }) => l) });
    expect(input.lots.length).toBeLessThan(120);
    expect(within).toBeGreaterThan(pieces);
  });
});

describe("what the year brought before the plan", () => {
  const after = (year: Partial<Return>, limit: number) => planFor({ ...start.move, limit }, { ...YEAR, long: 0, ...year });
  it.each<[Partial<Return>, number]>([
    [{ short: 400_000_00 }, 15_000_00],
    [{ short: 400_000_00 }, 0],
    [{ short: 400_000_00, long: -300_000_00 }, 15_000_00],
    [{ short: 200_000_00, long: 100_000_00, carriedShort: 50_000_00, carriedLong: 60_000_00 }, 15_000_00],
    [{ short: -90_000_00, long: 20_000_00 }, 0],
  ])("%o with a limit of %i cents", (year, limit) => {
    const input = after(year, limit);
    const plan = makePlan(input);
    expect(broken(input, plan)).toEqual([]);
    // Nothing keeps the first year from using up its limit, but for the last few shares.
    expect(plan.years[0].added).toBeGreaterThan(limit - 200_00);
  });
  it("does no worse after a short-term profit than after none", () => {
    // Its losses cancel a profit taxed like wages, which leaves more room and not less.
    const [with400, without] = [{ short: 400_000_00 }, {}].map((year) => makePlan(after(year, 15_000_00)).years.at(-1)!.placed);
    expect(with400).toBeGreaterThan(without - 0.005);
  });
  it("carries losses out of a year that was over before the first trade", () => {
    // December 31, 2023 was a Sunday, and January 1 a holiday.
    const { input: weekend } = oddCases().find((c) => c.about === "a weekend at the end of the year")!;
    const input = { ...weekend, from: day("2023-12-31") };
    const [first, second] = makePlan(input).years;
    expect([first.year, iso(first.on), second.year]).toEqual([2024, "2024-01-02", 2025]);
    const { carryLong } = taxReturn(input.year);
    expect(carryLong).toBe(27_000_00);
    expect(returnFor(input, 2024)).toMatchObject({ short: 0, long: 0, carriedLong: carryLong });
  });
});
