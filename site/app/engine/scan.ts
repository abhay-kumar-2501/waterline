/** Every purchase of every household against today's prices, the wash-sale rule and their own tax return. */
import type { Household } from "../data/families.ts";
import { WORTH_MOVING, yearAhead } from "./cash.ts";
import { longTermFrom, type Day } from "./dates.ts";
import { sum } from "./exact.ts";
import { LOSS_LIMIT } from "./law.ts";
import { byTerm, clearDay, sell, valueOf, type Lot } from "./lots.ts";
import { priceToday, TODAY } from "./market.ts";
import { taxFromSlices } from "./slices.ts";
import { taxReturn, type Return, type Tax } from "./tax.ts";

export interface Sale {
  lot: Lot;
  loss: number;
  /** The first day on which nothing they have bought so far blocks the loss. */
  on: Day;
}
export interface Finding {
  household: Household;
  /** Every purchase under water, with the first day on which its loss counts in full. */
  sales: Sale[];
  losses: number;
  before: Tax;
  after: Tax;
  saved: number;
  /** A year's interest from moving the cash, when that is worth doing, and what federal tax leaves of it. */
  interest: number;
  kept: number;
  /** The tax saved and the interest kept. */
  gain: number;
  /** How many of the sales have to wait, because something bought lately would block part of the loss. */
  waiting: number;
  /** The first day on which one of them can be sold with its whole loss. */
  first: Day;
  /** Profit they could still take this year at the 0% rate, because their income is low. */
  free: number;
  /** Each bill worked out a second way: as things are, after the sales, and with the interest. How many of them agree? */
  agree: number;
}
/** Tax bills behind each family's figures. */
export const BILLS_EACH = 3;

const worth = (l: Lot) => valueOf(l.shares, priceToday(l.ticker));

export function check(household: Household): Finding {
  const { year, lots, recent, cash, rate } = household;
  const sales = lots
    .filter((l) => worth(l) < l.cost)
    .map((lot): Sale => ({ lot, loss: lot.cost - worth(lot), on: clearDay(lot.ticker, TODAY, recent) }))
    .sort((a, b) => b.loss - a.loss);
  const then = after(household, sales);
  const more = yearAhead(cash, rate);
  const richer: Return = { ...year, interest: year.interest + Math.max(0, more) };
  const [before, less, paid] = [taxReturn(year), taxReturn(then), taxReturn(richer)];
  const saved = before.total - less.total;
  const moving = more >= WORTH_MOVING;
  const kept = moving ? more - (paid.total - before.total) : 0;
  return {
    household,
    sales,
    losses: sum(sales, (s) => s.loss),
    before,
    after: less,
    saved,
    interest: moving ? more : 0,
    kept,
    gain: saved + kept,
    waiting: sales.filter((s) => s.on > TODAY).length,
    first: Math.min(...sales.map((s) => s.on)),
    free: freeProfit(year, before, sum(lots.filter((l) => TODAY >= longTermFrom(l.bought)), (l) => Math.max(0, worth(l) - l.cost))),
    agree: Number(same(year, before)) + Number(same(then, less)) + Number(same(richer, paid)),
  };
}

const same = (r: Return, t: Tax): boolean => taxFromSlices(r) === t.total;

/** A family's year after some of these sales, each on its own day. */
function after({ year, recent }: Household, sales: readonly Sale[]): Return {
  const { short, long } = byTerm(sales.flatMap((s) => sell([s.lot], s.on, worth, recent)));
  return { ...year, short: year.short + short, long: year.long + long };
}

/** The fewest sales, from the largest loss down, that save nearly all of what every sale together would, and what they save. */
export function enough({ household, sales, before, saved }: Finding): { sales: number; saved: number } {
  for (let n = 1; n < sales.length; n++) {
    const some = before.total - taxReturn(after(household, sales.slice(0, n))).total;
    if (some >= 0.99 * saved) return { sales: n, saved: some };
  }
  return { sales: sales.length, saved };
}

/**
 * The most long-term profit, up to what they have, that leaves this year's tax exactly as it is. Profit that would only
 * be covered by losses does not count, since those losses could be used later.
 */
function freeProfit(year: Return, before: Tax, most: number): number {
  if (year.short < 0 || year.long < 0 || year.carriedShort || year.carriedLong) return 0;
  const isFree = (profit: number) => taxReturn({ ...year, long: year.long + profit }).total === before.total;
  if (!most || !isFree(Math.min(most, 100_00))) return 0;
  if (isFree(most)) return most;
  let [low, high] = [0, most];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (isFree(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** Why another loss saves a family nothing this year: no tax is due, its losses already cancel all they can, or the profit is taxed at 0%. */
export function whyNothing({ before }: Finding): "untaxed" | "enough" | "free" {
  if (before.total === 0) return "untaxed";
  return before.againstIncome === LOSS_LIMIT * 100 ? "enough" : "free";
}

/** What selling at a long-term loss of this size would take off a family's tax this year. */
export const savedBy = ({ household: { year }, before }: Finding, loss: number): number => before.total - taxReturn({ ...year, long: year.long - loss }).total;

export interface Scan {
  findings: Finding[];
  purchases: number;
  milliseconds: number;
}
export function scan(all: readonly Household[]): Scan {
  const started = performance.now();
  const findings = all.map(check);
  return { findings, purchases: sum(all, (h) => h.lots.length), milliseconds: performance.now() - started };
}
