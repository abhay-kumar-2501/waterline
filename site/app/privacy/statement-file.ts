/**
 * Turns a brokerage file into purchases, cash and trades.
 *
 * It works from a list of what may stay. Columns are recognized by their heading, and any column, row or line that is
 * not recognized is dropped, whatever it contains. Account numbers are used only to tell accounts apart, and are gone
 * once the files are read.
 */
import { uniq } from "es-toolkit";
import type { Day } from "../engine/dates.ts";
import { accountsOf, fits, isSame, numberIn, type Page, type Reading, type Unclear } from "./same-account.ts";
import { dateIn, dateInName } from "./statement-date.ts";
import { parseCents, parseDate, parseShares, parseSymbol, validCusip, valueOf } from "./values.ts";

/** Whose tax an account is part of: theirs, nobody's as long as the money stays inside, or that of a child or a charity. */
export type Kind = "taxable" | "retirement" | "other";
type Field =
  | "symbol" | "description" | "shares" | "cost" | "costEach" | "bought" | "price" | "worth"
  | "account" | "owner" | "accountType" | "household" | "date" | "action" | "asOf" | "kindOfHolding";

const HEADINGS: [Field, RegExp][] = [
  ["symbol", /^(symbol|ticker|ticker symbol|symbol\/cusip|cusip|cusip number|cusip\/symbol|security id|security symbol)$/],
  ["description", /^(description|descr\.?|security|security description|security name|name|investment|investment name|fund|fund name|holding|asset|position|instrument)$/],
  ["shares", /^(qty|quantity|shs|(shares|units)(\/(shares|units))?( held)?|share quantity|share balance|total shares|number of shares)$/],
  ["cost", /^(cost basis|cost basis total|total cost|total cost basis|adjusted cost|adjusted cost basis|original cost|purchase cost|cost)$/],
  ["costEach", /^(((average|avg\.?) )?cost( basis)?( per |\/)(share|sh)|unit cost|cost price|average cost|average cost basis|avg\.? cost|average price paid|purchase price|price paid)$/],
  ["bought", /^(date acquired|acquired|acquired date|acquisition date|acq\.? (dt|date)|open|open date|opened|opened date|date purchased|purchase date|lot date)$/],
  ["price", /^(price|last|last price|last px|market price|mkt price|close price|closing price|current price|share price|unit price|nav)$/],
  ["worth", /^(market value|mkt val|mkt value|current value|value|total value|ending value|balance|current balance)$/],
  ["account", /^((account|acct\.?)( (number|no\.?|num\.?|id))?|account number\/name|account name\/number)$/],
  ["owner", /^(account name|registration|account title|owner|client name|client|account owner|primary owner)$/],
  ["accountType", /^(account type|type of account|tax status|account registration type)$/],
  ["household", /^(household|household name|household id|family|relationship)$/],
  ["date", /^(date|date\/time|trade date|run date|transaction date|activity date)$/],
  ["action", /^(action|transaction type|trans code|transaction code|activity|transaction|activity type|type)$/],
  ["asOf", /^(as of|as of date|cob date|position date|valuation date)$/],
  ["kindOfHolding", /^(product type|security type|asset type|asset class|asset category)$/],
];
/** The short list: what may stay from a table of holdings, and from one of trades. The rest only tells rows and accounts apart. */
const HOLDINGS: ReadonlySet<Field | null> = new Set<Field>(["symbol", "shares", "cost", "costEach", "bought", "price", "worth", "accountType", "asOf"]);
const TRADES: ReadonlySet<Field | null> = new Set<Field>(["symbol", "shares", "date", "action", "accountType"]);

/** "MarketValue", "market_value" and "Market Value ($)" are all "market value", and "Account #" is "account number". */
const plainly = (heading: string) =>
  heading.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/#/g, " number ").replace(/\(.*?\)|[*:$_]/g, " ").replace(/\s+/g, " ").trim();
export const fieldOf = (heading: string): Field | null => HEADINGS.find(([, pattern]) => pattern.test(plainly(heading)))?.[0] ?? null;
export const isKept = (heading: string): boolean => HOLDINGS.has(fieldOf(heading));
export function isHeadingRow(row: readonly string[]): boolean {
  const fields = new Set(row.map(fieldOf).filter(Boolean));
  return fields.has("shares") && (fields.has("symbol") || fields.has("description")) && fields.size >= 3;
}

