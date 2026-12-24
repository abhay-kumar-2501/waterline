import { describe, expect, it } from "vitest";
import { CASH, CASH_RATE, CASH_SINCE, HOLDINGS, LOTS, wealth, YEAR } from "../app/data/example.ts";
import { CLIENTS, sampleClients } from "../app/data/samples.ts";
import { idleCash, stateTaxToSwitch, yearAhead } from "../app/engine/cash.ts";
import { mulDiv } from "../app/engine/exact.ts";
import { compare, companyName, companyOf, FUNDS, lookThrough, WHOLE } from "../app/engine/funds.ts";
import { byTerm, sell } from "../app/engine/lots.ts";
import { DATES, DAYS, priceToday, TICKERS, TODAY, worthOn } from "../app/engine/market.ts";
import { BILLS_EACH, enough, scan } from "../app/engine/scan.ts";
import { gain, largest } from "../app/engine/story.ts";
import { taxReturn } from "../app/engine/tax.ts";
import { numberIn } from "../app/format.ts";
import { gainOn, heightOf } from "../app/scene/layout.ts";

describe("whole-number arithmetic", () => {
  it("rounds halves away from zero and never overflows", () => {
    expect([mulDiv(5, 1, 2), mulDiv(-5, 1, 2), mulDiv(7, 1, 3), mulDiv(9_007_199_254_740_991, 1000, 1000)]).toEqual([3, -3, 2, 9_007_199_254_740_991]);
  });
  it("counts shares from before a split", () => {
    // Apple closed at $364.80 on June 30, 2020, before each share became four.
    expect(worthOn("AAPL", 4_000, DATES.indexOf("2020-06-30"))).toBe(364_80);
    expect(worthOn("AAPL", 1_000, DATES.length - 1)).toBe(priceToday("AAPL"));
  });
  it("reads an amount as it was typed, with its sign", () => {
    expect(["$1,250", "1250.50", " 0 ", "-46,100", "\u221246,100", "$-5", "(46,100)", "0.5%"].map(numberIn)).toEqual([1250, 1250.5, 0, -46_100, -46_100, -5, -46_100, 0.5]);
    expect(["", "-", "abc", "1.2.3", "."].map(numberIn)).toEqual([null, null, null, null, null]);
  });
});

describe("the opening scene", () => {
  it("shows a purchase from the day it is made, even before its price has moved", () => {
    const days = LOTS.map((l) => DAYS.findIndex((_, i) => gainOn(l, i) !== null));
    LOTS.forEach((l, i) => {
      expect(gainOn(l, days[i])).toBe(0);
      if (days[i]) expect(heightOf(gainOn(l, days[i] - 1), 1)).toBe(0);
      expect(heightOf(gainOn(l, days[i]), 0.001)).toBeGreaterThan(0);
    });
  });
});

describe("idle cash", () => {
  it("compares bills with the account since June 2023", () => {
    const { bills, account, quarters } = idleCash(CASH, DATES.indexOf(CASH_SINCE), CASH_RATE);
    expect([bills, account, quarters.length]).toEqual([22_282_99, 45_57, 13]);
    expect(yearAhead(CASH, CASH_RATE)).toBe(5_754_37);
  });
  it("earns nothing on nothing", () => expect(idleCash(0, 0, 1)).toMatchObject({ bills: 0, account: 0 }));
  it("finds the state tax above which bills keep more than an account that pays better", () => {
    // After federal tax, the account is ahead by exactly the part of its interest that this much state tax would take.
    for (const rate of [430, 450, 500, 600]) {
      const [account, bills] = [Math.round((CASH * rate) / 10_000), yearAhead(CASH, 0)];
      const kept = (interest: number) => interest - (taxReturn({ ...YEAR, interest: YEAR.interest + interest }).total - taxReturn(YEAR).total);
      expect(stateTaxToSwitch(CASH, rate, YEAR)).toBeCloseTo((kept(account) - kept(bills)) / account, 6);
    }
    expect(stateTaxToSwitch(CASH, 400, YEAR)).toBeLessThan(0);
  });
});

