import { describe, expect, it } from "vitest";
import { blocks, type Block } from "../app/charts/TaxChart.tsx";
import { SALES } from "../app/charts/WashChart.tsx";
import { LOTS, PENSION, RECENT, REINVESTED, worthToday, YEAR } from "../app/data/example.ts";
import { day, isTradingDay, moveTo } from "../app/engine/dates.ts";
import { owedLater, extraLater, freeProfit, harvest, whyMore } from "../app/engine/harvest.ts";
import { TODAY } from "../app/engine/market.ts";
import { slices, taxFromSlices } from "../app/engine/slices.ts";
import { taxReturn, type Return } from "../app/engine/tax.ts";
import { generator } from "../app/random.ts";

const nothing: Return = { status: "joint", wages: 0, interest: 0, dividends: 0, qualified: 0, short: 0, long: 0, carriedShort: 0, carriedLong: 0 };
const bill = (r: Partial<Return>) => taxReturn({ ...nothing, ...r });

describe("a tax return, against figures worked out by hand from the 2026 tables", () => {
  it("taxes wages band by band", () => {
    // $33,900 after the deduction: 10% of 12,400 and 12% of 21,500.
    expect(bill({ status: "single", wages: 50_000_00 }).total).toBe(3_820_00);
    expect(bill({ status: "single", wages: 16_100_00 }).total).toBe(0);
  });
  it("puts long-term profit on top, at 0% and then 15%", () => {
    // $67,800 of ordinary income costs 7,640. Of the profit, 31,100 is free and 18,900 pays 15%.
    expect(bill({ wages: 100_000_00, long: 50_000_00 }).total).toBe(10_475_00);
  });
  it("adds 3.8% on investment income above $200,000", () => {
    expect(bill({ status: "single", wages: 300_000_00, long: 100_000_00 })).toMatchObject({ regular: 83_134_25, minimum: 0, surtax: 3_800_00, total: 86_934_25 });
  });
  it("uses $3,000 of a loss and carries the rest", () => {
    expect(bill({ wages: 100_000_00, long: -10_000_00 })).toMatchObject({ againstIncome: 3_000_00, carryLong: 7_000_00, total: 7_280_00 });
  });
  it("keeps short-term and long-term losses apart when they are carried", () => {
    expect(bill({ wages: 100_000_00, short: -4_000_00, long: -10_000_00 })).toMatchObject({ carryShort: 1_000_00, carryLong: 10_000_00 });
    expect(bill({ wages: 100_000_00, short: 4_000_00, long: -10_000_00 })).toMatchObject({ carryShort: 0, carryLong: 3_000_00 });
  });
  it("adds the minimum tax to a very large profit", () => {
    expect(bill({ wages: 100_000_00, long: 2_000_000_00 })).toMatchObject({ regular: 375_680_00, minimum: 18_360_00, surtax: 70_300_00, total: 464_340_00 });
  });
});

const { whole, pick, chance, size } = generator(7);
const money = (most: number) => (chance(0.25) ? 0 : Math.floor(size(1, most * 100)));
function randomReturn(): Return {
  const dividends = money(400_000);
  return {
    status: pick(["joint", "single", "head"] as const),
    wages: money(1_500_000),
    interest: money(100_000),
    dividends,
    qualified: whole(0, dividends),
    short: money(500_000) * pick([-1, 1]),
    long: money(2_000_000) * pick([-1, 1]),
    carriedShort: chance(0.6) ? 0 : money(300_000),
    carriedLong: chance(0.6) ? 0 : money(300_000),
  };
}

describe("the second method", () => {
  it("agrees to the cent on 20,000 random returns", () => {
    for (let i = 0; i < 20_000; i++) {
      const r = randomReturn();
      if (taxFromSlices(r) !== taxReturn(r).total) throw new Error(`${taxFromSlices(r)} and ${taxReturn(r).total}: ${JSON.stringify(r)}`);
    }
  });
  it("draws every dollar of income once, in order", () => {
    const { slices: all, income } = slices(YEAR);
    expect(all[0].from).toBe(0);
    expect(all.at(-1)!.to).toBe(income);
    for (let i = 1; i < all.length; i++) expect(all[i].from).toBe(all[i - 1].to);
  });
});

