/**
 * Turns a custodian export into typed positions and activity.
 *
 * This is an allowlist. Columns are matched by header; any column, row or line
 * that is not recognized stays in the browser. Raw account numbers and names
 * leave this module only inside `RawAccount`, which `payload.ts` replaces with
 * keyed hashes.
 */
import { parseDate, parseNumber, parseSymbol } from "./values";

export type AccountKind = "taxable" | "ira" | "roth" | "other_deferred";

type Field =
  | "symbol" | "description" | "quantity" | "basis" | "unitCost" | "acquired" | "price" | "value"
  | "account" | "accountName" | "accountType" | "household" | "date" | "action" | "amount" | "realized" | "sweepYield";

const HEADERS: [Field, RegExp][] = [
  ["symbol", /^(symbol|ticker|symbol\/cusip|cusip|security id|security symbol|cusip\/symbol)$/],
  ["description", /^(description|security|security description|security name|name|investment)$/],
  ["quantity", /^(qty|quantity|qty \(quantity\)|shares|units|share quantity)$/],
  ["basis", /^(cost basis|cost basis total|total cost|total cost basis|adjusted cost|adjusted cost basis|cost)$/],
  ["unitCost", /^(cost\/share|cost per share|unit cost|average cost|average cost basis|avg cost|purchase price)$/],
  ["acquired", /^(date acquired|acquired|acquired date|acquisition date|open date|opened|opened date|purchase date|lot date)$/],
  ["price", /^(price|last price|market price|closing price|current price|share price)$/],
  ["value", /^(market value|mkt val|mkt val \(market value\)|current value|value|ending value)$/],
  ["account", /^(account|account number|account #|account no|acct|acct #|account number\/name)$/],
  ["accountName", /^(account name|registration|account title|owner|client name|client|account owner|primary owner)$/],
  ["accountType", /^(account type|type of account|tax status|account registration type)$/],
  ["household", /^(household|household name|household id|family|relationship)$/],
  ["date", /^(date|trade date|run date|transaction date|activity date)$/],
  ["action", /^(action|transaction type|activity|transaction|activity type|type)$/],
  ["amount", /^(amount|amount \(\$\)|net amount|principal)$/],
  ["realized", /^(realized gain\/loss|gain\/loss|realized gain|gain\/loss \(\$\)|realized g\/l|total realized gain\/loss)$/],
  ["sweepYield", /^(sweep yield|sweep rate|interest rate|cash yield)$/],
];
const IDENTITY: Field[] = ["account", "accountName", "household"];

export interface RawAccount {
  key: string; // the file's own identifier, or "" when none was found
  name: string;
  household: string;
  kind: AccountKind | null;
  cash: number | null;
  sweepYield: number | null;
}
export interface RawLot {
  account: number;
  symbol: string;
  qty: number;
  basis: number | null;
  acquired: string | null;
  price: number | null;
}
export interface RawActivity {
  account: number;
  date: string;
  side: "buy" | "sell";
  symbol: string;
  qty: number;
  realized: number | null;
  reinvest: boolean;
}
export interface Extraction {
  kind: "positions" | "activity";
  asOf: string | null;
  period: [string, string] | null;
  accounts: RawAccount[];
  lots: RawLot[];
  activity: RawActivity[];
  usedColumns: string[];
  droppedColumns: string[];
  identityCells: Set<string>; // every value seen in an identity column
  skipped: Map<string, number>;
}

export class UnreadableFile extends Error {}

export const fieldOf = (cell: string): Field | null => {
  const s = cell.toLowerCase().replace(/\s+/g, " ").replace(/[*:]/g, "").trim();
  return HEADERS.find(([, re]) => re.test(s))?.[0] ?? null;
};

export function isHeader(row: string[]): boolean {
  const fields = new Set(row.map(fieldOf).filter(Boolean));
  return fields.has("quantity") && (fields.has("symbol") || fields.has("description")) && fields.size >= 3;
}

export function classifyAccount(text: string): AccountKind | null {
  if (/\broth\b/i.test(text)) return "roth";
  if (/\b(ira|sep|simple|rollover)\b/i.test(text)) return "ira";
  if (/\b(401\(?k\)?|403\(?b\)?|457|pension|hsa|529|annuity|retirement)\b/i.test(text)) return "other_deferred";
  if (/\b(individual|joint|trust|jtwros|taxable|brokerage|tod|community|utma|ugma|custodial|jt ten|llc)\b/i.test(text)) return "taxable";
  return null;
}

const ACCOUNT_IN_TEXT = [
  /\b(?:account|acct)\b\.?\s*(?:number|no\.?|#|num)?\s*[:#]?\s*([A-Z]{0,3}\d[\d-]{4,14})\b/i,
  /((?:\.{3}|…|[xX*]{2,}-?)\d{3,6})\b/,
  /\b([A-Z]\d{8}|\d{4}-\d{4}|\d{8,9})\b/,
];
const findAccount = (text: string) => ACCOUNT_IN_TEXT.map((re) => re.exec(text)?.[1]).find(Boolean) ?? "";

const CASH = /^(cash|cash & cash investments|cash and cash investments|cash balance|core|bank sweep|sweep|fcash|cash & sweep.*|insured deposit.*|bank deposit.*|pending activity)$/i;
const MONEY_FUND = /^[A-Z]{3}XX$/; // US money funds use five letters ending in XX
const OPTION = /\b(call|put)\b|\d{2}\/\d{2}\/\d{4}\s+[\d.]+\s+[CP]\b/i;

export function extract(rows: string[][]): Extraction {
  const out: Extraction = {
    kind: "positions", asOf: null, period: null, accounts: [], lots: [], activity: [],
    usedColumns: [], droppedColumns: [], identityCells: new Set(), skipped: new Map(),
  };
  const skip = (why: string) => out.skipped.set(why, (out.skipped.get(why) ?? 0) + 1);
  const byKey = new Map<string, number>();
  const accountFor = (key: string, name: string, household: string, type: string): number => {
    let i = byKey.get(key);
    if (i === undefined) {
      i = out.accounts.push({ key, name, household, kind: classifyAccount(type), cash: null, sweepYield: null }) - 1;
      byKey.set(key, i);
    }
    return i;
  };

  let columns: (Field | null)[] | null = null;
  let lead: string[] = [];
  let inherited = { key: "", type: "" };
  let isActivity = false;

  for (const row of rows) {
    if (isHeader(row)) {
      columns = dedupe(row.map(fieldOf));
      isActivity = columns.includes("date") && columns.includes("action");
      row.forEach((h, i) => h && (columns![i] ? out.usedColumns : out.droppedColumns).push(h));
      const text = lead.join(" ");
      const key = findAccount(text);
      if (key) {
        inherited = { key, type: text };
        out.identityCells.add(key);
      } else if (classifyAccount(text)) inherited.type ||= text;
      readDates(text, out);
      lead = [];
      continue;
    }
    const filled = row.filter(Boolean);
    if (!filled.length) continue;
    if (!columns || filled.length < 3) {
      lead.push(filled.join(" "));
      continue;
    }
    const cell = (f: Field): string => row[columns!.indexOf(f)] ?? "";
    for (const f of IDENTITY) if (cell(f)) out.identityCells.add(cell(f));

    const label = cell("symbol") || cell("description");
    if (/total/i.test(label) && !parseSymbol(label)) continue;
    const accountCell = cell("account");
    const account = accountFor(
      accountCell || inherited.key,
      cell("accountName"),
      cell("household"),
      [cell("accountType"), cell("accountName"), accountCell].join(" ").trim() || inherited.type,
    );
    const acct = out.accounts[account];
    acct.kind ??= classifyAccount(inherited.type);

    const qty = parseNumber(cell("quantity"));
    const value = parseNumber(cell("value"));
    const cashRow = CASH.test(cell("symbol")) || CASH.test(cell("description"));

    if (isActivity) {
      const action = cell("action");
      const reinvest = /reinvest/i.test(action);
      const side = reinvest || /\b(buy|bought|purchase)/i.test(action) ? "buy" : /\b(sell|sold|redemption)/i.test(action) ? "sell" : null;
      if (!side || !qty) continue; // dividends, fees, transfers
      const symbol = parseSymbol(cell("symbol"));
      const date = parseDate(cell("date"));
      if (OPTION.test(label) || OPTION.test(cell("description"))) skip("option trades (these can also cause a wash sale)");
      else if (!symbol) skip("trades without a ticker or CUSIP");
      else if (!date) skip("trades without a readable date");
      else out.activity.push({ account, date, side, symbol, qty: Math.abs(qty), realized: parseNumber(cell("realized")), reinvest });
      continue;
    }

    if (cashRow) {
      acct.cash = (acct.cash ?? 0) + (value ?? qty ?? 0);
      acct.sweepYield ??= parseNumber(cell("sweepYield"));
      continue;
    }
    const symbol = parseSymbol(cell("symbol"));
    if (OPTION.test(label) || OPTION.test(cell("description"))) skip("option positions");
    else if (!symbol) skip("positions without a ticker or CUSIP");
    else if (qty === null || qty === 0) skip("positions without a quantity");
    else if (qty < 0) skip("short positions");
    else {
      const unit = parseNumber(cell("unitCost"));
      const fund = MONEY_FUND.test(symbol);
      out.lots.push({
        account, symbol, qty,
        basis: fund ? qty : parseNumber(cell("basis")) ?? (unit === null ? null : unit * qty),
        acquired: parseDate(cell("acquired")),
        price: fund ? 1 : parseNumber(cell("price")) ?? (value === null ? null : value / qty),
      });
    }
  }
  if (!columns) {
    throw new UnreadableFile("No holdings or activity table was found. The file needs a header row with a symbol and a quantity column.");
  }
  out.kind = out.activity.length || (isActivity && !out.lots.length) ? "activity" : "positions";
  readDates(lead.join(" "), out);
  if (out.kind === "activity" && !out.period && out.activity.length) {
    const days = out.activity.map((a) => a.date).sort();
    out.period = [days[0], days.at(-1)!];
  }
  // Prefer a quantity-weighted read of lots over the summary row that repeats them.
  out.lots = dropSummaries(out.lots);
  out.usedColumns = [...new Set(out.usedColumns)];
  out.droppedColumns = [...new Set(out.droppedColumns)];
  return out;
}

/** The first column with a given meaning wins; later repeats are ignored. */
function dedupe(fields: (Field | null)[]): (Field | null)[] {
  return fields.map((f, i) => (f && fields.indexOf(f) === i ? f : null));
}

/** Lot exports often print an undated position total above or below its dated lots. */
function dropSummaries(lots: RawLot[]): RawLot[] {
  const dated = new Map<string, number>();
  for (const l of lots) if (l.acquired) dated.set(`${l.account}|${l.symbol}`, (dated.get(`${l.account}|${l.symbol}`) ?? 0) + l.qty);
  return lots.filter((l) => {
    const sum = dated.get(`${l.account}|${l.symbol}`);
    return l.acquired || sum === undefined || Math.abs(sum - l.qty) > 1e-3;
  });
}

function readDates(text: string, out: Extraction): void {
  const D = String.raw`(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})`;
  const range = new RegExp(`${D}\\s*(?:to|through|-|–)\\s*${D}`).exec(text);
  if (range) {
    const [a, b] = [parseDate(range[1]), parseDate(range[2])];
    if (a && b) out.period ??= [a, b];
  }
  const asOf = new RegExp(`as of\\s*(?:\\d{1,2}:\\d{2}(?::\\d{2})?\\s*(?:AM|PM)?\\s*(?:E[SD]?T)?,?\\s*)?${D}`, "i").exec(text);
  out.asOf ??= parseDate(asOf?.[1]) ?? out.period?.[1] ?? null;
}