describe("looking inside funds", () => {
  const f = (t: string) => FUNDS.get(t)!;
  it("adds up the weights funds share", () => {
    const pairs = [["SPY", "QQQ"], ["VOO", "VTI"], ["XLK", "SMH"], ["VOO", "IVV"]].map(([a, b]) => Math.round((compare(f(a), f(b)).same / WHOLE) * 1e4) / 100);
    expect(pairs).toEqual([55.85, 89.2, 46.58, 99.78]);
    expect(compare(f("SPY"), f("QQQ")).same).toBe(compare(f("QQQ"), f("SPY")).same);
  });
  it("never finds more than the whole fund", () => {
    for (const fund of FUNDS.values()) {
      const all = [...fund.weights.values()].reduce((a, b) => a + b, 0);
      expect(compare(fund, fund).same).toBe(all);
      expect(all).toBeLessThanOrEqual(WHOLE * 1.001);
    }
  });
  it("shows how loosely some replacements fit", () => {
    // Two fifths of the fund that replaces Nike is Amazon and Tesla, and the media fund that replaces Disney holds some.
    const weigh = (fund: string, name: string) => (f(fund).weights.get(companyOf(name) ?? [...f(fund).weights.keys()].find((c) => companyName(c) === name)!) ?? 0) / WHOLE;
    expect(weigh("XLY", "AMZN") + weigh("XLY", "Tesla")).toBeCloseTo(0.4, 1);
    expect(weigh("XLC", "DIS")).toBeGreaterThan(0.01);
  });
  it("finds the example's largest company", () => {
    const owned = lookThrough(HOLDINGS);
    expect(largest).toEqual({ name: "Nvidia", total: 298_433_50, ways: 3 });
    expect({ name: companyName(owned[0].company), total: owned[0].total, ways: owned[0].through.length }).toEqual(largest);
    const inside = owned.reduce((a, e) => a + e.total, 0);
    expect(inside).toBeLessThan(wealth);
    expect([wealth, gain]).toEqual([2_307_820_10, 634_317_35]);
  });
});

const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

describe("150 sample clients", () => {
  const all = sampleClients();
  const { findings, purchases } = scan(all);
  it("are the same every time, with the example among them", () => {
    expect(all).toHaveLength(CLIENTS);
    expect(new Set(all.map((h) => h.code)).size).toBe(CLIENTS);
    expect(sampleClients()).toEqual(all);
    const known = findings.filter((f) => f.sample.known);
    expect(known.map((f) => [f.saved, f.interest, f.kept, f.gain, f.sales.length])).toEqual([[12_834_28, 5_754_37, 4_154_65, 16_988_93, 10]]);
  });
  it("have as many tax bills as the page about tax losses says", () => {
    expect([CLIENTS, CLIENTS * BILLS_EACH, sum(findings.map((f) => f.agree))]).toEqual([150, 600, 600]);
  });
  it("have prices for everything they own", () => {
    for (const h of all) for (const l of h.lots) expect(TICKERS.includes(l.ticker) && l.cost > 0 && l.shares > 0).toBe(true);
    expect(purchases).toBe(all.reduce((n, h) => n + h.lots.length, 0));
  });
  it("know which of their sales can go today, and which wait for a purchase to grow old", () => {
    for (const f of findings) {
      const counts = (on: number, sales = f.sales) => sum(sales.flatMap((s) => sell([s.lot], on, f.sample.recent)).map((s) => s.blocked));
      const now = f.sales.filter((s) => s.on <= TODAY);
      expect(f.waiting).toBe(f.sales.length - now.length);
      expect(counts(TODAY, now)).toBe(0);
      for (const s of f.sales) expect(counts(s.on, [s])).toBe(0);
      for (const s of f.sales) if (s.on > TODAY) expect(counts(TODAY, [s])).toBeGreaterThan(0);
      if (f.sales.length) expect(f.first).toBe(Math.min(...f.sales.map((s) => s.on)));
    }
    expect(findings.filter((f) => f.saved && f.waiting && f.waiting < f.sales.length).length).toBeGreaterThan(40);
  });
  it("need no more sales than it takes to save nearly everything", () => {
    for (const f of findings.filter((x) => x.saved)) {
      const { sales, saved } = enough(f);
      const { short, long } = byTerm(f.sales.slice(0, sales).flatMap((s) => sell([s.lot], s.on, f.sample.recent)));
      const { year } = f.sample;
      expect(f.before.total - taxReturn({ ...year, short: year.short + short, long: year.long + long }).total).toBe(saved);
      expect(saved).toBeGreaterThanOrEqual(0.99 * f.saved);
    }
  });
  it("never gain from selling when they owe nothing, and never lose", () => {
    for (const f of findings) {
      expect(f.agree).toBe(BILLS_EACH);
      expect(f.kept).toBeGreaterThanOrEqual(f.interest / 2);
      expect(f.kept).toBeLessThanOrEqual(f.interest);
      expect(f.saved).toBeGreaterThanOrEqual(0);
      expect(f.saved).toBeLessThanOrEqual(f.before.total);
      const { year } = f.sample;
      expect(taxReturn({ ...year, long: year.long + f.free }).total).toBe(f.before.total);
    }
  });
});
