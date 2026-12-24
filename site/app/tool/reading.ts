/** What to say about a file that was read: what was found and kept, what was left out, and what to try when there is nothing to work with. */
import { WASH_DAYS } from "../engine/dates.ts";
import { capital, dollars, inWords, list, longDate, plural } from "../format.ts";
import type { Findings } from "../privacy/findings.ts";
import type { Unclear } from "../privacy/same-account.ts";
import type { Statement } from "../privacy/statement-file.ts";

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
  alike: "Files without a full account number list the same purchases, so they count as one account. If they are two accounts, open files that show the account numbers.",
  apart: "Some of these files could be about the same account, and they do not say. They count as separate accounts, so the same holding may be in here twice. Open only the newest file of each account.",
  trades: "A list of trades does not say clearly which account it is from. A purchase in it may be counted twice, or as made in the wrong kind of account.",
  day: "Two files of one account do not both say which day they are from, so only one of them counts, and it may not be the newer one. Open only the newest file.",
  added: "Two files of one account do not both say which day they are from. They have no holding in common, so both count. If one of them is older, open only the newer one.",
  amounts: "Two files of one account are from the same day but show different amounts, so only one of the amounts counts. Open only one of the files.",
};
/** What the files leave open about which holdings belong together. The amounts can be wrong because of it. */
export const warnings = (s: Statement): string[] => s.unclear.map((u) => UNCLEAR[u]);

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
  const assumed = [
    s.asOf === null ? "The file does not say which day it is from, so everything counts from today." : "",
    f.untyped ? `${capital(plural(f.untyped, "account"))} did not say what kind ${f.untyped === 1 ? "it is, and counts as an ordinary one" : "they are, and count as ordinary ones"}.` : "",
    f.undated.size ? `${capital(plural(f.undated.size, "purchase"))} had no date and count${f.undated.size === 1 ? "s" : ""} as held for more than a year.` : "",
  ].filter(Boolean);
  return [
    { about: "Found", text: `${capital(plural(f.investments, "investment"))} in ${plural(f.accounts, "account")}${f.retirement ? `, ${inWords(f.retirement)} for retirement` : ""}${s.asOf === null ? "" : `, on ${longDate(s.asOf)}`}.` },
    { about: "Kept", text: `The columns ${list(s.kept)}.` },
    ...(s.dropped.length ? [{ about: "Dropped", text: `${capital(list(s.dropped))}.` }] : []),
    ...(s.older.length ? [{ about: "Older files", text: olderNote(s) }] : []),
    ...(left.length ? [{ about: "Left out", text: `${capital(list(left))}.` }] : []),
    ...(assumed.length ? [{ about: "Assumed", text: assumed.join(" ") }] : []),
  ];
}

/** What a file cannot show about blocked losses, however well it was read. */
export function unseen(s: Statement, cash: number): string {
  const options = s.skipped.has("option") ? "An option to buy the same stock can block a loss too, and the options in the file were not looked at. " : "";
  return `${[...warnings(s), ""].join(" ")}${options}No file shows purchases still to come, such as reinvested dividends, or an account that is missing from it, such as a spouse's. Nor does it say what was a gift, and for a gift the loss can be smaller than shown.${cash < 0 ? ` The account owes ${dollars(-cash)}.` : ""}`;
}
