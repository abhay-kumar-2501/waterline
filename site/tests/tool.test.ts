import loadHighs from "highs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { start } from "../app/choices.ts";
import { planFor } from "../app/data/example.ts";
import { idleCash } from "../app/engine/cash.ts";
import { day, iso } from "../app/engine/dates.ts";
import { sum } from "../app/engine/exact.ts";
import { clearDay, worthOf } from "../app/engine/lots.ts";
import { allAtOnce, findPlan, planFrom, type PlanInput } from "../app/engine/plan.ts";
import { groupOf } from "../app/engine/same.ts";
import { untaxedProfit } from "../app/engine/scan.ts";
import { idle, openingPlan } from "../app/engine/story.ts";
import { dollars } from "../app/format.ts";
import { readText } from "../app/privacy/read-file.ts";
import { fromFile, invested, losing, planInput, saleDays, startFor, total, type Client } from "../app/tool/client.ts";
import { answer, blockers, checks, enough, orders, saleOf, swapFor, taxYearOf, usesOf } from "../app/tool/sale.ts";
import { SAMPLES } from "../app/tool/store.ts";

const example = SAMPLES.find((c) => c.from === "example")!;
const file = (rows: readonly string[], asOf = "October 30, 2026") =>
  fromFile(readText([`"Holdings as of ${asOf}"`, "Account Number,Account Name,Symbol,Description,Quantity,Cost Basis,Date Acquired,Market Value", ...rows].join("\n")), "file-1", "Your file");
const lot = (ticker: string, shares: number, cost: number, bought: string, worth: number, account = "1111-2222,Individual") => `${account},${ticker},${ticker},${shares},${cost},${bought},${worth}`;

/** Every number anywhere inside a value. */
const numbersIn = (x: unknown): number[] => (typeof x === "number" ? [x] : x && typeof x === "object" ? Object.values(x).flatMap(numbersIn) : []);
/** A client with everything ticked, nothing ticked, every other purchase ticked and only what the year needs. */
const choices = (c: Client) => {
  const work = startFor(c);
  return [work.ticked, [], work.ticked.filter((_, i) => i % 2), enough(c, work)].map((ticked) => ({ ...work, ticked }));
};

describe("the example, which the website shows too", () => {
  const work = startFor(example);
  it("saves the same on the page about losses", () => {
    const h = saleOf(example, work);
    expect([iso(work.on), h.sold.length, h.saved]).toEqual(["2026-09-30", 10, 12_834_28]);
    expect(answer(h, 10, 2026)).toBe("Selling ten losing purchases saves $12,834.28 of federal tax in 2026");
  });
  it("missed the same on the page about cash", () => {
    const past = idleCash(work.cash.amount, work.cash.since, work.cash.rate);
    expect(past).toEqual(idle);
    expect(past.bills - past.account).toBe(22_237_42);
  });
  it("asks for the same plan", () => {
    const input = planInput(example, work);
    expect(input).toEqual(planFor(start.move));
    expect([openingPlan.total, allAtOnce(input)]).toEqual([50_819_10, 84_761_61]);
  });
});

