import loadHighs from "highs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { start } from "../app/choices.ts";
import { GOAL, PENSION, planFor, YEAR } from "../app/data/example.ts";
import library from "../app/data/plans.json" with { type: "json" };
import { iso, WASH_DAYS } from "../app/engine/dates.ts";
import { FIRST, LAST, LIMITS, lookUp } from "../app/engine/library.ts";
import type { Status } from "../app/engine/law.ts";
import { findPlan, planFrom, returnFor, type Move, type PlanInput, type Trade } from "../app/engine/plan.ts";
import { heaviest, medicare, premiumsAfter } from "../app/engine/reasons.ts";
import { groupOf } from "../app/engine/same.ts";
import { stages } from "../app/engine/stages.ts";
import { atOnce, openingPlan } from "../app/engine/story.ts";
import { taxReturn } from "../app/engine/tax.ts";

let highs: Awaited<ReturnType<typeof loadHighs>>;
beforeAll(async () => void (highs = await loadHighs()));
const makePlan = (input: PlanInput) => {
  const { trades, within } = findPlan(highs, input);
  return planFrom(input, trades, within);
};
// The solver takes seconds, and longer on a busy computer.
vi.setConfig({ testTimeout: 120_000 });

describe("the opening plan", () => {
  it("is what the planner finds today", () => {
    expect(makePlan(planFor(start.move))).toEqual(openingPlan);
  });
  it("costs less than moving at once", () => {
    expect([openingPlan.total, atOnce]).toEqual([50_819_10, 84_761_61]);
    // The planner finds the same amount when it has to do everything on the first date.
    expect(lookUp(library, planFor({ finish: 2026, lastWages: 2026, limit: 90_000_00, pension: PENSION }))!.total).toBe(atOnce);
    expect(openingPlan.years.map((y) => iso(y.on))).toEqual(["2026-10-19", "2027-01-04", "2028-01-03", "2029-01-02"]);
    expect(openingPlan.years.every((y) => y.added <= start.move.limit)).toBe(true);
  });
  it("draws every dollar at every date", () => {
    const { bands } = stages(planFor(start.move), openingPlan);
    const totals = openingPlan.years.concat(openingPlan.years[0]).map((_, stage) => bands.reduce((a, b) => a + b.values[stage], 0));
    // Tax is paid from income, so the money itself neither grows nor shrinks.
    expect(new Set(totals)).toEqual(new Set([2_307_820_10]));
  });
});

describe("the library", () => {
  it("has a plan within the limit for every position of the controls", () => {
    for (let finish = FIRST; finish <= LAST; finish++) {
      for (let lastWages = FIRST; lastWages <= LAST; lastWages++) {
        for (const limit of LIMITS) {
          const plan = lookUp(library, planFor({ finish, lastWages, limit, pension: PENSION }))!;
          expect(plan.years.map((y) => y.year)).toEqual(Array.from({ length: finish - FIRST + 1 }, (_, i) => FIRST + i));
          expect(Math.max(...plan.years.map((y) => y.added))).toBeLessThanOrEqual(limit);
        }
      }
    }
  });
  it("holds the opening plan", () => {
    expect(lookUp(library, planFor(start.move))).toEqual(openingPlan);
  });
  it.each<Move>([
    { finish: 2026, limit: 63_000_00, lastWages: 2026, pension: PENSION },
    { finish: 2028, limit: 9_000_00, lastWages: 2028, pension: 0 },
    { finish: 2030, limit: 22_000_00, lastWages: 2026, pension: PENSION },
  ])("holds what the solver finds: %o", (move) => {
    expect(makePlan(planFor(move))).toEqual(lookUp(library, planFor(move)));
  });
  it("says nothing about another family's income", () => {
    expect(lookUp(library, planFor(start.move, { ...YEAR, wages: YEAR.wages + 100 }))).toBeUndefined();
    expect(lookUp(library, planFor({ ...start.move, pension: PENSION + 100 }))).toBeUndefined();
  });
});