describe("the picture of a tax year", () => {
  const area = (all: readonly Block[]) => all.reduce((a, b) => a + (b.to - b.from) * (b.rate + b.extra), 0) / 1000;
  it("covers exactly the tax, before and after any losses", () => {
    for (let i = 0; i < 5_000; i++) {
      const before = randomReturn();
      const after = { ...before, short: before.short - money(200_000), long: before.long - money(400_000) };
      const [was, is] = blocks(before, after);
      for (const [drawn, r] of [[was, before], [is, after]] as const) {
        // The alternative minimum tax is not drawn, and the note above the chart says how much it is.
        const { regular, surtax } = taxReturn(r);
        if (Math.abs(area(drawn) - regular - surtax) > 1.01) throw new Error(JSON.stringify([area(drawn), regular, surtax, r]));
      }
      // Nothing is drawn twice, and losses never add a block outside the old ones.
      for (const drawn of [was, is]) for (let k = 1; k < drawn.length; k++) expect(drawn[k].from).toBeGreaterThanOrEqual(drawn[k - 1].to);
      expect(is.at(-1)?.to ?? 0).toBeLessThanOrEqual(was.at(-1)?.to ?? 0);
    }
  });
});

describe("the date of the sale", () => {
  const [first, last] = SALES;
  it("always lands on a day the market is open", () => {
    for (let from = first; from <= last; from++) for (let to = first - 40; to <= last + 40; to++) {
      const d = moveTo(to, from, SALES);
      if (!isTradingDay(d) || d < first || d > last) throw new Error(`${from} to ${to} gives ${d}`);
    }
  });
  it("steps over weekends and holidays in both directions", () => {
    const [before, after] = [day("2026-11-25"), day("2026-11-27")];
    expect([moveTo(before + 1, before, SALES), moveTo(after - 1, after, SALES)]).toEqual([after, before]);
    expect([moveTo(last + 1, last, SALES), moveTo(first - 1, first, SALES)]).toEqual([last, first]);
  });
});

describe("the example's losses", () => {
  const losers = LOTS.filter((l) => worthToday(l) < l.cost);
  const h = harvest(YEAR, losers, TODAY, [...RECENT, ...REINVESTED]);
  const retired: Return = { ...YEAR, wages: PENSION, long: 0 };
  it("save what the site says they save", () => {
    expect([h.before.total, h.after.total, h.saved]).toEqual([50_595_49, 37_761_21, 12_834_28]);
    expect(h.parts).toEqual({ profits: 9_600_00, income: 688_28, surtax: 2_546_00, minimum: 0 });
    expect(h.losses).toBe(149_025_00);
  });
  it("split into parts and leftovers that add up", () => {
    const { profits, income, surtax, minimum } = h.parts;
    expect(profits + income + surtax + minimum).toBe(h.saved);
    expect(h.losses).toBe(h.blocked + h.counted);
    expect(h.counted).toBe(YEAR.long + h.after.againstIncome + h.left);
  });
  it("leave tax to pay when the new shares are sold", () => {
    expect([extraLater(h) + h.left, h.left, extraLater(h)]).toEqual([149_025_00, 78_526_55, 70_498_45]);
    expect([owedLater(h, YEAR), owedLater(h, retired)]).toEqual([13_253_71, 1_141_87]);
    // Two years of 0% room are enough for all of it.
    const half: Return = { ...retired, long: Math.ceil(extraLater(h) / 2) };
    expect(taxReturn(half).total - taxReturn(retired).total).toBe(0);
  });
  it("leave room for untaxed profit in a year without wages, counting what was already taken", () => {
    // The deduction and the 0% bracket together, less all of the year's income. A few cents more round to no tax.
    const room = (r: Return) => 32_200_00 + 98_900_00 - r.wages - r.interest - r.dividends - r.short - r.long;
    for (const r of [retired, { ...YEAR, wages: 0 }, { ...YEAR, wages: 0, long: 0, short: 5_000_00 }]) {
      expect(freeProfit(r) - room(r)).toBeGreaterThanOrEqual(0);
      expect(freeProfit(r) - room(r)).toBeLessThanOrEqual(3);
    }
  });
  it("can cost more later than they save now, for one of three reasons", () => {
    const why = (part: Partial<Return>) => {
      const year = { ...YEAR, ...part };
      const sale = harvest(year, losers, TODAY, [...RECENT, ...REINVESTED]);
      expect(owedLater(sale, year)).toBeGreaterThan(sale.saved);
      return whyMore(sale, year);
    };
    // Most of the profit cancelled now would have been taxed at 0%, and the later one is taxed at 15%.
    expect(why({ wages: 60_000_00 })).toBe("rate");
    // The later profit lifts their income over $250,000.
    expect(why({ wages: 200_000_00, long: 20_000_00 })).toBe("surtax");
    // A very large profit beside modest wages brings on the alternative minimum tax.
    expect(why({ status: "single", wages: 150_000_00, long: 400_000_00 })).toBe("minimum");
  });
  it("cost no more later than they saved, on a better date", () => {
    const clean = harvest(YEAR, losers, day("2026-10-19"), RECENT);
    expect([clean.blocked, clean.saved, owedLater(clean, YEAR), owedLater(clean, retired)]).toEqual([0, 12_834_28, 12_596_00, 617_10]);
  });
});
