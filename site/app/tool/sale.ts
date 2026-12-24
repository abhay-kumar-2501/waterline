/** Selling losing purchases for one client: what blocks a loss, where each dollar of it goes, what to buy instead and what to check first. */
import { jobFund } from "../data/names.ts";
import { SWAPS, type Swap } from "../data/swaps.ts";
import { iso, longTermFrom, WASH_DAYS, yearOf, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { extraLater, freeProfit, harvest, type Harvest } from "../engine/harvest.ts";
import { clearDay, worthOf, type Lot, type Purchase } from "../engine/lots.ts";
import { nameOf, TODAY } from "../engine/market.ts";
import { groupOf } from "../engine/same.ts";
import type { Return } from "../engine/tax.ts";
import { capital, dollars, dollarsAndCents, inText, inWords, list, longDate, monthDay, plural } from "../format.ts";
import { isUndated, isUnsure, losing, now, saleDays, SHARE, type Client, type Work } from "./client.ts";
import { unseen } from "./reading.ts";

/** The tax year a sale counts for. */
export const taxYearOf = (c: Client): number => yearOf(saleDays(c)[0]);

const keyOf = (p: { ticker: string; shares: number }, on: Day) => `${p.ticker} ${on} ${p.shares}`;

/**
 * Every purchase that can block a loss when only the ticked ones are sold. A losing purchase that is kept blocks others
 * if it is recent enough, and one that is sold as a whole blocks nothing, even when a list of trades shows it as well.
 */
export function blockers(c: Client, ticked: ReadonlySet<string>): Purchase[] {
  const recent = losing(c).filter((l) => l.bought >= c.asOf - WASH_DAYS && !isUndated(c, l.id));
  const sold = new Set(recent.filter((l) => ticked.has(l.id)).map((l) => keyOf(l, l.bought)));
  const listed = c.recent.filter((p) => p.ira || !sold.has(keyOf(p, p.day)));
  const known = new Set(listed.filter((p) => !p.ira).map((p) => keyOf(p, p.day)));
  const kept = recent.filter((l) => !ticked.has(l.id) && !known.has(keyOf(l, l.bought)));
  return [...listed, ...kept.map((l): Purchase => ({ id: `kept ${l.id}`, ticker: l.ticker, day: l.bought, shares: l.shares, ira: false }))];
}

/** What the ticked sales do to the client's tax year. */
export function saleOf(c: Client, { year, on, ticked }: Pick<Work, "year" | "on" | "ticked">): Harvest {
  const chosen = new Set(ticked);
  return harvest(year, losing(c).filter((l) => chosen.has(l.id)), on, blockers(c, chosen));
}

/** The largest losses first, until more of them save nothing more this year, and without those that turn out not to matter. */
export function enough(c: Client, work: Pick<Work, "year" | "on">): string[] {
  const all = losing(c).map((l) => l.id);
  const saved = (ticked: readonly string[]) => saleOf(c, { ...work, ticked }).saved;
  const goal = saved(all) - 1_00;
  if (goal <= 0) return [];
  let kept = all.slice(0, all.findIndex((_, i) => saved(all.slice(0, i + 1)) > goal) + 1);
  for (const id of kept.toReversed()) {
    const without = kept.filter((k) => k !== id);
    if (saved(without) > goal) kept = without;
  }
  return kept;
}

export interface Uses {
  blocked: number;
  /** Profit cancelled this year, other income this year, and what waits for the next one. The four add up to the losses sold. */
  profit: number;
  income: number;
  carried: number;
  /** Extra profit in what is bought instead, after the losses that wait. */
  postponed: number;
}

/** Where every dollar of the losses goes. Only what the sales add counts, not losses from earlier years. */
export function usesOf(h: Harvest): Uses {
  const profitIn = (t: Harvest["before"]) => Math.max(0, t.netShort + t.netLong);
  const profit = profitIn(h.before) - profitIn(h.after);
  const carried = h.left - h.before.carryShort - h.before.carryLong;
  return { blocked: h.blocked, profit, income: h.counted - profit - carried, carried, postponed: extraLater({ ...h, left: carried }) };
}

const SWAP_OF_GROUP = new Map(Object.entries(SWAPS).map(([ticker, swap]) => [groupOf(ticker), swap]));
/**
 * What to buy instead: the usual stand-in, or the stand-in for that one, or another fund that does the same job. It is
 * never something that is sold at a loss on the same day, because that would block the loss.
 */
export function swapFor(ticker: string, sold: ReadonlySet<string>): Swap | undefined {
  const first = SWAP_OF_GROUP.get(groupOf(ticker));
  const second = first && SWAP_OF_GROUP.get(groupOf(first.ticker));
  const job = jobFund(ticker);
  const same = job && { name: nameOf(job), ticker: job };
  return [first, second, same].filter((s) => !!s).find((s) => groupOf(s.ticker) !== groupOf(ticker) && !sold.has(groupOf(s.ticker)));
}
export const groupsOf = (lots: readonly Lot[]): Set<string> => new Set(lots.map((l) => groupOf(l.ticker)));

export function answer(h: Harvest, all: number, tax: number): string {
  if (!all) return "No purchase is worth less than it cost";
  if (!h.sold.length) return "Tick a purchase to see what selling it saves";
  const what = `Selling ${plural(h.sold.length, "losing purchase")}`;
  if (h.saved > 0) return `${what} saves ${dollarsAndCents(h.saved)} of federal tax in ${tax}`;
  if (h.blocked === h.losses) return `${what} saves nothing, because every loss is blocked on this date`;
  return h.before.total ? `${what} saves no federal tax in ${tax}` : `No federal tax is due in ${tax}, so a loss has nothing to cancel`;
}

/** The sales as rows for a spreadsheet. */
export function orders(c: Client, h: Harvest, on: Day): string[][] {
  const sold = groupsOf(h.sold.map((s) => s.lot));
  const money = (cents: number) => (cents / 100).toFixed(2);
  return [
    ["Date", "Action", "Symbol", "Shares", "Bought", "Cost", "Worth", "Loss", "Blocked", "Buy instead, for example"],
    ...h.sold.map(({ lot, proceeds, gain, blocked }) => [
      iso(on),
      "Sell",
      lot.ticker,
      String(lot.shares / SHARE),
      isUndated(c, lot.id) ? "" : iso(lot.bought),
      money(lot.cost),
      money(proceeds),
      money(-gain),
      money(blocked),
      swapFor(lot.ticker, sold)?.ticker ?? "",
    ]),
  ];
}

export interface Check {
  about: string;
  text: string;
}
/** Names in a sentence, or how many there are when that would be too long. */
const named = (tickers: readonly string[]) => (tickers.length > 3 ? `${inWords(tickers.length)} of the holdings` : list(tickers.map((t) => inText(nameOf(t)))));
const tickersOf = (lots: readonly Lot[]) => [...new Set(lots.map((l) => l.ticker))];

/** What an advisor should look at before placing these orders. */
export function checks(c: Client, { year, on, ticked }: Pick<Work, "year" | "on" | "ticked">, h: Harvest, today = now()): Check[] {
  const out: Check[] = [];
  const sold = h.sold.map((s) => s.lot);
  const [, last] = saleDays(c);
  if (h.blocked > 0) {
    const tickers = tickersOf(h.sold.filter((s) => s.blocked).map((s) => s.lot));
    const gone = sum(h.sold.flatMap((s) => s.matches).filter((m) => m.purchase.ira), (m) => m.loss);
    const later = h.blocked - gone;
    const bought = blockers(c, new Set(ticked));
    const clear = Math.max(...tickers.map((t) => clearDay(t, on, bought)));
    out.push({
      about: "Blocked",
      text: [
        `${capital(named(tickers))} ${tickers.length > 1 ? "were" : "was"} bought within ${WASH_DAYS} days of the sale.`,
        gone ? `${dollarsAndCents(gone)} of the loss would be gone for good, because a retirement account did the buying.` : "",
        later ? `${dollarsAndCents(later)} would be added to the cost of the new shares, so that part is only delayed.` : "",
        clear <= last ? `From ${monthDay(clear)} on, none of these purchases blocks anything.` : `No later date in ${yearOf(on)} avoids that.`,
      ].filter(Boolean).join(" "),
    });
  }
  const unsure = tickersOf(sold).filter((t) => isUnsure(c, t, on));
  if (unsure.length)
    out.push({ about: "Not in the file", text: `For ${named(unsure)}, the file does not say when every share was bought. Check that none came within ${WASH_DAYS} days of the sale.` });
  if (c.file && today - c.asOf > 7) out.push({ about: "Old prices", text: `The prices are from ${longDate(c.asOf)}. Read a newer file before placing these orders.` });
  if (taxYearOf(c) !== yearOf(TODAY)) out.push({ about: "Another year", text: `The tax is worked out with the federal rules for ${yearOf(TODAY)}, not with those for ${taxYearOf(c)}.` });
  if (sold.length)
    out.push({
      about: "Afterwards",
      text: `Nobody on this tax return may buy the same thing back for ${WASH_DAYS} days, in any account. Switch automatic reinvesting off first. Another fund on the same index counts as the same thing.`,
    });
  if (c.file) out.push({ about: "Other accounts", text: unseen(c.file.statement, c.cash) });
  const room = roomAtZero(c, year);
  if (room) out.push({ about: "Profit at 0%", text: `Before any losses, this year has room for ${dollars(room)} of long-term profit without more federal tax. Selling winners up to that and buying them back raises their cost for free. The profit still counts as income, which can raise state tax and the price of health insurance.` });
  out.push({ about: "Not included", text: "State tax. A real return can also differ by a few dollars, because below $100,000 of taxable income the tax is read from a printed table." });
  return out;
}

/** Long-term profit the client has and could take this year at no federal tax. Nothing when losses would be used up by it. */
export function roomAtZero(c: Client, year: Return): number {
  if (year.carriedShort || year.carriedLong || year.short < 0 || year.long < 0) return 0;
  const [on] = saleDays(c);
  const winners = sum(c.lots.filter((l) => on >= longTermFrom(l.bought)), (l) => Math.max(0, worthOf(l) - l.cost));
  const room = Math.min(winners, freeProfit(year));
  return room >= 1_000_00 ? room : 0;
}
