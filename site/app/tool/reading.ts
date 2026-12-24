/** What to say about a file that was read: what was found and kept, what was left out, and what to try when there is nothing to work with. */
import { WASH_DAYS, yearOf, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { capital, dollars, inWords, list, longDate, plural } from "../format.ts";
import type { Findings } from "../privacy/findings.ts";
import type { Unclear } from "../privacy/same-account.ts";
import type { Statement } from "../privacy/statement-file.ts";
import type { Client } from "./client.ts";

/** A heading and a way forward for a file with no purchases to work with. */
export function nothingFound(s: Statement, f: Findings): { title: string; instead: string } | undefined {
  if (f.lots.length) return undefined;
  if (f.others && !f.accounts)
    return { title: "This account has a tax return of its own", instead: "It belongs to a child, a charity or a trust, and losses there cannot cancel tax on anyone else's return." };
  if (f.accounts && f.accounts === f.retirement)
    return {
      title: "Only accounts where sales are not taxed",
      instead: `So there is no tax for a loss to cancel. What such an account buys still matters, because within ${WASH_DAYS} days of a sale in an ordinary account it blocks that loss for good. Drop the files of all the accounts together, and they are read as one.`,
    };
  const title = "No profits or losses could be worked out";
  if (f.investments) return { title, instead: 'That takes what each investment cost and what it is worth now, written like 1,234.56. Look for a download that says "cost basis" or "lots".' };
  if (s.bought.length) return { title, instead: "This is a list of trades. Drop it together with a file of the holdings, and the two are read as one." };
  if (s.skipped.has("holding without a symbol"))
    return {
      title: "Its investments have no symbols",
      instead: "That is usual for a workplace plan such as a 401(k). Sales inside one are not taxed, so it has no losses to use. In a file from a brokerage, look for a column with symbols, such as NKE for Nike.",
    };
  return { title, instead: "That takes a column with symbols, such as NKE for Nike, and one with the number of shares." };
}

const UNCLEAR: Readonly<Record<Unclear, string>> = {
  apart: "Some of these files may show the same account, and it is not certain. They count as separate accounts, so a holding may be in here twice. If they are the same account, open only the newest file.",
  trades: "Some trades may be from an account that is in here already, and it is not certain. They count as another account's, so a purchase may block a loss twice. If that account is for retirement, a loss it blocks is gone for good.",
  day: "Two files of one account do not both say which day they are from, so it is not certain which one is newer. Open only the newest file.",
  amounts: "Two files of one account are from the same day but show different amounts, and only one of the amounts counts. Open only one of the files.",
};
/** "November 30 to December 22, 2026", with the year once if it is the same. */
const fromTo = (from: Day, to: Day, date: (d: Day) => string) => (from === to ? date(to) : `${yearOf(from) === yearOf(to) ? date(from).replace(/, \d+$/, "") : date(from)} to ${date(to)}`);
const isDayless = (s: Statement) => s.counted.some((c) => c.day === null);
/** The day or days the prices are from, and whether there are some that no file gives. */
export function priceDays({ file, asOf }: Client, date = longDate): string {
  if (!file) return date(asOf);
  const { prices } = file.statement;
  return [prices && fromTo(...prices, date), isDayless(file.statement) || !prices ? "an unknown day" : ""].filter(Boolean).join(" and ");
}
export const oldestPrices = (c: Client): Day => c.file?.statement.prices?.[0] ?? c.asOf;
/** What to say about prices that are more than a week old. */
export function oldPrices(c: Client, today: Day): string | undefined {
  if (!c.file || today - oldestPrices(c) <= 7) return undefined;
  return `The prices are from ${priceDays(c)}. Read newer files before placing these orders.`;
}

/** What the files leave open about the accounts in them. The amounts can be wrong because of it. */
export function warnings(c: Client): string[] {
  if (!c.file) return [];
  const { unclear, prices } = c.file.statement;
  const apart = prices && (prices[0] < prices[1] || isDayless(c.file.statement));
  return [...unclear.map((u) => UNCLEAR[u]), ...(apart ? [`The accounts are from different days, ${priceDays(c)}. What an account bought or sold after its own day may be missing here.`] : [])];
}

const KIND = { taxable: "Taxable", retirement: "For retirement", other: "With a tax return of its own, so nothing in it counts" };
/** When files were put together: one line for each account, so that a mistake in doing so can be seen. */
export function countedAccounts(s: Statement): { about: string; text: string }[] {
  if (s.files < 2 && !s.counted.some((c) => c.older.length)) return [];
  return s.counted.map(({ day, older, undated, copies, byEnding }, i) => {
    const { kind, cash } = s.accounts[i];
    const holdings = s.holdings.filter((h) => h.account === i);
    const n = new Set(holdings.map((h) => h.symbol)).size;
    const unpriced = new Set(holdings.filter((h) => h.worth === null).map((h) => h.symbol)).size;
    const things = [n ? plural(n, "holding") : "", cash ? (cash > 0 ? "cash" : "a debt") : ""].filter(Boolean);
    const worth = `, ${dollars(sum(holdings, (h) => h.worth ?? 0) + cash)} in all${unpriced ? `, without ${n === 1 ? "its value" : `the value of ${inWords(unpriced)}`}` : ""}`;
    const what = day === undefined ? "only trades" : things.length ? `${list(things)}${worth}` : "nothing that can be counted";
    const left = [
      older.length ? `what it held on ${list(older.map(longDate))}` : "",
      undated ? plural(undated, "list") + " without a day" : "",
      copies ? (copies === 1 ? "a copy" : `${inWords(copies)} copies`) + " of the same file" : "",
    ].filter(Boolean);
    return {
      about: `Account ${i + 1}`,
      text: [
        `${kind ? KIND[kind] : "Of no stated kind, so it counts as taxable"}${day === undefined ? "" : day === null ? ", from an unknown day" : `, from ${longDate(day)}`}: ${what}.`,
        left.length ? `Left out: ${list(left)}.` : "",
        byEnding && !older.length ? BY_ENDING : "",
      ].filter(Boolean).join(" "),
    };
  });
}
const BY_ENDING = "Its files were put together by the last digits of the account number.";

/** What older files are still good for, and how sure it is that they are of the same account. */
function olderNote({ counted }: Statement): string {
  const older = counted.filter((c) => c.older.length);
  const byEnding = older.filter((c) => c.byEnding).length;
  return `Only the newest holdings and cash of an account count. Purchases in the older files still count for the ${WASH_DAYS} days in which they can block a loss.${
    byEnding ? ` ${byEnding === older.length ? (byEnding === 1 ? "The account was" : "The accounts were") : `${capital(plural(byEnding, "account"))} ${byEnding === 1 ? "was" : "were"}`} recognized only by the last digits of ${byEnding === 1 ? "its number" : "their numbers"}.` : ""
  }`;
}

/** One line for each thing worth knowing about how a file was read. */
export function readingNotes(s: Statement, f: Findings): { about: string; text: string }[] {
  const skipped = [...s.skipped].map(([what, n]) => `${inWords(n)} ${n === 1 ? what : what.replace(/^\w+/, "$&s")}`);
  /** Holdings in retirement accounts need no cost, but without a value they add nothing. */
  const unpriced = s.holdings.filter((h) => s.accounts[h.account].kind === "retirement" && h.worth === null).length;
  const left = [
    f.others ? `${plural(f.others, "account")} with a tax return of ${f.others === 1 ? "its" : "their"} own, as a child's or a charity's` : "",
    f.incomplete ? `${plural(f.incomplete, "holding")} without a cost or a value` : "",
    unpriced ? `${plural(unpriced, "retirement holding")} without a value` : "",
    ...skipped,
    s.unread ? `${plural(s.unread, "file")} with no table of investments` : "",
  ].filter(Boolean);
  /** The accounts are listed one by one, with their days. */
  const listed = countedAccounts(s).length > 0;
  // A heading that is not a known one could be anybody's name.
  const dropped = [...s.dropped, ...(s.unnamed ? [`${inWords(s.unnamed)} ${s.dropped.length ? "other " : ""}${s.unnamed === 1 ? "column" : "columns"}`] : [])];
  const assumed = [
    s.asOf === null ? "The file does not say which day it is from, so everything counts from today." : "",
    f.untyped && !listed ? `${capital(plural(f.untyped, "account"))} did not say what kind ${f.untyped === 1 ? "it is, and counts as an ordinary one" : "they are, and count as ordinary ones"}.` : "",
    f.undated.size ? `${capital(plural(f.undated.size, "purchase"))} had no date and count${f.undated.size === 1 ? "s" : ""} as held for more than a year.` : "",
  ].filter(Boolean);
  return [
    { about: "Found", text: `${capital(plural(f.investments, "investment"))} in ${plural(f.accounts, "account")}${f.retirement ? `, ${inWords(f.retirement)} for retirement` : ""}${s.prices && !listed ? `, on ${longDate(s.prices[1])}` : ""}.` },
    { about: "Kept", text: `The columns ${list(s.kept)}.` },
    ...(dropped.length ? [{ about: "Dropped", text: `${capital(list(dropped))}.` }] : []),
    ...(s.counted.some((c) => c.older.length) ? [{ about: "Older files", text: olderNote(s) }] : []),
    ...(left.length ? [{ about: "Left out", text: `${capital(list(left))}.` }] : []),
    ...(assumed.length ? [{ about: "Assumed", text: assumed.join(" ") }] : []),
  ];
}

/** What a file cannot show about blocked losses, however well it was read. */
export function unseen(s: Statement, cash: number): string {
  const options = s.skipped.has("option") ? "An option to buy the same stock can block a loss too, and the options in the file were not looked at. " : "";
  const open = s.unclear.map((u) => `${UNCLEAR[u]} `).join("");
  return `${open}${options}No file shows purchases still to come, such as reinvested dividends, or an account that is missing from it, such as a spouse's. Nor does it say what was a gift, and for a gift the loss can be smaller than shown.${cash < 0 ? ` The account owes ${dollars(-cash)}.` : ""}`;
}
