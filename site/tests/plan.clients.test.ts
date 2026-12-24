import loadHighs from "highs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { anyFile, anyProfits, fileCase, largeFile, oddCases, sampleCase, type Case } from "../checks/clients.ts";
import { start } from "../app/choices.ts";
import { PENSION, planFor, YEAR } from "../app/data/example.ts";
import { day, iso, isTradingDay, WASH_DAYS, yearOf } from "../app/engine/dates.ts";
import { sum } from "../app/engine/exact.ts";
import { allAtOnce, atOnceIn, corners, findPlan, isDone, planFrom, returnFor, worthIn, type Plan, type PlanInput, type Trade } from "../app/engine/plan.ts";
import { priceToday, TICKERS } from "../app/engine/market.ts";
import { groupOf } from "../app/engine/same.ts";
import { taxReturn, type Return } from "../app/engine/tax.ts";
import { generator } from "../app/random.ts";
import { readText } from "../app/privacy/read-file.ts";
import { fromFile, planInput, startFor, total } from "../app/tool/client.ts";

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
    // Two to six seconds on a computer with nothing else to do. The machine that runs the tests may be slower and busy.
    ["300", largeFile(300, 30, generator(1)), 20_000],
    ["5,000", largeFile(5_000, 40, generator(5)), 45_000],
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

/** The most tax that selling everything at once adds to any one year: also to later ones, whose losses from before it uses up. */
function dearestAtOnce(input: PlanInput): number {
  let { total, carryShort, carryLong } = atOnceIn(input);
  let most = total - taxReturn(returnFor(input, yearOf(input.from))).total;
  for (let year = yearOf(input.from) + 1; year <= input.finish; year++) {
    const without = returnFor(input, year);
    ({ total, carryShort, carryLong } = taxReturn({ ...without, carriedShort: carryShort, carriedLong: carryLong }));
    most = Math.max(most, total - taxReturn(without).total);
  }
  return most;
}

describe("profits on what was bought within a year", () => {
  it("are taxed along a line whose corners are all found", () => {
    // Wages of $240,000 leave room for $197,000 more before the rate goes from 27.8% to 35.8%.
    const alone = { ...YEAR, long: 0 };
    const tax = (short: number) => taxReturn({ ...alone, short }).total - taxReturn(alone).total;
    for (const end of [207_147_71, 900_000_00]) {
      const found = corners(tax, 0, end);
      expect(found.length).toBeLessThan(30);
      for (let at = 0; at <= end; at += 1_234_56) {
        const next = found.findIndex(([x]) => x >= at) || 1;
        const [[a, low], [b, high]] = [found[next - 1], found[next]];
        expect(Math.abs(low + ((high - low) * (at - a)) / (b - a) - tax(at))).toBeLessThan(50);
      }
    }
  });
  const odd = (about: string) => oddCases().find((c) => c.about === about)!.input;
  it("are taken when their tax fits the limit", () => {
    const input = odd("a short-term profit that fits the limit");
    const plan = makePlan(input);
    // $50,000 taxed like wages. Waiting until it is long-term would leave $200,000 in one stock for a year.
    expect(allAtOnce(input)).toBe(plan.years[0].added);
    expect(plan.years[0].added).toBeGreaterThan(9_000_00);
    expect(isDone(plan.years[0])).toBe(true);
  });
  it("never make a plan slower than selling everything at once", () => {
    for (let i = 0; i < 25; i++) {
      const { whole, between, pick } = generator(70 + i);
      const all = Array.from({ length: whole(1, 4) }, (_, k) => {
        const worth = whole(5, 300) * 1000;
        return { id: `${k}`, ticker: ["NVDA", "AAPL", "MSFT", "DIS"][k], bought: day("2026-09-30") - pick([whole(40, 300), whole(400, 3_000)]), shares: worth, cost: Math.round(between(0.4, 1.6) * priceToday(["NVDA", "AAPL", "MSFT", "DIS"][k]) * (worth / 1000)) };
      });
      const input: PlanInput = { ...planFor({ ...start.move, finish: 2028 }, { ...YEAR, short: whole(-40, 40) * 1_000_00, long: whole(-40, 40) * 1_000_00, carriedLong: pick([0, 30_000_00]) }), lots: all, retirement: [], cash: 0, reserve: 0, recent: [], limit: 0 };
      const limit = Math.max(0, dearestAtOnce(input)) + 100;
      const [first] = makePlan({ ...input, limit }).years;
      // Only what is too little for another share, or for a purchase, may stay in cash.
      expect([i, first.holdings]).toEqual([i, expect.not.objectContaining({ [all[0].ticker]: expect.anything() })]);
      expect(sum(first.sold, (t) => t.shares)).toBe(sum(all, (l) => l.shares));
    }
  });
});

