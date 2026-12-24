/**
 * The invented family. The people and their choices are made up; every price is real.
 * Shares are today's shares, after splits. Each purchase was made at the closing price of a quarter, on its last trading day.
 */
import { day, tradingDayTo } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { valueOf, type Lot, type Purchase } from "../engine/lots.ts";
import { DATES, priceToday, TODAY, worthOn } from "../engine/market.ts";
import type { PlanInput } from "../engine/plan.ts";
import type { Return } from "../engine/tax.ts";

const buys: [ticker: string, date: string, shares: number][] = [
  ["NKE", "2021-12-31", 240],
  ["NKE", "2024-03-31", 120],
  ["SPTL", "2020-06-30", 1300],
  ["PFE", "2021-12-31", 900],
  ["PFE", "2023-06-30", 400],
  ["PFE", "2025-03-31", 300],
  ["SPAB", "2021-09-30", 3000],
  ["SPAB", "2025-09-30", 1000],
  ["ADBE", "2025-12-31", 110],
  ["DIS", "2021-03-31", 130],
  ["DIS", "2023-09-30", 470],
  ["TGT", "2021-06-30", 110],
  ["TGT", "2025-03-31", 200],
  ["JPM", "2020-09-30", 150],
  ["SPDW", "2020-12-31", 900],
  ["SPDW", "2022-09-30", 1100],
  ["MSFT", "2020-03-31", 180],
  ["MSFT", "2021-12-31", 80],
  ["XLK", "2020-09-30", 400],
  ["XLK", "2021-12-31", 500],
  ["AAPL", "2019-09-30", 240],
  ["AAPL", "2020-06-30", 200],
  ["AAPL", "2021-12-31", 140],
  ["SPY", "2020-03-31", 150],
  ["SPY", "2022-09-30", 150],
  ["SPY", "2023-12-31", 100],
  ["SPY", "2025-12-31", 40],
  ["NVDA", "2019-12-31", 300],
  ["NVDA", "2021-12-31", 300],
  ["NVDA", "2022-09-30", 300],
];

/** The joint account, one entry per purchase. Money in cents, shares in thousandths. */
export const LOTS: readonly Lot[] = buys.map(([ticker, date, shares]) => ({
  id: `${ticker}-${date}`,
  ticker,
  bought: tradingDayTo(day(date)),
  shares: shares * 1000,
  cost: worthOn(ticker, shares * 1000, DATES.indexOf(date))!,
}));

/** Their retirement accounts, where nothing is taxed until it is withdrawn. */
export const RETIREMENT: readonly { ticker: string; shares: number }[] = [
  { ticker: "SPY", shares: 350_000 },
  { ticker: "XLK", shares: 500_000 },
  { ticker: "SPDW", shares: 1_500_000 },
  { ticker: "SPEM", shares: 1_200_000 },
  { ticker: "SPAB", shares: 6_000_000 },
  { ticker: "NKE", shares: 25_000 },
];

/** Uninvested money in the joint account, in cents, and since when. */
export const CASH = 140_000_00;
export const CASH_SINCE = "2023-06-30";
/** What the account pays on it, in hundredths of a percent a year. */
export const CASH_RATE = 1;

/** Every holding in every account, by value. */
export const HOLDINGS = [...new Set([...LOTS, ...RETIREMENT].map((x) => x.ticker))].map((ticker) => ({
  ticker,
  value: sum([...LOTS, ...RETIREMENT].filter((x) => x.ticker === ticker), (x) => valueOf(x.shares, priceToday(ticker))),
}));
export const wealth = sum(HOLDINGS, (h) => h.value) + CASH;

/** The mix they would rather have, in thousandths of everything invested. */
export const GOAL: Readonly<Record<string, number>> = { SPY: 500, SPDW: 150, SPEM: 50, IUSB: 300 };
/** The bond fund they own can stay. New money goes into a broader one, so that selling the old one still counts as a loss. */
const ALIKE = { SPAB: "IUSB" };

/** Recent purchases that can block a loss. Both were made in retirement accounts. */
export const RECENT: readonly Purchase[] = [
  { id: "nike", ticker: "NKE", day: day("2026-09-18"), shares: 25_000, ira: true },
  { id: "bonds-sep", ticker: "SPAB", day: day("2026-09-04"), shares: 19_655, ira: true },
];
/** The bond fund in his retirement account buys more of itself with every monthly dividend until that is turned off. */
export const REINVESTED: readonly Purchase[] = [
  { id: "bonds-oct", ticker: "SPAB", day: day("2026-10-06"), shares: 19_816, ira: true },
  { id: "bonds-nov", ticker: "SPAB", day: day("2026-11-05"), shares: 19_897, ira: true },
  { id: "bonds-dec", ticker: "SPAB", day: day("2026-12-04"), shares: 19_977, ira: true },
  // Such funds pay twice in December and not at all in January.
  { id: "bonds-late", ticker: "SPAB", day: day("2026-12-24"), shares: 20_058, ira: true },
];

/** This year's tax return before any more sales. */
export const YEAR: Return = {
  status: "joint",
  wages: 240_000_00,
  interest: 14_00,
  dividends: 18_200_00,
  qualified: 13_200_00,
  short: 0,
  long: 64_000_00,
  carriedShort: 0,
  carriedLong: 0,
};

export const worthToday = (lot: Lot): number => valueOf(lot.shares, priceToday(lot.ticker));

/** Kept aside for surprises when the rest is invested. */
export const RESERVE = 31_000_00;

/** What a pension pays them in a year once they stop working. */
export const PENSION = 50_000_00;

/** What a reader decides about the plan. */
export type Move = Pick<PlanInput, "finish" | "limit" | "lastWages" | "pension">;

/** What the planner needs to know about this family. */
export const planFor = (move: Move, year: Return = YEAR): PlanInput => ({
  lots: LOTS,
  retirement: RETIREMENT,
  cash: CASH,
  reserve: RESERVE,
  year,
  recent: RECENT,
  goal: GOAL,
  alike: ALIKE,
  from: TODAY,
  ...move,
});
