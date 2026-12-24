/** Real closing prices at 29 quarter ends, from public fund filings (scripts/build-data.ts). */
import data from "../data/market.json" with { type: "json" };
import { bare, NAMES } from "../data/names.ts";
import { day, type Day } from "./dates.ts";
import { mulDiv } from "./exact.ts";

interface Series {
  name: string;
  kind: string;
  /** Closing price in cents, exactly as reported on the day. */
  close: (number | null)[];
  /** Shares today for each share held on that date, after stock splits. */
  factor: number[];
}
const prices = bare(data.prices as Record<string, Series>);

export const DATES: readonly string[] = data.dates;
export const DAYS: readonly Day[] = DATES.map(day);
export const TODAY = DAYS[DAYS.length - 1];
export const TICKERS = Object.keys(prices);
/** The Treasury bill closest to three months on each date: days from paying for it until it matures, and its price. */
export const BILLS = data.bills;

/** A plain name, or the symbol itself for something the site has no prices of. */
export const nameOf = (ticker: string): string => prices[ticker]?.name ?? NAMES[ticker] ?? ticker;
export const priceToday = (ticker: string): number => prices[ticker].close.at(-1)!;
export const isStock = (ticker: string): boolean => prices[ticker]?.kind === "stock";
export const isPriced = (ticker: string): boolean => ticker in prices;
export const hasPrice = (ticker: string, date: number): boolean => prices[ticker].close[date] !== null;

/** What a number of today's shares was worth on an earlier date, in cents. Shares are in thousandths. */
export function worthOn(ticker: string, shares: number, date: number): number | null {
  const { close, factor } = prices[ticker];
  const price = close[date];
  return price === null ? null : mulDiv(shares, price, 1000 * factor[date]);
}