describe("how far from the best a plan can be", () => {
  it("does not grow because two proofs differ by a cent of rounding", () => {
    const dice = generator(930_866);
    const input = planFor({ finish: dice.whole(2026, 2031), limit: dice.whole(0, 60) * 1_000_00, lastWages: dice.whole(2026, 2031), pension: PENSION }, anyProfits(dice));
    expect(makePlan(input).within).toBeLessThan(10_000_00);
  });
  it("is always a sum, also when the solver cannot finish a proof", () => {
    const dice = generator(850_000 + 42 * 7919);
    expect(makePlan(fileCase(anyFile(dice), dice).input).within).toBeLessThan(10_000_00);
  });
});

describe("losses from earlier years", () => {
  it("are the client's own, and no saving of the plan", () => {
    const input = oddCases().find((c) => c.about === "in place, with losses from earlier years")!.input;
    const plan = makePlan(input);
    expect(plan.years.map((y) => [y.sold.length, y.added])).toEqual(plan.years.map(() => [0, 0]));
    expect(plan.total).toBe(0);
    // $3,000 of them lowers the tax on wages every year, with or without a plan.
    expect(plan.years.map((y) => y.taxes.carriedLong)).toEqual([100_000_00, 97_000_00, 94_000_00, 91_000_00]);
    expect(plan.years.map((y) => returnFor(input, y.year).carriedLong)).toEqual([100_000_00, 97_000_00, 94_000_00, 91_000_00]);
  });
  it("are kept apart, the short-term ones first", () => {
    const input = planFor({ ...start.move, finish: 2029 }, { ...YEAR, long: 0, carriedShort: 5_000_00, carriedLong: 4_000_00 });
    expect([2026, 2027, 2028, 2029, 2030].map((year) => returnFor(input, year)).map((r) => [r.carriedShort, r.carriedLong])).toEqual([[5_000_00, 4_000_00], [2_000_00, 4_000_00], [0, 3_000_00], [0, 0], [0, 0]]);
  });
  it("cost tax when the plan uses them up", () => {
    // Without the plan they would have lowered the tax of later years, so a limit of nothing leaves them alone.
    const base = oddCases().find((c) => c.about === "losses of both kinds from earlier years")!.input;
    for (const limit of [0, 500_00, 2_000_00]) {
      const input = { ...base, limit };
      const plan = makePlan(input);
      expect(broken(input, plan)).toEqual([]);
      plan.years.forEach((y) => expect(y.added).toBe(taxReturn(y.taxes).total - taxReturn(returnFor(input, y.year)).total));
    }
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

const HEAD = "Account Number,Account Name,Symbol,Quantity,Cost Basis,Date Acquired,Market Value\n";
/** What the planner is asked about a file, with this much tax allowed in a year. */
const asked = (rows: string, limit: number): PlanInput => {
  const client = fromFile(readText(`Positions as of 12/22/2026\n${HEAD}${rows}`), "file", "Your file");
  const work = startFor(client);
  return planInput(client, { ...work, move: { ...work.move, limit } });
};

describe("moving everything at once", () => {
  const apple = "1234-5678,Individual,AAPL,800,60000,03/01/2020,200000\n";
  const nike = "1234-5678,Individual,NKE,500,90000,03/01/2022,40000\n";
  it("gets nothing for a loss that a retirement account blocks into the next year", () => {
    const bought = "8765-4321,Roth IRA,NKE,500,45000,12/10/2026,40000\n";
    expect(allAtOnce(asked(apple + nike + bought, 5_000_00))).toBe(allAtOnce(asked(apple, 5_000_00)));
    expect(allAtOnce(asked(apple + nike, 5_000_00))).toBeLessThan(allAtOnce(asked(apple, 5_000_00)));
  });
  it("matches a blocked loss to the shares that were bought first, also when purchases are put together", () => {
    // Twelve small purchases, the first of them far dearer. The retirement account bought as many shares as that one has.
    const rows = Array.from({ length: 12 }, (_, i) => `1234-5678,Individual,NKE,10,${i ? 900 : 20_000},0${1 + (i % 9)}/${10 + i}/202${i < 9 ? 1 : 2},800\n`).join("");
    const bought = "8765-4321,Roth IRA,NKE,10,800,12/10/2026,800\n";
    const without = rows.slice(rows.indexOf("\n") + 1);
    const input = asked(apple + rows + bought, 5_000_00);
    expect(input.lots.some((l) => l.of)).toBe(true);
    expect(allAtOnce(input)).toBe(allAtOnce(asked(apple + without, 5_000_00)));
  });
  it("gets nothing for a loss in a fund on the index that is bought the same day", () => {
    const most = "1234-5678,Individual,VOO,500,200000,03/01/2020,300000\n";
    const twin = "1234-5678,Individual,IVV,50,40000,03/01/2022,30000\n";
    expect(allAtOnce(asked(apple + most + twin, 5_000_00))).toBe(allAtOnce(asked(apple + most, 5_000_00)));
  });
});

describe("purchases that are put together", () => {
  it("do not hide a large holding that no year has room for", () => {
    const { whole } = generator(11);
    const small = Array.from({ length: 300 }, (_, i) => {
      const worth = whole(20_000, 90_000);
      return `1234-5678,Individual,${TICKERS.filter((t) => t !== "NVDA")[i % 40]},100,${worth - whole(-9_000, 9_000)},0${whole(1, 9)}/15/202${whole(1, 5)},${worth}\n`;
    }).join("");
    const nvidia = [1, 2, 3].map((i) => `1234-5678,Individual,NVDA,7000,120000,0${i}/15/2020,1350000\n`).join("");
    const input = asked(small + nvidia, 413_000_00);
    expect(input.lots.filter((l) => l.ticker === "NVDA" && !l.whole)).toHaveLength(3);
    expect(makePlan(input).years.at(-1)!.placed).toBeGreaterThan(0.99);
  });
});

describe("a solver that crashes", () => {
  it("is not taken for one that found nothing", async () => {
    // One of its own, because it is of no use afterwards.
    const own = await loadHighs();
    const { input } = fileCase(largeFile(60, 8, generator(3)));
    let runs = 0;
    const crashing = Object.create(own, {
      withModel: {
        value: (model: Parameters<typeof own.withModel>[0], use: (solver: unknown) => unknown) =>
          own.withModel(model, (solver) =>
            use(
              new Proxy(solver, {
                get(target, key) {
                  const found = Reflect.get(target, key, target) as unknown;
                  if (key === "run")
                    return (...args: Parameters<typeof solver.run>) => {
                      if (++runs > 3) throw new WebAssembly.RuntimeError("Aborted()");
                      return target.run(...args);
                    };
                  return typeof found === "function" ? found.bind(target) : found;
                },
              }),
            ),
          ),
      },
    }) as typeof own;
    expect(() => findPlan(crashing, input)).toThrow("Aborted()");
    expect(runs).toBe(4);
  });
});
