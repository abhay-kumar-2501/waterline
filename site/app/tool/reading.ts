/** What to say about a file that was read: what was found and kept, what was left out, and what to try when there is nothing to work with. */
import { WASH_DAYS, type Day } from "../engine/dates.ts";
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
const PRICES = ([from, to]: readonly [Day, Day], date = longDate) => (from === to ? date(to) : `${date(from)} to ${date(to)}`);

/** What the files leave open about the accounts in them. The amounts can be wrong because of it. */
export function warnings({ file }: Client): string[] {
  if (!file) return [];
  const { unclear, prices } = file.statement;
  const apart = prices && prices[0] < prices[1];
  return [...unclear.map((u) => UNCLEAR[u]), ...(apart ? [`The accounts are from different days, ${PRICES(prices)}. What an account bought or sold after its own day may be missing here.`] : [])];
}
/** The day or days the prices are from, and the oldest of them. */
export const priceDays = (c: Client, date = longDate): string => PRICES(c.file?.statement.prices ?? [c.asOf, c.asOf], date);
export const oldestPrices = (c: Client): Day => c.file?.statement.prices?.[0] ?? c.asOf;

/** The statements that a newer one replaces. */
function olderNote({ older }: Statement): string {
  const accounts = new Set(older.map((o) => o.account)).size;
  const days = [...new Set(older.map((o) => o.day))].sort((a, b) => b - a);
  const from = days.length > 1 ? `older statements, the latest of them from ${longDate(days[0])}` : `an older statement from ${longDate(days[0])}`;
  return `${capital(plural(accounts, "account"))} ${accounts > 1 ? "were" : "was"} also in ${from}. Only the newest holdings and cash of an account count. Purchases in the older files still count for the ${WASH_DAYS} days in which they can block a loss.`;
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
  // A heading that is not a known one could be anybody's name.
  const dropped = [...s.dropped, ...(s.unnamed ? [`${inWords(s.unnamed)} ${s.dropped.length ? "other " : ""}${s.unnamed === 1 ? "column" : "columns"}`] : [])];
  const assumed = [
    s.asOf === null ? "The file does not say which day it is from, so everything counts from today." : s.dayless ? `${capital(plural(s.dayless, "account"))} did not say which day ${s.dayless === 1 ? "it is" : "they are"} from.` : "",
    f.untyped ? `${capital(plural(f.untyped, "account"))} did not say what kind ${f.untyped === 1 ? "it is, and counts as an ordinary one" : "they are, and count as ordinary ones"}.` : "",
    f.undated.size ? `${capital(plural(f.undated.size, "purchase"))} had no date and count${f.undated.size === 1 ? "s" : ""} as held for more than a year.` : "",
  ].filter(Boolean);
  return [
    { about: "Found", text: `${capital(plural(f.investments, "investment"))} in ${plural(f.accounts, "account")}${f.retirement ? `, ${inWords(f.retirement)} for retirement` : ""}${s.prices ? `, ${s.prices[0] < s.prices[1] ? "from" : "on"} ${PRICES(s.prices)}` : ""}.` },
    { about: "Kept", text: `The columns ${list(s.kept)}.` },
    ...(dropped.length ? [{ about: "Dropped", text: `${capital(list(dropped))}.` }] : []),
    ...(s.older.length ? [{ about: "Older files", text: olderNote(s) }] : []),
    ...(s.copies ? [{ about: "Opened twice", text: `${capital(plural(s.copies, "file"))} ${s.copies > 1 ? "were copies of others" : "was a copy of another"} and did not count.` }] : []),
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
