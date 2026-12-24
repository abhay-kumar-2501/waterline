/** Selling losing purchases: what it does to this year's tax, and where each dollar of the saving comes from. */
import type { Day } from "./dates.ts";
import { sum } from "./exact.ts";
import { byTerm, sell, valueOf, type Lot, type Purchase, type SoldLot } from "./lots.ts";
import { priceToday } from "./market.ts";
import { taxReturn, type Return, type Tax } from "./tax.ts";

export interface Harvest {
  sold: SoldLot[];
  /** Losses before the wash-sale rule, what the rule blocks, and what is left to use. */
  losses: number;
  blocked: number;
  counted: number;
  before: Tax;
  after: Tax;
  /** The return after the sales, for drawing it. */
  afterReturn: Return;
  saved: number;
  /** The saving in parts: tax on profits, tax on other income, the surtax and the minimum tax. */
  parts: { profits: number; income: number; surtax: number; minimum: number };
  /** Losses that wait for later years. */
  left: number;
}

export function harvest(year: Return, lots: readonly Lot[], on: Day, purchases: readonly Purchase[], worth = (l: Lot) => valueOf(l.shares, priceToday(l.ticker))): Harvest {
  const sold = sell(lots, on, worth, purchases);
  const { short, long } = byTerm(sold);
  const before = taxReturn(year);
  const afterReturn = { ...year, short: year.short + short, long: year.long + long };
  const after = taxReturn(afterReturn);
  const saved = before.total - after.total;
  const surtax = before.surtax - after.surtax;
  const minimum = before.minimum - after.minimum;
  // What the saving would be if losses could cancel profits but not touch other income.
  const profits = after.againstIncome ? before.regular - taxReturn({ ...afterReturn, wages: year.wages + after.againstIncome }).regular : saved - surtax - minimum;
  return {
    sold,
    losses: sum(sold, (s) => Math.max(0, -s.gain)),
    blocked: sum(sold, (s) => s.blocked),
    counted: sum(sold, (s) => -s.counts),
    before,
    after,
    afterReturn,
    saved,
    parts: { profits, income: saved - surtax - minimum - profits, surtax, minimum },
    left: after.carryShort + after.carryLong,
  };
}

/** How much more profit the new shares show when they are sold one day. They cost less than the old ones did, by every loss
 * that counted and by every loss that an IRA purchase wiped out. Losses still waiting cancel part of it. */
export const extraLater = (h: Harvest): number => h.counted + sum(h.sold.flatMap((s) => s.matches), (m) => (m.purchase.ira ? m.loss : 0)) - h.left;

/** How much more long-term profit a year can take without owing a cent more. */
export function freeProfit(year: Return): number {
  const owed = taxReturn(year).total;
  let [low, high] = [0, 10_000_000_00];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (taxReturn({ ...year, long: year.long + middle }).total <= owed) low = middle;
    else high = middle;
  }
  return low;
}

/** A later year in which the new shares are sold, after more than a year, with the losses that waited for it. */
const soldIn = (h: Harvest, later: Return): Return => ({
  ...later,
  long: later.long + extraLater(h) + h.left,
  carriedShort: later.carriedShort + h.after.carryShort,
  carriedLong: later.carriedLong + h.after.carryLong,
});

/** The tax on that extra profit. */
export const owedLater = (h: Harvest, later: Return): number => taxReturn(soldIn(h, later)).total - taxReturn(later).total;

/** Which tax makes the later sale cost more than the losses save now: the minimum tax, the surtax, or a higher rate on profit. */
export function whyMore(h: Harvest, later: Return): "minimum" | "surtax" | "rate" {
  const [then, without] = [taxReturn(soldIn(h, later)), taxReturn(later)];
  const minimum = then.minimum - without.minimum - h.parts.minimum;
  const surtax = then.surtax - without.surtax - h.parts.surtax;
  const rate = then.regular - without.regular - h.parts.profits - h.parts.income;
  if (minimum >= Math.max(surtax, rate)) return "minimum";
  return surtax >= rate ? "surtax" : "rate";
}
