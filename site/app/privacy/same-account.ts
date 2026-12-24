/**
 * Decides which lists from several files are of one account, and what that account holds.
 *
 * Two lists are one account only when that is certain: their whole numbers are equal, or one ending of a number fits both
 * and nothing else in all the files, and the words beside them do not differ. All other lists count as accounts of their
 * own, with a warning when two of them could be the same. The numbers and words are only compared here, never handed on.
 */
import { groupBy, sortBy, uniq, uniqBy } from "es-toolkit";
import type { Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { idOf, type Shown } from "./account-label.ts";
import type { Holding, Kind, Trade } from "./statement-file.ts";

type Held = Omit<Holding, "account">;
type Bought = Omit<Trade, "account">;
/** What an account held on one day. */
export interface Page {
  day: Day | null;
  holdings: Held[];
  cash: number;
  skipped: string[];
}
/** What one file shows apart from the rest: an account, or a part of one. */
export interface List {
  file: number;
  number: Shown | null;
  words: string;
  kind: Kind | null;
  pages: Page[];
  bought: Bought[];
}
export type Unclear =
  /** Two lists that may be one account, counted as two. */
  | "apart"
  /** Trades that may be of an account that is listed too. */
  | "trades"
  /** Lists of one account, not all with a day. */
  | "day"
  /** Lists of one account and one day that disagree. */
  | "amounts";
export interface Account {
  kind: Kind | null;
  page: Page | null;
  bought: Bought[];
  /** The days of older lists that were left out. */
  older: Day[];
}

export function accountsOf(files: readonly List[][]): { accounts: Account[]; unclear: Unclear[]; copies: number } {
  const read = withoutCopies(files.map((lists) => lists.map((l) => ({ ...l, pages: pagesOf(l.pages) }))));
  const lists = read.flat();
  const keys = new Map(lists.map((l, i) => [l, `account ${accountKey(l, lists) ?? `alone ${i}`}`]));
  const unclear = new Set<Unclear>();
  for (const [i, a] of lists.entries())
    for (const b of lists.slice(i + 1)) if (a.file !== b.file && keys.get(a) !== keys.get(b) && couldBeOne(a, b)) unclear.add(a.pages.length && b.pages.length ? "apart" : "trades");
  const accounts = Object.values(groupBy(lists, (l) => keys.get(l)!)).map((group) => accountFrom(group, unclear));
  return { accounts, unclear: [...unclear].sort(), copies: files.length - read.length };
}

const fits = (a: Shown, b: Shown) => a.digits.endsWith(b.digits) || b.digits.endsWith(a.digits);
const fromDifferentFiles = (lists: readonly List[]) => uniq(lists.map((l) => l.file)).length === lists.length;
const wordsAgree = (lists: readonly List[]) => uniq(lists.map((l) => l.words).filter(Boolean)).length < 2;

/** Lists with the same key are certainly one account. Null for a list that stays on its own. */
function accountKey({ number, words }: List, all: readonly List[]): string | null {
  if (!number) return null;
  const near = all.filter((l) => l.number && fits(l.number, number));
  if (number.whole) {
    // A file that gives one number to two lists tells them apart by their words.
    const same = near.filter((l) => l.number!.whole && idOf(l.number!) === idOf(number));
    if (fromDifferentFiles(same)) return idOf(number);
    return fromDifferentFiles(same.filter((l) => l.words === words)) ? `${idOf(number)} ${words}` : null;
  }
  const whole = uniq(near.filter((l) => l.number!.whole).map((l) => idOf(l.number!)));
  const lengths = near.map((l) => l.number!.digits.length);
  const oneNumber = whole.length ? whole.length === 1 && Math.min(...lengths) >= 4 : uniq(lengths).length === 1;
  return oneNumber && fromDifferentFiles(near) && wordsAgree(near) ? (whole[0] ?? `ending ${number.digits}`) : null;
}

/** Whether two lists that were not joined may still be one account. */
function couldBeOne(a: List, b: List): boolean {
  if (a.number && b.number) return fits(a.number, b.number) && !(a.number.whole && b.number.whole && idOf(a.number) === idOf(b.number) && a.words !== b.words);
  const purchases = (l: List) => [...l.pages.flatMap((p) => p.holdings.map((h) => `${h.symbol} ${h.bought} ${h.shares}`)), ...l.bought.map((t) => `${t.symbol} ${t.day} ${t.shares}`)];
  const known = new Set(purchases(a));
  const onlyTrades = [a, b].some((l) => !l.pages.length && l.bought.length);
  return (onlyTrades && wordsAgree([a, b])) || purchases(b).some((p) => known.has(p));
}

const contentOf = ({ holdings, cash, skipped }: Page) => JSON.stringify([holdings.map((h) => JSON.stringify([h.symbol, h.shares, h.cost, h.bought, h.worth])).sort(), cash, [...skipped].sort()]);

/** The same file opened twice counts once. If only one of the two has a day, that is the day of both. */
function withoutCopies(files: readonly List[][]): List[][] {
  const contents = groupBy(files, (lists) => JSON.stringify(lists.map((l) => [l.number, l.words, l.pages.map(contentOf), l.bought])));
  const days = (lists: readonly List[]) => lists.flatMap((l) => l.pages.flatMap((p) => p.day ?? [])).join();
  const kept = Object.values(contents).flatMap((same) => {
    const dated = uniqBy(same.filter(days), days);
    return dated.length ? dated : [same[0]];
  });
  return files.filter((lists) => kept.includes(lists));
}

/** Tables of one list belong together, unless they show the same holding on two days. */
function pagesOf(pages: readonly Page[]): Page[] {
  if (!pages.length) return [];
  const byDay = sortBy(Object.values(groupBy(pages, (p) => String(p.day))), [([p]) => -(p.day ?? 0)]).map(added);
  const again = uniq(byDay.flatMap((p) => uniq(p.holdings.map((h) => h.symbol)))).length < sum(byDay, (p) => uniq(p.holdings.map((h) => h.symbol)).length);
  return again ? byDay : [added(byDay)];
}
/** Files often print a total for a holding as well as each purchase. Only the total has no date. */
function added(pages: readonly Page[]): Page {
  const holdings = pages.flatMap((p) => p.holdings);
  const dated = (symbol: string) => sum(holdings.filter((h) => h.symbol === symbol && h.bought !== null), (h) => h.shares);
  return { day: pages[0].day, holdings: holdings.filter((h) => h.bought !== null || dated(h.symbol) !== h.shares), cash: sum(pages, (p) => p.cash), skipped: pages.flatMap((p) => p.skipped) };
}

function accountFrom(group: readonly List[], unclear: Set<Unclear>): Account {
  const pages = group.flatMap((l) => l.pages);
  const days = uniq(pages.flatMap((p) => p.day ?? [])).sort((a, b) => b - a);
  const dated = new Set(pages.filter((p) => p.day !== null).map(contentOf));
  const undated = uniqBy(pages.filter((p) => p.day === null && !dated.has(contentOf(p))), contentOf);
  if (undated.length > (days.length ? 0 : 1)) unclear.add("day");
  // What was bought lately can block a loss, even if a newer list no longer shows it.
  const bought = longest([...group.map((l) => l.bought), ...(pages.length > 1 ? pages.map((p) => p.holdings.flatMap((h): Bought[] => (h.bought === null ? [] : [{ symbol: h.symbol, shares: h.shares, day: h.bought }]))) : [])]);
  const kind = (["other", "retirement", "taxable"] as const).find((k) => group.some((l) => l.kind === k)) ?? null;
  return { kind, page: pages.length ? together(days.length ? pages.filter((p) => p.day === days[0]) : undated, unclear) : null, bought, older: days.slice(1) };
}

/** Lists of one account and one day show the same things, so each holding counts once, from the list that says the most about it. */
function together(pages: readonly Page[], unclear: Set<Unclear>): Page {
  if (pages.length === 1) return pages[0];
  const ordered = sortBy([...pages], [contentOf]);
  const holdings = uniq(ordered.flatMap((p) => p.holdings.map((h) => h.symbol))).flatMap((symbol) => {
    const rows = ordered.map((p) => p.holdings.filter((h) => h.symbol === symbol)).filter((r) => r.length);
    const shares = (r: readonly Held[]) => sum(r, (h) => h.shares);
    if (uniq(rows.map(shares)).length > 1) unclear.add("amounts");
    return sortBy(rows, [(r) => -r.filter((h) => h.bought !== null && h.cost !== null).length, (r) => -shares(r)])[0];
  });
  const cash = uniq(ordered.map((p) => p.cash).filter(Boolean));
  if (cash.length > 1) unclear.add("amounts");
  return { day: pages[0].day, holdings, cash: cash.length ? Math.min(...cash) : 0, skipped: sortBy(ordered, [(p) => -p.skipped.length])[0].skipped };
}

/** Lists that overlap show the same purchases, so for each day and symbol only the longest one counts. */
function longest(lists: readonly (readonly Bought[])[]): Bought[] {
  const most = new Map<string, Bought>();
  for (const list of lists)
    for (const [key, trades] of Object.entries(groupBy(list, (t) => `${t.symbol} ${t.day}`))) {
      const shares = sum(trades, (t) => t.shares);
      if (shares > (most.get(key)?.shares ?? 0)) most.set(key, { ...trades[0], shares });
    }
  return [...most.values()];
}
