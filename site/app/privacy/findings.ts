/** What a statement shows once only the numbers are left: profits, losses, blocked losses and idle cash. */
import { groupBy } from "es-toolkit";
import { WASH_DAYS, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { worthOf, type Lot, type Purchase } from "../engine/lots.ts";
import { groupOf } from "../engine/same.ts";
import type { Statement } from "./statement-file.ts";

export interface Findings {
  /** Purchases in ordinary accounts with a known cost and value. Shares are in millionths here. */
  lots: Lot[];
  losing: Lot[];
  /**
   * Every purchase in any account that is new enough to block a loss on or after the day of the file. One that is also in
   * `lots` has the same id there, so that it can be left out when it is sold.
   */
  bought: Purchase[];
  /** Cash in ordinary accounts. */
  cash: number;
  /** Different investments in all the accounts, and what they and the cash are worth. Null when a value is missing. */
  investments: number;
  total: number | null;
  accounts: number;
  retirement: number;
  /** Accounts with a tax return of their own, such as a child's. They are left out of everything here. */
  others: number;
  /** Accounts of no stated type, treated as ordinary ones. */
  untyped: number;
  /** Purchases without a date, counted as held for more than a year. */
  undated: ReadonlySet<string>;
  /** The last purchase with a date. No file can be older than that. */
  newest: number;
  /** Purchases in accounts of no stated type. If one blocks a loss, nobody knows whether that is for good or only for now. */
  unplaced: ReadonlySet<string>;
  /** Whether some of the same thing was bought on a day the file does not give, and that could be within 30 days of this sale. */
  unsure: (ticker: string, on: Day) => boolean;
  /** Holdings in ordinary accounts that lack a cost or a value. */
  incomplete: number;
}

const LONG_AGO = 0;
/** Files round parts of a share differently. A thousandth of one is not another purchase. */
const ROUNDING = 1000;

export function findingsOf(s: Statement): Findings {
  const kind = (account: number) => s.accounts[account].kind;
  const ira = (account: number) => kind(account) === "retirement";
  const theirs = s.holdings.filter((h) => kind(h.account) !== "other");
  const accounts = s.accounts.filter((a) => a.kind !== "other");
  const taxed = theirs.filter((h) => !ira(h.account));
  const complete = taxed.filter((h) => h.cost !== null && h.worth !== null);
  const undated = new Set<string>();
  const lots = complete.map((h, i): Lot => {
    const id = `${h.symbol}-${i}`;
    if (h.bought === null) undated.add(id);
    return { id, ticker: h.symbol, bought: h.bought ?? LONG_AGO, shares: h.shares, cost: h.cost!, worth: h.worth! };
  });
  const losing = lots.filter((l) => worthOf(l) < l.cost);

  const unplaced = new Set<string>();
  const idOf = new Map(complete.map((h, i) => [h, lots[i].id]));
  const newest = Math.max(0, ...theirs.map((h) => h.bought ?? 0), ...s.bought.map((t) => t.day));
  const since = Math.max(s.asOf ?? 0, newest) - WASH_DAYS;
  const dated = theirs.filter((h) => h.bought !== null && h.bought >= since);
  const bought: Purchase[] = [];
  const add = (id: string, { account, symbol }: { account: number; symbol: string }, day: Day, shares: number) => {
    bought.push({ id, ticker: symbol, day, shares, ira: ira(account) });
    if (kind(account) === null) unplaced.add(id);
  };
  for (const [i, h] of dated.entries()) add(idOf.get(h) ?? `held-${i}`, h, h.bought!, h.shares);
  // The same purchase can stand in a list of holdings and in a list of trades of one account. Only what the holdings lack is added.
  const sameDay = groupBy(s.bought.filter((t) => t.day >= since && kind(t.account) !== "other"), (t) => `${t.account} ${t.symbol} ${t.day}`);
  for (const [key, trades] of Object.entries(sameDay)) {
    const { account, symbol, day } = trades[0];
    const held = sum(dated.filter((h) => h.account === account && h.symbol === symbol && h.bought === day), (h) => h.shares);
    const more = sum(trades, (t) => t.shares) - held;
    if (more >= ROUNDING) add(`trade ${key}`, trades[0], day, more);
  }
  const noDay = new Set(theirs.filter((h) => h.bought === null).map((h) => groupOf(h.symbol)));

  return {
    lots,
    losing,
    bought,
    cash: sum(accounts.filter((a) => a.kind !== "retirement"), (a) => a.cash),
    investments: new Set(theirs.map((h) => h.symbol)).size,
    total: theirs.some((h) => h.worth === null) ? null : sum(theirs, (h) => h.worth!) + sum(accounts, (a) => a.cash),
    accounts: accounts.length,
    retirement: accounts.filter((a) => a.kind === "retirement").length,
    others: s.accounts.length - accounts.length,
    untyped: accounts.filter((a) => a.kind === null).length,
    undated,
    newest,
    unplaced,
    // Whatever is in the file was bought by the day it describes.
    unsure: (ticker, on) => noDay.has(groupOf(ticker)) && (s.asOf === null || on - s.asOf <= WASH_DAYS),
    incomplete: taxed.length - complete.length,
  };
}
