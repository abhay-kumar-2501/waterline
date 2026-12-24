/** Selling at a loss: what counts, what the wash-sale rule blocks, and until when. */
import { type Day, inWashWindow, longTermFrom, tradingDayFrom, WASH_DAYS } from "./dates.ts";
import { mulDiv, sum } from "./exact.ts";
import { priceToday } from "./market.ts";
import { groupOf } from "./same.ts";

/** One purchase, which the industry calls a tax lot. Shares are in thousandths, or in millionths when they come from a file. Money is in cents. */
export interface Lot {
  id: string;
  ticker: string;
  bought: Day;
  shares: number;
  cost: number;
  /** What a brokerage file says it is worth. Everything else is worth its price on September 30. */
  worth?: number;
}

/** A purchase in any account of the same person or couple that could block a loss. */
export interface Purchase {
  id: string;
  ticker: string;
  day: Day;
  shares: number;
  /** In an IRA the blocked loss is gone for good. Elsewhere it is added to the cost of the new shares. */
  ira: boolean;
}

export interface Match {
  purchase: Purchase;
  shares: number;
  loss: number;
}

export interface SoldLot {
  lot: Lot;
  proceeds: number;
  gain: number;
  long: boolean;
  /** The part of a loss the wash-sale rule blocks, share by share. */
  blocked: number;
  matches: Match[];
  /** What goes on the tax return. */
  counts: number;
}

export const valueOf = (shares: number, price: number, splitFactor = 1): number =>
  mulDiv(shares, price, 1000 * splitFactor);

/** What a purchase or a holding is worth today. */
export const worthOf = (h: { ticker: string; shares: number; worth?: number }): number => h.worth ?? valueOf(h.shares, priceToday(h.ticker));

/**
 * Sells whole lots on one day.
 *
 * Reg. 1.1091-1: shares bought within 30 days before or after are matched, in the order they were bought, with
 * the same number of shares sold at a loss. Each bought share blocks one sold share, once.
 */
export function sell(lots: readonly Lot[], on: Day, purchases: readonly Purchase[]): SoldLot[] {
  const sold = lots.map((lot): SoldLot => {
    const proceeds = worthOf(lot);
    const gain = proceeds - lot.cost;
    return { lot, proceeds, gain, long: on >= longTermFrom(lot.bought), blocked: 0, matches: [], counts: gain };
  });

  const inWindow = purchases.filter((p) => inWashWindow(on, p.day)).sort((a, b) => a.day - b.day);
  const left = new Map(inWindow.map((p) => [p, p.shares]));
  const losses = sold.filter((s) => s.gain < 0).sort((a, b) => a.lot.bought - b.lot.bought);

  for (const s of losses) {
    let matched = 0;
    for (const purchase of inWindow) {
      const shares = Math.min(left.get(purchase)!, s.lot.shares - matched);
      if (!shares || groupOf(purchase.ticker) !== groupOf(s.lot.ticker)) continue;
      left.set(purchase, left.get(purchase)! - shares);
      matched += shares;
      const loss = mulDiv(-s.gain, matched, s.lot.shares) - s.blocked;
      s.matches.push({ purchase, shares, loss });
      s.blocked += loss;
    }
    s.counts = s.gain + s.blocked;
  }
  return sold;
}

/** The first trading day, from `from` on, when no known purchase blocks a loss in this security. */
export function clearDay(ticker: string, from: Day, purchases: readonly Purchase[]): Day {
  const days = purchases.filter((p) => groupOf(p.ticker) === groupOf(ticker)).map((p) => p.day);
  let on = tradingDayFrom(from);
  for (let blocked = days.filter((d) => inWashWindow(on, d)); blocked.length; blocked = days.filter((d) => inWashWindow(on, d)))
    on = tradingDayFrom(Math.max(...blocked) + WASH_DAYS + 1);
  return on;
}

/** Results of a batch of sales, split the way the tax return wants them. */
export const byTerm = (sold: readonly SoldLot[]) => ({
  short: sum(sold.filter((s) => !s.long), (s) => s.counts),
  long: sum(sold.filter((s) => s.long), (s) => s.counts),
});
