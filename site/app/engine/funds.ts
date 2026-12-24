/** Looking inside funds, company by company, from their reports for September 30, 2026. */
import data from "../data/funds.json" with { type: "json" };
import { bare } from "../data/names.ts";
import { mulDiv, sum } from "./exact.ts";
import { groupOf } from "./same.ts";

/** Weights are whole hundred-millionths of a fund. */
export const WHOLE = 100_000_000;

export interface Fund {
  ticker: string;
  name: string;
  tracks: string;
  /** Company number to weight. */
  weights: ReadonlyMap<number, number>;
}

export const COMPANIES: readonly string[] = data.companies;
export const companyName = (company: number): string => COMPANIES[company];
/** "GOOGL GOOG", or nothing for a company that is not listed in the US. */
export const tickersOf = (company: number): string => data.tickers[company];
const listed = new Map(data.tickers.flatMap((all, company) => all.split(" ").filter(Boolean).map((t) => [t.replace(".", "-"), company] as const)));
const [stocks, funds] = [bare(data.stocks as Record<string, number>), bare(data.funds)];
/** The company behind a stock symbol. Nothing for a fund. */
export const companyOf = (ticker: string): number | undefined =>
  stocks[ticker] ?? (ticker in funds ? undefined : listed.get(ticker));

export const FUNDS: ReadonlyMap<string, Fund> = new Map(
  Object.entries(data.funds).map(([ticker, f]) => {
    let company = 0;
    const weights = new Map(f.step.map((step, i) => [(company += step), f.weight[i]]));
    return [ticker, { ticker, name: f.name, tracks: f.tracks, weights }];
  }),
);

const byIndex = new Map([...FUNDS.values()].map((f) => [groupOf(f.ticker), f]));
/** A fund's own report, or that of another fund on the same index. */
export const fundOf = (ticker: string): Fund | undefined => FUNDS.get(ticker) ?? byIndex.get(groupOf(ticker));

export interface Shared {
  company: number;
  a: number;
  b: number;
  same: number;
}

/** How much of two funds is the same money in the same companies: the smaller weight of each, added up. */
export function compare(a: Fund, b: Fund): { same: number; companies: Shared[] } {
  const all = new Set([...a.weights.keys(), ...b.weights.keys()]);
  const companies = [...all].map((company) => {
    const x = a.weights.get(company) ?? 0;
    const y = b.weights.get(company) ?? 0;
    return { company, a: x, b: y, same: Math.min(x, y) };
  });
  return { same: sum(companies, (c) => c.same), companies };
}

export interface Exposure {
  company: number;
  total: number;
  /** Cents of this company in each holding. */
  through: { holding: string; amount: number }[];
}

/** Money in each company, whether the shares are held directly or inside a fund. */
export function lookThrough(holdings: readonly { ticker: string; value: number }[]): Exposure[] {
  const out = new Map<number, Exposure>();
  const add = (company: number, holding: string, amount: number) => {
    if (!amount) return;
    const e = out.get(company) ?? { company, total: 0, through: [] };
    e.total += amount;
    e.through.push({ holding, amount });
    out.set(company, e);
  };
  for (const { ticker, value } of holdings) {
    const direct = companyOf(ticker);
    if (direct !== undefined) add(direct, ticker, value);
    else for (const [company, weight] of fundOf(ticker)?.weights ?? []) add(company, ticker, mulDiv(value, weight, WHOLE));
  }
  return [...out.values()].sort((a, b) => b.total - a.total);
}