describe("every sample client", () => {
  it("is there", () => expect(SAMPLES).toHaveLength(150));
  it.each(SAMPLES.map((c) => [c.id, c] as const))("%s adds up", (_, c) => {
    expect(total(c)).toBe(sum(c.lots, worthOf) + sum(c.retirement, (r) => r.worth) + c.cash + c.retirementCash);
    for (const work of choices(c)) {
      const h = saleOf(c, work);
      const uses = usesOf(h);
      expect(numbersIn([h, uses]).every(Number.isFinite)).toBe(true);
      expect(h.sold).toHaveLength(work.ticked.length);
      expect(uses.blocked + uses.profit + uses.income + uses.carried).toBe(h.losses);
      expect(Math.min(uses.blocked, uses.profit, uses.income, uses.carried, uses.postponed)).toBeGreaterThanOrEqual(0);
      expect([-sum(h.sold, (s) => s.gain), sum(h.sold, (s) => s.blocked)].map((n) => n + 0)).toEqual([h.losses, h.blocked]);
      expect(h.before.total - h.after.total).toBe(h.saved);
      const text = [answer(h, losing(c).length, taxYearOf(c)), ...checks(c, work, h).map((n) => n.text), ...orders(c, h, work.on).flat()].join(" ");
      expect(text).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
  it("saves as much with only what the year needs", () => {
    for (const c of SAMPLES) {
      const work = startFor(c);
      expect(saleOf(c, { ...work, ticked: enough(c, work) }).saved).toBeGreaterThanOrEqual(saleOf(c, work).saved - 1_00);
    }
  });
  it("gives the planner every share and every cent of cost", () => {
    for (const c of SAMPLES) {
      const input = planInput(c, startFor(c));
      expect([sum(input.lots, (l) => l.shares) * 1000, sum(input.lots, (l) => l.cost)]).toEqual([sum(c.lots, (l) => l.shares), sum(c.lots, (l) => l.cost)]);
      expect(sum(input.retirement, (r) => r.shares) * 1000).toBe(sum(c.retirement, (r) => r.shares));
      expect(input.reserve).toBeLessThanOrEqual(input.cash);
      expect(sum(Object.values(input.goal), (part) => part)).toBe(1000);
      expect(Number.isFinite(allAtOnce(input))).toBe(true);
    }
  });
  it("shows the profit that is free of tax, also after its year is changed", () => {
    let shown = 0;
    for (const c of SAMPLES)
      for (const wages of [c.year.wages, 40_000_00, 500_000_00]) {
        const work = { ...startFor(c), year: { ...c.year, wages } };
        const free = untaxedProfit(work.year, c.lots, saleDays(c)[0]);
        const note = checks(c, work, saleOf(c, work)).find((n) => n.about === "Profit at 0%");
        expect(note !== undefined).toBe(free >= 50);
        if (note) expect(note.text).toContain(dollars(free));
        if (note) shown++;
      }
    expect(shown).toBeGreaterThan(0);
  });
});

describe("what blocks a loss", () => {
  const client = file([lot("NKE", 100, 14_000, "12/31/2021", 3_540), lot("NKE", 40, 2_000, "10/20/2026", 1_416), lot("AAPL", 100, 8_000, "06/30/2020", 33_302)]);
  const [old, recent] = losing(client).map((l) => l.id);
  const work = startFor(client);
  it("is a recent purchase that is kept, but not one that is sold with it", () => {
    expect(blockers(client, new Set([old, recent])).filter((p) => p.ticker === "NKE")).toEqual([]);
    // 40 of the 100 shares were bought again, so 40% of the loss is blocked.
    expect(saleOf(client, { ...work, ticked: [old] }).blocked).toBe(4_184_00);
    expect(saleOf(client, { ...work, ticked: [old, recent] }).blocked).toBe(0);
  });
  it("ends on the day the warning names", () => {
    const only = { ...work, ticked: [old] };
    const clear = clearDay("NKE", work.on, blockers(client, new Set([old])));
    expect(iso(clear)).toBe("2026-11-20");
    expect(checks(client, only, saleOf(client, only))[0].text).toContain("From November 20 on");
    expect(saleOf(client, { ...only, on: clear }).blocked).toBe(0);
    expect(saleOf(client, { ...only, on: clear - 1 }).blocked).toBeGreaterThan(0);
  });
});

describe("what to buy instead", () => {
  const sells = (...tickers: string[]) => new Set(tickers.map(groupOf));
  it("is never something sold at a loss on the same day", () => {
    for (const c of SAMPLES) {
      const sold = sells(...losing(c).map((l) => l.ticker));
      for (const l of losing(c)) {
        const swap = swapFor(l.ticker, sold);
        if (swap) expect(sold).not.toContain(groupOf(swap.ticker));
      }
    }
  });
  it("is another one when the usual one is sold too", () => {
    expect([swapFor("AAPL", sells("AAPL")), swapFor("AAPL", sells("AAPL", "XLK"))].map((s) => s?.ticker)).toEqual(["XLK", "VGT"]);
  });
});

describe("a file", () => {
  it("starts from its own tax year", () => {
    const old = file([lot("NKE", 300, 42_000, "12/31/2021", 10_620)], "November 14, 2025");
    expect([taxYearOf(old), ...saleDays(old).map(iso)]).toEqual([2025, "2025-11-14", "2025-12-31"]);
    expect(checks(old, startFor(old), saleOf(old, startFor(old))).map((n) => n.about)).toContain("Another year");
  });
  it("with a debt has no cash to move, and the plan leaves the debt alone", () => {
    const debt = file([lot("AAPL", 900, 72_000, "06/30/2020", 299_718), "1111-2222,Individual,Cash,Cash,,,,-45210.10"]);
    const work = startFor(debt);
    const input = planInput(debt, work);
    expect([debt.cash, total(debt) - invested(debt), work.cash.amount, input.cash, input.reserve]).toEqual([-45_210_10, -45_210_10, 0, 0, 0]);
  });
  it("without dates says that a loss may be blocked", () => {
    const undated = file([lot("NKE", 100, 14_000, "", 3_540)]);
    expect(checks(undated, startFor(undated), saleOf(undated, startFor(undated)))[0].about).toBe("Not in the file");
  });
});

it("never keeps back more cash than there is", () => {
  const work = startFor(example);
  expect(planInput(example, { ...work, reserve: 500_000_00 }).reserve).toBe(work.cash.amount);
  expect(planInput(example, { ...work, cash: { ...work.cash, amount: 0 } }).reserve).toBe(0);
});

describe("a plan for a client", () => {
  // The solver takes seconds, and longer on a busy computer.
  vi.setConfig({ testTimeout: 120_000 });
  let highs: Awaited<ReturnType<typeof loadHighs>>;
  beforeAll(async () => void (highs = await loadHighs()));
  const solve = (input: PlanInput) => {
    const { trades, within } = findPlan(highs, input);
    return planFrom(input, trades, within);
  };
  const reinvested = Array.from({ length: 60 }, (_, i) => {
    const [y, m, d] = iso(day("2021-01-15") + i * 30).split("-");
    const shares = 1.5 + (i % 7) / 8;
    return lot("VTI", shares, 300 + 10 * i, `${m}/${d}/${y}`, Math.round(shares * 330));
  });
  const half = file([lot("BRK-A", 0.5, 300_000, "06/30/2020", 370_000)]);
  it.each([
    ["no cash", SAMPLES.find((c) => c.cash === 0)!],
    ["nothing worth less than it cost", SAMPLES.find((c) => !losing(c).length)!],
    ["60 small purchases with parts of shares", file([...reinvested, lot("AAPL", 100.5, 8_000, "06/30/2020", 33_468), lot("SPY", 12.25, 5_000, "06/30/2021", 9_300, "3333-4444,Roth IRA")])],
    ["half a share", half],
  ])("sells no more than there is, within the limit: %s", (_, c) => {
    const input = planInput(c, startFor(c));
    const plan = solve(input);
    expect(numbersIn(plan).every(Number.isFinite)).toBe(true);
    for (const l of input.lots) expect(sum(plan.years.flatMap((y) => y.sold).filter((s) => s.lot.id === l.id), (s) => s.shares)).toBeLessThanOrEqual(l.shares);
    expect(sum(plan.years, (y) => y.added)).toBe(plan.total);
    expect(Math.max(...plan.years.map((y) => y.added))).toBeLessThanOrEqual(input.limit);
  });
  it("sells half a share in one go once the limit covers its tax", () => {
    const work = startFor(half);
    const plan = solve(planInput(half, { ...work, move: { ...work.move, limit: 100_000_00 } }));
    expect(plan.years.at(-1)!.placed).toBeGreaterThan(0.99);
  });
});