describe("what the plan does outside the tax return", () => {
  it("steps up Medicare premiums by the table for 2026", () => {
    // What each person pays a month on top, for doctors (Part B) and for drugs (Part D), and the income above which they do.
    const extra = [[81.2, 14.5], [202.9, 37.5], [324.6, 60.4], [446.3, 83.3], [487, 91]].map(([doctors, drugs]) => Math.round((doctors + drugs) * 100));
    const above: Record<Status, number[]> = {
      joint: [218_000, 274_000, 342_000, 410_000],
      single: [109_000, 137_000, 171_000, 205_000],
      head: [109_000, 137_000, 171_000, 205_000],
    };
    const family = planFor(start.move);
    for (const status of ["joint", "single", "head"] as const) {
      const people = status === "joint" ? 2 : 1;
      const yearly = (income: number) => premiumsAfter({ ...family, year: { ...YEAR, status } }, income);
      above[status].forEach((line, i) => {
        expect(yearly(line * 100)).toBe(i ? extra[i - 1] * 12 * people : 0);
        expect(yearly(line * 100 + 1)).toBe(extra[i] * 12 * people);
      });
      // The last step starts at its line, not above it.
      const top = (status === "joint" ? 750_000 : 500_000) * 100;
      expect([yearly(top - 1), yearly(top)]).toEqual([extra[3] * 12 * people, extra[4] * 12 * people]);
    }
  });
  it("says what the opening plan would do to those premiums", () => {
    const text = medicare(planFor(start.move), openingPlan);
    expect(text.match(/\$\d+(,\d{3})*/g)).toEqual(["$218,000", "$9,240", "$6,941", "$9,240", "$2,297", "$13,096"]);
    // Without the profit, wages alone stay in the first step, and the later years stay below it.
    const input = planFor(start.move);
    const plain = (year: number) => premiumsAfter(input, taxReturn(returnFor(input, year)).income);
    const added = openingPlan.years.map((y) => premiumsAfter(input, y.tax.income) - plain(y.year));
    expect(added.reduce((a, b) => a + b, 0)).toBe(9_240_00);
  });
  it("finds the year in which tax weighs most on what comes in", () => {
    const worst = heaviest(planFor(start.move), openingPlan)!;
    expect([worst.year, worst.tax, worst.added, worst.comesIn]).toEqual([2028, 17_280_85, 14_999_45, 68_214_00]);
  });
});

describe("any other plan", () => {
  it.each([
    { finish: 2026, limit: 0, lastWages: 2026, pension: 0 },
    { finish: 2027, limit: 40_000_00, lastWages: 2031, pension: 0 },
    { finish: 2031, limit: 5_000_00, lastWages: 2028, pension: 80_000_00 },
  ])("keeps its promises: %o", (move) => {
    const input = planFor(move, { ...YEAR, status: "single" });
    const plan = makePlan(input);
    const bought = [...input.recent, ...plan.years.flatMap((y) => [...y.bought, ...y.retirement.bought].map((b) => ({ ...b, day: y.on })))];
    for (const y of plan.years) {
      expect(y.added).toBeLessThanOrEqual(move.limit);
      expect(y.holdings.CASH).toBeGreaterThanOrEqual(input.reserve);
      const again = (sold: readonly Trade[], bought: readonly Trade[]) => sold.filter((s) => bought.some((b) => b.ticker === s.ticker));
      expect([...again(y.sold, [...y.bought, ...y.retirement.bought]), ...again(y.retirement.sold, y.retirement.bought)]).toEqual([]);
      for (const t of [...y.sold, ...y.bought, ...y.retirement.sold, ...y.retirement.bought]) expect(t.shares % 1000).toBe(0);
      for (const b of [...y.bought, ...y.retirement.bought]) expect(b.ticker in GOAL).toBe(true);
      for (const s of y.sold.filter((x) => x.gain < 0))
        expect(bought.filter((b) => groupOf(b.ticker) === groupOf(s.ticker) && Math.abs(b.day - y.on) <= WASH_DAYS)).toEqual([]);
    }
  });
});
