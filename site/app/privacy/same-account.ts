/**
 * Recognizes one account in several files, and keeps only its newest holdings.
 *
 * The end of an account number, its name and what it holds are compared while the files are read. Nothing that comes out
 * of here has a number or a name in it. Where the files leave it open, that is said in `unclear`.
 */
import { sortBy, uniq } from "es-toolkit";
import type { Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import type { Holding, Kind, Trade } from "./statement-file.ts";

/** What can be seen of an account number: all of "4417-1111", and the end of "...1111" or "XXXX1111". */
export interface Shown {
  digits: string;
  letters: string;
  whole: boolean;
}
export function numberIn(text: string): Shown | null {
  const hidden = /(?:\.{2,}|…|[xX*•]{2,})[\sxX*•.…-]*(\d[\d-]*\d)/.exec(text);
  const whole = /(?<![A-Za-z\d])([A-Z]{0,3})(\d[\d-]{3,14}\d)(?![A-Za-z\d])/i.exec(text) ?? /(?<![A-Za-z\d])()(\d{2,4}(?: \d{2,4}){1,3})(?![A-Za-z\d])/.exec(text);
  const end = /(?:^|[\s(#-])(\d{4})\)?$/.exec(text.trim());
  const digits = (hidden?.[1] ?? whole?.[2] ?? end?.[1] ?? "").replace(/\D/g, "");
  if (digits.length < 3) return null;
  const all = !hidden && digits.length > 4;
  return { digits, letters: all && whole ? whole[1].toUpperCase() : "", whole: all };
}
export function isSame(a: Shown, b: Shown): boolean {
  if (a.whole && b.whole) return a.digits === b.digits && (a.letters === b.letters || !a.letters || !b.letters);
  return (!a.whole && b.digits.endsWith(a.digits)) || (!b.whole && a.digits.endsWith(b.digits));
}
/** Accounts of two different kinds are two accounts, even when the last digits agree. */
export const fits = (a: Kind | null, b: Kind | null): boolean => !a || !b || a === b;

type Held = Omit<Holding, "account">;
type Bought = Omit<Trade, "account">;
/** What an account held on one day. */
export interface Page {
  day: Day | null;
  holdings: Held[];
  cash: number;
  skipped: string[];
}
/** One account as one file shows it. */
export interface Reading {
  file: number;
  number: Shown | null;
  name: string;
  kind: Kind | null;
  pages: Page[];
  bought: Bought[];
}
export type Unclear =
  /** Files without an account number that list the same purchases count as one account. */
  | "alike"
  /** Accounts that may be one and the same, counted as two. */
  | "apart"
  /** A list of trades that could belong to any of the accounts. */
  | "trades"
  /** Two files of one account, not both with a day: only one counts, or both do because they have nothing in common. */
  | "day" | "added"
  /** Two files of one account and one day that disagree. */
  | "amounts";

export interface Account {
  kind: Kind | null;
  page: Page;
  bought: Bought[];
  /** The days of older statements that were left out. */
  older: Day[];
}

const sharesOf = (page: Page, symbol: string) => sum(page.holdings.filter((h) => h.symbol === symbol), (h) => h.shares);
const symbolsOf = (page: Page) => new Set(page.holdings.map((h) => h.symbol));
const overlap = (a: Page, b: Page) => a.holdings.some((h) => sharesOf(b, h.symbol)) || (a.cash !== 0 && b.cash !== 0);
const isCopy = (a: Page, b: Page) =>
  (!a.cash || !b.cash || a.cash === b.cash) && symbolsOf(a).size === symbolsOf(b).size && [...symbolsOf(a)].every((s) => sharesOf(a, s) === sharesOf(b, s));

/** Files often print a total for a holding as well as each purchase. Only the total has no date. */
function withoutTotals(page: Page): Page {
  const dated = new Map<string, number>();
  for (const h of page.holdings) if (h.bought !== null) dated.set(h.symbol, (dated.get(h.symbol) ?? 0) + h.shares);
  return { ...page, holdings: page.holdings.filter((h) => h.bought !== null || dated.get(h.symbol) !== h.shares) };
}
const added = (pages: readonly Page[]): Page =>
  withoutTotals({ day: pages[0].day, holdings: pages.flatMap((p) => p.holdings), cash: sum(pages, (p) => p.cash), skipped: pages.flatMap((p) => p.skipped) });

/** Tables of one file belong together, unless they show the same holdings on two days. */
function pagesOf({ pages }: Reading): Page[] {
  if (!pages.length) return [];
  const days = uniq(pages.map((p) => p.day)).sort((a, b) => (b ?? 0) - (a ?? 0));
  const byDay = days.map((day) => added(pages.filter((p) => p.day === day)));
  const again = byDay.slice(1).some((p) => p.holdings.some((h) => sharesOf(byDay[0], h.symbol)));
  return again ? byDay : [added(sortBy(pages, [(p) => -(p.day ?? 0)]))];
}

/** Sorts what the files show by account. The accounts come in the order in which they first appear. */
export function accountsOf(readings: readonly Reading[]): { accounts: Account[]; unclear: Unclear[] } {
  const unclear = new Set<Unclear>();
  const groups: Reading[][] = [];
  // Whole numbers first, then ends of numbers, then holdings without a number, then trades without one.
  const rank = (r: Reading) => (r.number ? (r.number.whole ? 0 : 1) : r.pages.length ? 2 : 3);
  for (const r of sortBy([...readings], [rank])) {
    const home = homeOf(r, groups, unclear);
    if (home) home.push(r);
    else groups.push([r]);
  }
  const place = new Map(readings.map((r, i) => [r, i]));
  const first = (group: Reading[]) => Math.min(...group.map((r) => place.get(r)!));
  const accounts = sortBy(groups, [first]).map((group) => accountFrom(sortBy(group, [(r) => place.get(r)!]), unclear));
  return { accounts, unclear: [...unclear] };
}

const kindIn = (group: readonly Reading[]) => group.find((r) => r.kind)?.kind ?? null;

function homeOf(r: Reading, groups: readonly Reading[][], unclear: Set<Unclear>): Reading[] | undefined {
  const { number } = r;
  if (number) {
    const same = groups.filter((g) => g.some((o) => o.number && isSame(o.number, number) && ((o.number.whole && number.whole) || fits(kindIn(g), r.kind))));
    if (same.length > 1) unclear.add("apart");
    return same.length === 1 ? same[0] : undefined;
  }
  // One file tells its own accounts apart, and so do two different names.
  const could = groups.filter((g) => fits(kindIn(g), r.kind) && g.every((o) => o.file !== r.file && (o.number || !o.name || !r.name || o.name === r.name)));
  if (!r.pages.length) {
    if (!r.bought.length) return undefined;
    const proven = could.filter((g) => g.some((o) => sharesPurchase(o, r)));
    const named = could.filter((g) => g.every((o) => !o.number && o.name === r.name) && kindIn(g) === r.kind);
    if (proven.length > 1 || (!proven.length && named.length !== 1 && could.length)) unclear.add("trades");
    return proven[0] ?? (named.length === 1 ? named[0] : undefined);
  }
  const answers = could.map((g) => ({ g, is: compare(g, r) }));
  const same = answers.find((a) => a.is === "same");
  if (same) unclear.add("alike");
  else if (answers.some((a) => a.is === "perhaps")) unclear.add("apart");
  return same?.g;
}

const purchase = (p: { symbol: string; shares: number }, day: Day | null) => `${p.symbol} ${day} ${p.shares}`;
const purchasesIn = (r: Reading) => [...r.pages.flatMap((p) => p.holdings).filter((h) => h.bought !== null).map((h) => purchase(h, h.bought)), ...r.bought.map((t) => purchase(t, t.day))];
function sharesPurchase(a: Reading, b: Reading): boolean {
  const known = new Set(purchasesIn(a));
  return purchasesIn(b).some((p) => known.has(p));
}

/** Whether holdings without an account number are those of an account from another file. */
function compare(group: readonly Reading[], r: Reading): "same" | "perhaps" | "different" {
  const lines = (page: Page) => page.holdings.map((h) => `${purchase(h, h.bought)} ${h.cost}`);
  const all = group.flatMap(pagesOf).flatMap((a) => pagesOf(r).map((b): "same" | "perhaps" | "different" => {
    const known = new Set(lines(a));
    const shared = lines(b).filter((l) => known.has(l)).length;
    // Two people can hold the same things, but on one day one account has only one list of them.
    if (a.day !== null && a.day === b.day) return !overlap(a, b) || !shared ? "different" : isCopy(a, b) ? "same" : "perhaps";
    return shared && shared * 2 >= Math.min(a.holdings.length, b.holdings.length) ? "same" : "perhaps";
  }));
  if (!all.length) return group.some((o) => sharesPurchase(o, r)) ? "same" : "perhaps";
  return all.includes("same") ? "same" : all.includes("perhaps") ? "perhaps" : "different";
}

function accountFrom(group: readonly Reading[], unclear: Set<Unclear>): Account {
  const older: Day[] = [];
  const left: Page[] = [];
  /** A file without a day was made after the last purchase in it. */
  const after = (p: Page) => p.day ?? Math.max(0, ...p.holdings.map((h) => h.bought ?? 0));
  const pages = sortBy(group.flatMap(pagesOf), [(p) => -after(p), (p) => Number(p.day === null)]);
  let page: Page = pages[0] ?? { day: null, holdings: [], cash: 0, skipped: [] };
  for (const p of pages.slice(1)) {
    const sameDay = p.day !== null && p.day === page.day;
    if (p.day !== null && p.day < after(page)) older.push(p.day);
    else if (isCopy(p, page)) page = combined(page, p);
    else if (sameDay) {
      if ([...symbolsOf(p)].some((s) => sharesOf(page, s) && sharesOf(page, s) !== sharesOf(p, s)) || (p.cash && page.cash && p.cash !== page.cash)) unclear.add("amounts");
      page = combined(page, p);
    } else if (overlap(p, page)) unclear.add("day");
    else {
      unclear.add("added");
      page = combined(page, p);
    }
    left.push(p);
  }
  // What was bought lately can block a loss, even if it was sold again before the newest statement.
  const lists = [...group.map((r) => r.bought), ...left.map((p) => p.holdings.flatMap((h): Bought[] => (h.bought === null ? [] : [{ symbol: h.symbol, shares: h.shares, day: h.bought }])))];
  return { kind: kindIn(group), page, bought: onceEach(lists), older };
}

/** Everything in both, and what is in both only once, from the file that says more about it. */
function combined(a: Page, b: Page): Page {
  const says = (page: Page, symbol: string) => page.holdings.filter((h) => h.symbol === symbol && h.bought !== null && h.cost !== null).length;
  const better = (s: string) => !sharesOf(a, s) || (sharesOf(a, s) === sharesOf(b, s) && says(b, s) > says(a, s));
  const fromB = new Set([...symbolsOf(b)].filter(better));
  return {
    day: a.day ?? b.day,
    holdings: [...a.holdings.filter((h) => !fromB.has(h.symbol)), ...b.holdings.filter((h) => fromB.has(h.symbol))],
    cash: a.cash || b.cash,
    skipped: a.skipped.length >= b.skipped.length ? a.skipped : b.skipped,
  };
}

/** Lists that overlap show the same purchases, so for each day and symbol the longest one counts. */
function onceEach(lists: readonly Bought[][]): Bought[] {
  const key = (t: Bought) => `${t.symbol} ${t.day}`;
  const best = new Map<string, { list: number; shares: number }>();
  for (const [list, trades] of lists.entries())
    for (const k of new Set(trades.map(key))) {
      const shares = sum(trades.filter((t) => key(t) === k), (t) => t.shares);
      if (shares > (best.get(k)?.shares ?? 0)) best.set(k, { list, shares });
    }
  return lists.flatMap((trades, list) => trades.filter((t) => best.get(key(t))!.list === list));
}