/** These headings stand above names in some files and above tickers in others. */
const EITHER = /^(security|investment|holding|asset|position|instrument)$/;
const TICKER = /^[A-Z]{1,5}([./-][A-Z]{1,2})?\**$/;
/** The column of tickers in a table that does not call it that: one of those, with a ticker in most of its cells. */
function tickersUnder(headings: readonly string[], rows: readonly (readonly string[])[]): number {
  const end = rows.findIndex(isHeadingRow);
  return headings.findIndex((heading, i) => {
    if (!EITHER.test(plainly(heading))) return false;
    const cells = rows.slice(0, end < 0 ? undefined : end).filter((row) => row.filter(Boolean).length >= 3).map((row) => row[i] ?? "");
    const names = cells.filter((cell) => cell && !CASH.test(cell) && !TOTAL.test(cell));
    return names.filter((cell) => TICKER.test(cell) || validCusip(cell)).length * 2 > names.length;
  });
}

/** Accounts in which a sale is not taxed: for retirement, health and education. */
const SHELTERED =
  /\b(ira|retirement|401\s?\(?[ak]\)?|403\s?\(?b\)?|457\s?\(?b\)?|457 plan|tsp|thrift savings|keogh|pension|profit[- ]sharing|defined (benefit|contribution)|deferred comp(ensation)?|annuity|hsa|health savings|529 (plan|college|savings)|coverdell|(education|college) savings)\b/i;
/** Accounts with a tax return of their own. The word "custodian" alone can also be the brokerage that holds the account. */
const SOMEONE_ELSES = /\b(utma|ugma|minors?|custodial (account|brokerage)|cust(odian)? for|c\/f|donor[- ]advised|charitable|foundation|irrevocable|estate of)\b/i;
const TAXABLE = /\b(individual|joint|trust|jtwros|wros|taxable|brokerage|tod|community|jt ten|ten com|llc)\b/i;
/** These also turn up in family names and as the last digits of account numbers, so any word above comes first. */
const PERHAPS_SHELTERED = /\b(roth|traditional|simple|sep|rollover|esa|457|529)\b/i;
export const kindOf = (text: string): Kind | null =>
  SHELTERED.test(text) ? "retirement" : SOMEONE_ELSES.test(text) ? "other" : TAXABLE.test(text) ? "taxable" : PERHAPS_SHELTERED.test(text) ? "retirement" : null;

