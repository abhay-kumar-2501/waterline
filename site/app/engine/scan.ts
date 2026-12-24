/** Every purchase of every sample client against today's prices, the wash-sale rule and the client's own tax return. */
import type { Household } from "../data/samples.ts";
import { simpleInterest, WORTH_MOVING, yearAhead } from "./cash.ts";
import { longTermFrom, type Day } from "./dates.ts";
import { sum } from "./exact.ts";
import { byTerm, clearDay, sell, worthOf, type Lot } from "./lots.ts";
import { TODAY } from "./market.ts";
import { taxFromSlices } from "./slices.ts";
import { taxReturn, type Return, type Tax } from "./tax.ts";

export interface Sale {
  lot: Lot;
  loss: number;
  /** The first day on which nothing bought so far blocks the loss. */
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
  /** Long-term profit that could still be taken this year at the 0% rate, because the income is low. */
  free: number;
  /** Each bill worked out a second way: as things are, after the sales, with the account's interest and with that of bills. How many of them agree? */
  agree: number;
}
/** Tax bills behind each client's figures. */
export const BILLS_EACH = 4;

export function check(household: Household): Finding {
  const { year, lots, recent, cash, rate } = household;
  const sales = lots
    .filter((l) => worthOf(l) < l.cost)
    .map((lot): Sale => ({ lot, loss: lot.cost - worthOf(lot), on: clearDay(lot.ticker, TODAY, recent) }))
    .sort((a, b) => b.loss - a.loss);
  const then = after(household, sales);
  const more = yearAhead(cash, rate);
  // The account's own interest is taxed as well, and can lift the interest from bills into a higher rate.
  const inAccount: Return = { ...year, interest: year.interest + simpleInterest(cash, rate, 365) };
  const inBills: Return = { ...inAccount, interest: inAccount.interest + Math.max(0, more) };
  const [before, less, stays, moves] = [year, then, inAccount, inBills].map(taxReturn);
  const saved = before.total - less.total;
  const moving = more >= WORTH_MOVING;
  const kept = moving ? more - (moves.total - stays.total) : 0;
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
    free: untaxedProfit(year, lots, TODAY),
    agree: sum([[year, before], [then, less], [inAccount, stays], [inBills, moves]] as const, ([r, t]) => Number(same(r, t))),
  };
}

const same = (r: Return, t: Tax): boolean => taxFromSlices(r) === t.total;

/** A client's year after some of these sales, each on its own day. */
function after({ year, recent }: Household, sales: readonly Sale[]): Return {
  const { short, long } = byTerm(sales.flatMap((s) => sell([s.lot], s.on, recent)));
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

/** Profit in purchases that count as long-term on this day. */
export const longProfit = (lots: readonly Lot[], on: Day): number => sum(lots.filter((l) => on >= longTermFrom(l.bought)), (l) => Math.max(0, worthOf(l) - l.cost));

/**
 * The most long-term profit, up to what there is, that leaves this year's tax exactly as it is. Profit that would only
 * be covered by losses does not count, since those losses could be used later.
 */
export function untaxedProfit(year: Return, lots: readonly Lot[], on: Day): number {
  if (hasLosses(year)) return 0;
  const most = longProfit(lots, on);
  const before = taxReturn(year).total;
  const isFree = (profit: number) => taxReturn({ ...year, long: year.long + profit }).total === before;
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
/** Whether a year already has losses that would cancel new profit first. */
export const hasLosses = (year: Return): boolean => year.short < 0 || year.long < 0 || year.carriedShort > 0 || year.carriedLong > 0;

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
