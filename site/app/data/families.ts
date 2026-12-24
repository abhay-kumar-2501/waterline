/**
 * 150 invented households for the last page. The seed is fixed, so everyone sees the same ones, and one of them is the
 * family from the other pages. Every price is real.
 */
import type { Status } from "../engine/law.ts";
import { tradingDayTo } from "../engine/dates.ts";
import type { Lot, Purchase } from "../engine/lots.ts";
import { DAYS, hasPrice, priceToday, TICKERS, TODAY, worthOn } from "../engine/market.ts";
import { valueOf } from "../engine/lots.ts";
import type { Return } from "../engine/tax.ts";
import { generator } from "../random.ts";
import { CASH, CASH_RATE, LOTS, RECENT, YEAR } from "./family.ts";
import { SWAPS } from "./swaps.ts";

export const FAMILIES = 150;
/** Where the family from the other pages sits among them. */
const KNOWN = 58;

export interface Household {
  code: string;
  known: boolean;
  year: Return;
  lots: readonly Lot[];
  recent: readonly Purchase[];
  /** Uninvested money in cents, and what the account pays in hundredths of a percent a year. */
  cash: number;
  rate: number;
}

const STATUSES: readonly Status[] = ["joint", "joint", "joint", "joint", "joint", "joint", "single", "single", "single", "head"];
const RATES = [1, 1, 5, 10, 35, 50, 380, 400];
/** Funds come up more often than single companies. */
const FUNDS = ["SPY", "SPY", "SPAB", "SPDW", "SPEM", "MDY", "SPSM", "XLK", "XLF", "XLE", "RWR", "SPTL", "JNK"];
/** Only things with a stand-in, so that whatever is sold at a loss can be replaced the same day. */
const OWNED = TICKERS.filter((t) => t in SWAPS);
const hundreds = (dollars: number) => Math.round(dollars / 100) * 100_00;

export function households(): Household[] {
  const { chance, whole, between, size, pick } = generator(20260930);
  const codes = new Set<string>();
  const code = () => {
    let c = "";
    while (!c || codes.has(c)) c = `H-${whole(0, 0xffff).toString(16).toUpperCase().padStart(4, "0")}`;
    codes.add(c);
    return c;
  };

  const invent = (): Household => {
    const wealth = size(150_000, 6_000_000);
    const retired = chance(0.22);
    const dividends = hundreds(wealth * between(0.008, 0.02));
    const year: Return = {
      status: pick(STATUSES),
      wages: hundreds(retired ? between(0, 30_000) : size(48_000, 620_000)),
      interest: hundreds(wealth * between(0, 0.003)),
      dividends,
      qualified: Math.round((dividends / 100) * between(0.6, 0.95)) * 100,
      short: chance(0.12) ? hundreds(wealth * between(-0.004, 0.008)) : 0,
      long: chance(0.72) ? hundreds(wealth * between(0.002, 0.045)) : 0,
      carriedShort: 0,
      carriedLong: chance(0.1) ? hundreds(wealth * between(0.002, 0.02)) : 0,
    };

    const count = whole(10, 40);
    const pool = [...new Set(Array.from({ length: whole(7, 18) }, () => (chance(0.45) ? pick(FUNDS) : pick(OWNED))))];
    // Whatever is bought twice on one day is one purchase.
    const bought = new Map<string, { ticker: string; date: number; shares: number }>();
    for (let i = 0; i < count; i++) {
      let ticker = pick(pool);
      let date = Math.floor(28 * Math.sqrt(between(0, 1)));
      while (!hasPrice(ticker, date)) [ticker, date] = [pick(pool), whole(0, 27)];
      const each = worthOn(ticker, 1000, date)!;
      const step = priceToday(ticker) < 100_00 ? 10 : 1;
      const shares = Math.max(1, Math.round(((wealth * 60) / count / each) * between(0.3, 1.9) / step)) * step * 1000;
      const id = `${ticker}-${date}`;
      bought.set(id, { ticker, date, shares: shares + (bought.get(id)?.shares ?? 0) });
    }
    const lots = [...bought].map(([id, { ticker, date, shares }]): Lot => ({ id, ticker, bought: tradingDayTo(DAYS[date]), shares, cost: worthOn(ticker, shares, date)! }));

    // Dividends that bought more shares, and money put in every month.
    const losing = [...new Set(lots.filter((l) => valueOf(l.shares, priceToday(l.ticker)) < l.cost).map((l) => l.ticker))];
    const recent = Array.from({ length: losing.length && chance(0.5) ? whole(1, 3) : 0 }, (_, i): Purchase => {
      const ticker = pick(losing);
      return { id: `recent-${i}`, ticker, day: TODAY - whole(1, 29), shares: chance(0.5) ? whole(800, 24_000) : whole(5, 60) * 1000, ira: chance(0.6) };
    });

    const cash = hundreds(chance(0.35) ? between(0, 3_000) : chance(0.7) ? size(5_000, 60_000) : size(60_000, 420_000));
    return { code: code(), known: false, year, lots, recent, cash, rate: pick(RATES) };
  };

  return Array.from({ length: FAMILIES }, (_, i) =>
    i === KNOWN ? { code: code(), known: true, year: YEAR, lots: LOTS, recent: RECENT, cash: CASH, rate: CASH_RATE } : invent(),
  );
}