const ACCOUNT_IN_TEXT = [
  /\b(?:account|acct)\b\.?\s*(?:number|no\.?|#|num)?\s*[:#]?\s*([A-Z]{0,3}\d[\d-]{4,14})\b/i,
  /((?:\.{3}|…|[xX*]{2,}-?)\d{3,6})\b/,
  /\b([A-Z]\d{8}|\d{4}-\d{4}|\d{8,9})\b/,
  /\b(?:brokerage|ira|individual|joint|trust|account)\s+(-\d{4})(?![\d.,])/i,
];
const CASH = /^(cash|cash & cash investments|cash and cash investments|cash balance|core|bank sweep|sweep|cash & sweep.*|(fdic[- ])?insured deposit.*|bank deposit.*|held in (cash|fcash|money market)|pending activity)$/i;
const TOTAL = /^((account|grand|sub|household|portfolio)[ -]?)?totals?\b/i;
/** US money market funds have five letters ending in XX, and a share is always worth a dollar. */
const MONEY_FUND = /^[A-Z]{3}XX$/;
/** How brokerages name cash that has no ticker, in the name of the holding or in the column that says what it is. */
const CASH_NAME = /\b(bank deposit|insured deposit|deposit (account|program|sweep)|sweep (account|program|deposit)|money market)\b/i;
const CASH_KIND = /\b(cash|money market|bank deposit|sweep)\b/i;
const OPTION = /\b(call|put)\b|\d{2}\/\d{2}\/\d{4}\s+[\d.]+\s+[CP]\b/i;

export interface Holding {
  account: number;
  symbol: string;
  /** Millionths of a share. */
  shares: number;
  cost: number | null;
  bought: Day | null;
  worth: number | null;
}
export interface Trade {
  account: number;
  symbol: string;
  shares: number;
  day: Day;
}
export interface Statement {
  asOf: Day | null;
  accounts: { kind: Kind | null; cash: number }[];
  holdings: Holding[];
  /** Purchases listed in a table of activity. */
  bought: Trade[];
  kept: string[];
  dropped: string[];
  /** Rows that could not be used, by what they were. */
  skipped: Map<string, number>;
  /** Files without a table of investments. */
  unread: number;
  /** Older holdings that were left out, because another file has newer ones of the same account. */
  older: { account: number; day: Day }[];
  /** What the files leave open about which holdings belong to one account. */
  unclear: Unclear[];
}

export class Unreadable extends Error {}

type Rows = readonly (readonly string[])[];

/** Several files are read as one: an account that is in more than one of them counts once, as the newest one shows it. */
export function readStatement(files: readonly { rows: Rows; name?: string }[]): Statement {
  const out: Statement = { asOf: null, accounts: [], holdings: [], bought: [], kept: [], dropped: [], skipped: new Map(), unread: 0, older: [], unclear: [] };
  const readings: Reading[] = [];
  for (const [file, { rows, name = "" }] of files.entries()) {
    const found = readRows(rows, out, file);
    if (!found) {
      out.unread++;
      continue;
    }
    // Brokerages also put the date into the name of the file. Of several files, the newest says what day it is.
    const asOf = found.asOf ?? dateInName(name);
    if (asOf) out.asOf = Math.max(out.asOf ?? 0, asOf);
    readings.push(...found.readings.map((r) => ({ ...r, pages: r.pages.map((p) => ({ ...p, day: p.day ?? asOf })) })));
  }
  if (out.unread === files.length)
    throw new Unreadable("No table of investments was found here. The file needs a heading for the symbol and one for the number of shares, and files from a bank have neither. For savings, the Idle cash page works with any balance.");
  const { accounts, unclear } = accountsOf(readings);
  for (const [account, { kind, page, bought, older }] of accounts.entries()) {
    out.accounts.push({ kind, cash: page.cash });
    out.holdings.push(...page.holdings.map((h) => ({ account, ...h })));
    out.bought.push(...bought.map((t) => ({ account, ...t })));
    out.older.push(...uniq(older).map((day) => ({ account, day })));
    for (const why of page.skipped) skip(out, why);
  }
  out.unclear = unclear;
  out.kept = uniq(out.kept);
  out.dropped = uniq(out.dropped).filter((heading) => !out.kept.includes(heading));
  return out;
}

const skip = (out: Statement, why: string) => out.skipped.set(why, (out.skipped.get(why) ?? 0) + 1);

/** What one file says about each account in it. Null when there is no table in it. */
function readRows(rows: Rows, out: Statement, file: number): { asOf: Day | null; readings: Reading[] } | null {
  const readings: Reading[] = [];
  const seen = new Map<string, Reading>();
  const readingFor = (key: string, shown: string, name: string, kind: Kind | null): Reading => {
    let reading = seen.get(key);
    if (!reading) {
      const number = numberIn(shown);
      const same = number ? readings.filter((r) => r.number && isSame(r.number, number) && fits(r.kind, kind)) : [];
      if (same.length === 1) reading = same[0];
      else readings.push((reading = { file, number, name: name.toLowerCase(), kind: null, pages: [], bought: [] }));
      if (number?.whole) reading.number = number;
      seen.set(key, reading);
    }
    reading.kind ??= kind;
    return reading;
  };
  const pageFor = (reading: Reading, day: Day | null): Page => {
    let page = reading.pages.find((p) => p.day === day);
    if (!page) reading.pages.push((page = { day, holdings: [], cash: 0, skipped: [] }));
    return page;
  };

  let columns: (Field | null)[] | null = null;
  let tables = 0;
  let isActivity = false;
  /** Interactive Brokers lists trades without a word for buying: a sale is a negative number of shares. */
  let signed = false;
  let lead: string[] = [];
  let section = { number: "", about: "" };
  let asOf: Day | null = null;
  /** The day of the table, where one file has several. */
  let tableDay: Day | null = null;
  for (const [r, row] of rows.entries()) {
    if (isHeadingRow(row)) {
      const fields = row.map(fieldOf);
      const tickers = fields.includes("symbol") ? -1 : tickersUnder(row, rows.slice(r + 1));
      if (tickers >= 0) fields[tickers] = "symbol";
      columns = fields.map((f, i) => (f && fields.indexOf(f) === i ? f : null));
      signed = columns.includes("date") && !columns.includes("action") && row.some((heading) => plainly(heading) === "date/time");
      isActivity = signed || (columns.includes("date") && columns.includes("action"));
      for (const [i, heading] of row.entries()) if (heading) ((isActivity ? TRADES : HOLDINGS).has(columns[i]) ? out.kept : out.dropped).push(heading);
      // Lines that say whose account it is are short. Longer ones are advice and small print.
      const text = lead.filter((line) => line.match(/\S*\w\S*/g)!.length < 15).join(" ");
      const number = ACCOUNT_IN_TEXT.map((p) => p.exec(text)?.[1]).find(Boolean);
      const [was, is] = [kindOf(section.about), kindOf(text)];
      if (number) section = { number, about: text };
      // "Roth IRA" above a table starts another account, unless this one has a number and a kind already.
      else if (is && is !== was && !(was && section.number)) section = { ...section, about: text };
      const day = dateIn(lead, tables++ === 0);
      asOf ??= day;
      if (day && !isActivity) tableDay = day;
      lead = [];
      continue;
    }
    const filled = row.filter(Boolean);
    if (!filled.length) continue;
    const cell = (f: Field): string => row[columns?.indexOf(f) ?? -1] ?? "";
    const worth = parseCents(cell("worth"));
    const shares = parseShares(cell("shares"));
    const symbol = parseSymbol(cell("symbol"));
    const label = cell("symbol") || cell("description");
    const isCash =
      !isActivity &&
      (worth ?? shares) !== null &&
      (CASH.test(cell("symbol")) || CASH.test(cell("description")) || (symbol ? MONEY_FUND.test(symbol) : CASH_NAME.test(cell("description")) || CASH_KIND.test(cell("kindOfHolding"))));
    // Cash can be as short as a name and an amount. Anything else that short is a line of text.
    if (!columns || filled.length < (isCash ? 2 : 3)) {
      lead.push(filled.join(" "));
      continue;
    }
    if (TOTAL.test(label) || row.some((text) => /^(sub)?total$/i.test(text))) continue;

    const about = `${cell("accountType")} ${cell("owner")} ${cell("account")}`.trim();
    // Without a number, the name and the kind of an account tell it from the others.
    const reading = readingFor(cell("account") || `${section.number || section.about} ${about}`, cell("account") || section.number, about, kindOf(about) ?? kindOf(section.about));
    const rowDay = parseDate(cell("asOf"));
    asOf ??= rowDay;
    const page = () => pageFor(reading, rowDay ?? tableDay);
    const option = OPTION.test(label) || OPTION.test(cell("description"));

    if (isActivity) {
      const buys = signed ? shares! > 0 && row.some((text) => /^order$/i.test(text)) : /\b(buy|bought|purchase|reinvest)/i.test(cell("action"));
      if (!buys || !shares) continue;
      // "09/18/2026 as of 09/17/2026": the second is the day of the trade.
      const day = parseDate(cell("date").replace(/^.*\bas of\s+/i, ""));
      if (option || !symbol) skip(out, option ? "option" : "trade without a symbol");
      else if (day === null) skip(out, "trade without a date");
      else reading.bought.push({ symbol, shares: Math.abs(shares), day });
      continue;
    }
    if (isCash) {
      page().cash += worth ?? Math.round(shares! / 10_000);
      continue;
    }
    if (option) page().skipped.push("option");
    else if (!symbol) page().skipped.push("holding without a symbol");
    else if (!shares) page().skipped.push("holding without a number of shares");
    else if (shares < 0) page().skipped.push("holding sold short");
    else {
      const cost = parseCents(cell("cost")) ?? valueOf(shares, cell("costEach"));
      page().holdings.push({ symbol, shares, cost, bought: parseDate(cell("bought")), worth: worth ?? valueOf(shares, cell("price")) });
    }
  }
  return columns && { asOf: asOf ?? dateIn(lead), readings };
}
