/** What a statement shows once only the numbers are left: profits, losses, blocked losses and idle cash. */
import { WASH_DAYS, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import type { Lot, Purchase } from "../engine/lots.ts";
import { groupOf } from "../engine/same.ts";
import type { Statement } from "./statement-file.ts";

export interface Findings {
  /** Purchases in ordinary accounts with a known cost and value. Shares are in millionths here. */
  lots: Lot[];
  worth: ReadonlyMap<string, number>;
  losing: Lot[];
  /** Every purchase with a date, in any account, except the shares that would be sold. */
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
  /** Whether some of the same thing was bought on a day the file does not give, and that could be within 30 days of this sale. */
  unsure: (ticker: string, on: Day) => boolean;
  /** Holdings in ordinary accounts that lack a cost or a value. */
  incomplete: number;
}

const LONG_AGO = 0;

export function findingsOf(s: Statement): Findings {
  const kind = (account: number) => s.accounts[account].kind;
  const ira = (account: number) => kind(account) === "retirement";
  const theirs = s.holdings.filter((h) => kind(h.account) !== "other");
  const accounts = s.accounts.filter((a) => a.kind !== "other");
  const taxed = theirs.filter((h) => !ira(h.account));
  const complete = taxed.filter((h) => h.cost !== null && h.worth !== null);
  const worth = new Map<string, number>();
  const undated = new Set<string>();
  const lots = complete.map((h, i): Lot => {
    const id = `${h.symbol}-${i}`;
    worth.set(id, h.worth!);
    if (h.bought === null) undated.add(id);
    return { id, ticker: h.symbol, bought: h.bought ?? LONG_AGO, shares: h.shares, cost: h.cost! };
  });
  const losing = lots.filter((l) => worth.get(l.id)! < l.cost);

  // The same purchase can stand in a list of holdings and in a list of trades.
  const bought = new Map<string, Purchase>();
  const add = (ticker: string, day: number, shares: number, account: number) => {
    const id = `${ticker} ${day} ${shares} ${ira(account)}`;
    bought.set(id, { id, ticker, day, shares, ira: ira(account) });
  };
  for (const h of theirs) {
    const sold = !ira(h.account) && h.cost !== null && h.worth !== null && h.worth < h.cost;
    if (h.bought !== null && !sold) add(h.symbol, h.bought, h.shares, h.account);
  }
  for (const t of s.bought) if (kind(t.account) !== "other") add(t.symbol, t.day, t.shares, t.account);
  const noDay = new Set(theirs.filter((h) => h.bought === null).map((h) => groupOf(h.symbol)));

  return {
    lots,
    worth,
    losing,
    bought: [...bought.values()],
    cash: sum(accounts.filter((a) => a.kind !== "retirement"), (a) => a.cash),
    investments: new Set(theirs.map((h) => h.symbol)).size,
    total: theirs.some((h) => h.worth === null) ? null : sum(theirs, (h) => h.worth!) + sum(accounts, (a) => a.cash),
    accounts: accounts.length,
    retirement: accounts.filter((a) => a.kind === "retirement").length,
    others: s.accounts.length - accounts.length,
    untyped: accounts.filter((a) => a.kind === null).length,
    undated,
    newest: Math.max(0, ...theirs.map((h) => h.bought ?? 0), ...s.bought.map((t) => t.day)),
    // Whatever is in the file was bought by the day it describes.
    unsure: (ticker, on) => noDay.has(groupOf(ticker)) && (s.asOf === null || on - s.asOf <= WASH_DAYS),
    incomplete: taxed.length - complete.length,
  };
}
