import { createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { LOTS, RECENT, worthToday, YEAR } from "../app/data/example.ts";
import { LETTERHEAD, statementCsv } from "../app/data/statement.ts";
import { day } from "../app/engine/dates.ts";
import { harvest } from "../app/engine/harvest.ts";
import { TODAY } from "../app/engine/market.ts";
import { gain, losers } from "../app/engine/story.ts";
import { codeFor, KEY, keyFrom, PHRASE, ROUNDS } from "../app/privacy/code.ts";
import { parseCsv } from "../app/privacy/csv.ts";
import { findingsOf } from "../app/privacy/findings.ts";
import { piecesOf, rowsFrom } from "../app/privacy/pdf-rows.ts";
import { readText } from "../app/privacy/read-file.ts";
import { findPrivate } from "../app/privacy/redact.ts";
import { isSame, numberIn } from "../app/privacy/same-account.ts";
import { dateIn, dateInName } from "../app/privacy/statement-date.ts";
import { kindOf, readStatement, Unreadable } from "../app/privacy/statement-file.ts";
import { readingNotes, warnings } from "../app/tool/reading.ts";
import { parseCents, parseDate, parseShares, parseSymbol, valueOf } from "../app/privacy/values.ts";

const sample = (name: string) => readFileSync(new URL(`../../samples/${name}`, import.meta.url));
const found = (text: string) => findPrivate(text).map((s) => [s.is, text.slice(s.start, s.end)]);

describe("reading a cell", () => {
  it("reads money and shares without rounding on the way", () => {
    expect(["$1,234.50", "(1,412.55)", "-80", "1.005", "--", "N/A", "12abc", "", "0.1"].map(parseCents)).toEqual([123450, -141255, -8000, 101, null, null, null, null, 10]);
    expect(["12.3456789", "1,000", ".5"].map(parseShares)).toEqual([12345679, 1_000_000_000, 500_000]);
  });
  it("refuses numbers whose commas do not stand between thousands", () => {
    expect(["15.000,00", "3.540,00", "1,5", "12,34.00", "1,234,567.8"].map(parseCents)).toEqual([null, null, null, null, 123456780]);
  });
  it("multiplies shares and prices exactly", () => {
    const worth = (shares: string, price: string) => valueOf(parseShares(shares)!, price);
    expect([worth("1000", "150.1234"), worth("12.345", "$512.90"), worth("0.5", "0.01"), worth("3", "--")]).toEqual([150_123_40, 6_331_75, 1, null]);
  });
  it("reads dates and refuses impossible ones", () => {
    const same = ["03/14/2022", "2022-03-14", "Mar-14-2022", "14 Mar 2022", "March 14, 2022", "3/14/22", "MARCH 14 2022", "March 14th, 2022"];
    expect(new Set(same.map(parseDate))).toEqual(new Set([day("2022-03-14")]));
    expect(["13/40/2022", "02/30/2024", "various"].map(parseDate)).toEqual([null, null, null]);
  });
  it("accepts tickers and real CUSIPs, not Social Security numbers or names", () => {
    expect(["brk.b", "SPAXX**", "037833100", "536228841", "JOHNSMITH"].map(parseSymbol)).toEqual(["BRK-B", "SPAXX", "037833100", null, null]);
  });
  it("reads quotes, line breaks and tabs", () => {
    expect(parseCsv('a,"b ""q"", c"\r\n"x\ny",2\n')).toEqual([["a", 'b "q", c'], ["x\ny", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("spotting private details", () => {
  it.each([
    ["SSN on file: 536-22-8841", [["Social Security number", "536-22-8841"]]],
    ["(630) 555-0142 or eleanor.w@example.com", [["phone number", "(630) 555-0142"], ["email address", "eleanor.w@example.com"]]],
    ["card 4111 1111 1111 1111", [["card number", "4111 1111 1111 1111"]]],
    ["Prepared for: Eleanor Whitcombe", [["name", "Eleanor Whitcombe"]]],
    ["Marcus T. Oyelaran & Denise Oyelaran JTWROS", [["name", "Marcus T. Oyelaran & Denise Oyelaran"]]],
    ["77 Harbor View Drive, Mystic, CT 06355", [["street address", "77 Harbor View Drive"], ["place", "Mystic, CT 06355"]]],
    ["Positions for Individual ...123", [["account number", "...123"]]],
    ["born March 3, 1961", [["date of birth", "March 3, 1961"]]],
  ])("%s", (text, expected) => expect(found(text)).toEqual(expected));
  it("leaves amounts, tickers and dates alone", () => {
    expect(found('AAPL 600 $270.00 "$25,200.00" 02/11/2019 $162,000.00')).toEqual([]);
  });
});

describe("account codes", () => {
  const key = randomBytes(32);
  it("stay the same for one account and change completely for another", () => {
    expect(codeFor("4417-8823", key)).toMatch(/^A-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(codeFor("4417 8823", key)).toBe(codeFor("44178823", key));
    expect(codeFor("4417-8824", key)).not.toBe(codeFor("4417-8823", key));
    expect(codeFor("4417-8823", randomBytes(32))).not.toBe(codeFor("4417-8823", key));
  });
  it("follow the HMAC-SHA-256 standard", () => {
    // The same calculation by Node's own cryptography.
    const theirs = createHmac("sha256", key).update("44178823").digest("hex").slice(0, 12).toUpperCase();
    expect(codeFor("4417-8823", key).slice(2).replaceAll("-", "")).toBe(theirs);
  });
  it("come from a phrase, by the PBKDF2 standard, and the same phrase gives the same key", async () => {
    const theirs = (phrase: string) => new Uint8Array(pbkdf2Sync(phrase, "Waterline account codes", ROUNDS, 32, "sha256"));
    expect(KEY).toEqual(theirs(PHRASE));
    for (const phrase of [PHRASE, "Zoë's 3 boats", " "]) expect(await keyFrom(phrase)).toEqual(theirs(phrase));
  });
  it("turn over about half of their squares when one digit or one letter changes", async () => {
    const bits = (code: string) => [...code.slice(2).replaceAll("-", "")].map((c) => parseInt(c, 16).toString(2).padStart(4, "0")).join("");
    const turned = (a: string, b: string) => [...bits(a)].filter((x, i) => x !== bits(b)[i]).length;
    const numbers = Array.from({ length: 2_000 }, (_, i) => String(44_178_823 + i * 7_919));
    const average = numbers.reduce((s, n) => s + turned(codeFor(n, key), codeFor(n.slice(0, -1) + ((+n.at(-1)! + 1) % 10), key)), 0) / numbers.length;
    expect(average).toBeGreaterThan(23.5);
    expect(average).toBeLessThan(24.5);
  });
});

describe("the family's own statement", () => {
  const statement = readText(statementCsv);
  const f = findingsOf(statement);
  it("gives the results the rest of the site shows", () => {
    expect(f.losing).toHaveLength(losers.length);
    expect(f.lots.reduce((a, l) => a + l.worth! - l.cost, 0)).toBe(gain);
    expect(f.cash).toBe(140_000_00);
    expect([f.accounts, f.retirement, f.incomplete]).toEqual([3, 2, 0]);
    expect(statement.asOf).toBe(TODAY);
    const theirs = harvest(YEAR, LOTS.filter((l) => worthToday(l) < l.cost), TODAY, RECENT);
    expect(harvest(YEAR, f.losing, TODAY, f.bought)).toMatchObject({ saved: 12_834_28, blocked: theirs.blocked, left: theirs.left });
  });
  it("leaves nothing that says who they are", () => {
    const kept = JSON.stringify([statement, f], (_, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v)).toLowerCase();
    const letterhead = JSON.stringify(LETTERHEAD).toLowerCase();
    for (const secret of ["whitcombe", "eleanor", "harold", "4417", "lantern", "078-05", "555-0142", "example.com", "raman"]) {
      expect(letterhead + statementCsv.toLowerCase()).toContain(secret);
      expect(kept).not.toContain(secret);
    }
  });
});

describe("the day a statement describes", () => {
  const end = day("2026-09-30");
  it.each([
    "Statement date: September 30 2026",
    "Statement Period: September 1 - September 30 2026",
    "As of September 30 2026",
    "Statement Date 09/30/2026",
    "For the period 09/01/2026 to 09/30/2026",
    "Downloaded 12/20/2026 for the statement of 09/30/2026",
    "Positions for account Individual ...358 as of 05:36 PM ET, 2026/09/30",
    "Statement period: September 1-30, 2026",
    "ACCOUNT STATEMENT, JULY 1, 2026 THROUGH SEPTEMBER 30, 2026",
    "For the quarter ended Sept. 30th, 2026",
    "Holdings on 30 September 2026",
    "Date downloaded Sep-30-2026 5:43 p.m ET",
    "COB Date: 09/30/26",
  ])("%s", (line) => expect(dateIn(["Client: J. Doe", line])).toBe(end));
  it("can stand alone, but only above the first table", () => {
    for (const line of ["2026-09-30", "Sep 30 2026", "9/30/2026"]) expect([dateIn([line], true), dateIn([line])]).toEqual([end, null]);
  });
  it("is not taken from a birthday, a phone number or a price", () => {
    for (const line of ["Born March 3, 1961", "Client since 03/14/2012", "Call 555-01-2026", "Total 9,30,2026", "Marching 12, 2026"]) expect(dateIn([line], true)).toBe(null);
  });
  it("can come from the name of the file", () => {
    expect(["Portfolio_Positions_Sep-30-2026.csv", "Individual-Positions-2026-09-30-160512.csv", "20260930-88231.csv", "lots.csv"].map(dateInName)).toEqual([end, end, null, null]);
  });
});

describe("what kind of account it is", () => {
  it.each([
    ["retirement", ["Roth IRA 2", "ROLLOVER", "Health Savings Account", "HSA", "Thrift Savings Plan", "Coverdell ESA", "Keogh", "Fidelity Go Traditional", "BrokerageLink 401k", "457(b) Deferred Comp", "Defined Benefit Plan", "Profit Sharing Plan", "403b 9", "529 Plan 3", "SEP 4", "Traditional IRA for Jane Roth", "Inherited IRA of the estate of J. Doe"]],
    ["taxable", ["Individual 1", "JTWROS 1234-5678", "Joint WROS - TOD", "Revocable Trust 11", "Jane Roth and John Roth, Joint", "Individual ...529", "Brokerage 457-1182"]],
    ["other", ["UTMA for Maya", "Custodial account", "Donor Advised Fund", "Charitable Remainder Trust", "J. Doe c/f M. Doe", "Irrevocable Trust"]],
    [null, ["Cash account", "Simply invested", "Main", ""]],
  ] as const)("%s", (kind, names) => {
    for (const name of names) expect([name, kindOf(name)]).toEqual([name, kind]);
  });
});

describe("files that could give a false all-clear", () => {
  const head = "Account,Symbol,Shares,Cost Basis,Date Acquired,Market Value";
  const look = (...lines: string[]) => {
    const s = readText(lines.join("\n"));
    const f = findingsOf(s);
    return { s, f, h: harvest({ ...YEAR, dividends: 0, qualified: 0, interest: 0 }, f.losing, TODAY, f.bought) };
  };
  const loser = "Individual,NKE,240,40000.80,12/31/2021,8496.00";
  it("keeps accounts apart that have a name but no number", () => {
    const { s, h } = look("As of 09/30/2026", head, loser, "Roth IRA,NKE,25,900,09/18/2026,885.00");
    expect(s.accounts.map((a) => a.kind)).toEqual(["taxable", "retirement"]);
    expect(h.blocked).toBe(3_281_75);
  });
  it.each([["GOOGL", "GOOG"], ["VTI", "VTSAX"], ["VOO", "FXAIX"], ["BRK.B", "BRK.A"], ["IJR", "SPSM"], ["AGG", "BND"]])("knows that buying %s can block a loss on %s", (sold, bought) => {
    const { h } = look("As of 09/30/2026", head, `Individual,${sold},100,10000,06/30/2022,9000`, `Roth IRA,${bought},100,9000,09/21/2026,9000`);
    // An index of all US bonds has two versions, by two companies, so those two funds are not the same thing.
    expect(h.blocked).toBe(sold === "AGG" ? 0 : 1_000_00);
  });
  it("leaves out a child's account and a charity's", () => {
    const { f } = look(head, "UTMA for Maya,NKE,100,10000,06/30/2022,3540", "Donor Advised Fund,NKE,100,10000,06/30/2022,3540", loser);
    expect([f.others, f.accounts, f.losing.length, f.total]).toEqual([2, 1, 1, 8_496_00]);
  });
  it("is unsure when some of the same thing has no date, in any account", () => {
    const rows = [head, loser, "Roth IRA,NKE,25,900,,885.00", "Individual,VOO,10,8000,06/30/2022,7010"];
    const [undated, dated] = [look(...rows).f, look("As of 09/30/2026", ...rows).f];
    expect([undated.unsure("NKE", TODAY), undated.unsure("VOO", TODAY)]).toEqual([true, false]);
    // Everything in a file was bought by the day it describes, so 30 days later the question is settled.
    expect([TODAY, day("2026-10-30"), day("2026-11-02")].map((on) => dated.unsure("NKE", on))).toEqual([true, true, false]);
  });
  it("does not add a row of totals to the holdings", () => {
    const s = readText(["As of 09/30/2026", "Symbol,Shares,Cost Basis,Date Acquired,Market Value,Term", "NKE,240,40000.80,12/31/2021,8496.00,Long", "Total,240,40000.80,,8496.00,"].join("\n"));
    expect([s.holdings.length, s.skipped.size]).toEqual([1, 0]);
  });
  it("recognizes a workplace plan, which has no tickers", () => {
    const s = readText("Plan name,Investment,Shares/Units,Balance\nACME 401(k),Large Cap Index Trust,1200.5,98000.12\nACME 401(k),Target 2040 Trust,800,45000");
    expect([...s.skipped]).toEqual([["holding without a symbol", 2]]);
  });
  it("reads several files as one, and starts each with a clean sheet", () => {
    const roth = { rows: parseCsv('"Positions for account Roth IRA as of 09/29/2026"\nSymbol,Quantity,Cost Basis,Date Acquired,Market Value\nNKE,25,900,09/18/2026,885'), name: "a.csv" };
    const plain = { rows: parseCsv("Symbol,Quantity,Cost Basis,Date Acquired,Market Value\nNKE,240,40000.80,12/31/2021,8496"), name: "Positions_Sep-30-2026.csv" };
    const bank = { rows: parseCsv("Date,Description,Amount\n09/30/2026,Interest,4.12"), name: "savings.csv" };
    const s = readStatement([roth, plain, bank]);
    expect(s.accounts.map((a) => a.kind)).toEqual(["retirement", null]);
    expect([s.asOf, s.unread, s.holdings.length]).toEqual([day("2026-09-30"), 1, 2]);
    expect(() => readStatement([bank])).toThrow(Unreadable);
  });
  it("starts another account where a heading names another kind", () => {
    const table = ["Symbol,Quantity,Cost Basis,Date Acquired,Market Value", "NKE,25,900,09/18/2026,885"];
    const read = (...lines: string[]) => readText(lines.join("\n")).accounts.map((a) => a.kind);
    expect(read("Roth IRA", ...table, "Individual", ...table)).toEqual(["retirement", "taxable"]);
    expect(read("Individual account 4417-8823", ...table, "Planning for retirement?", ...table)).toEqual(["taxable"]);
    expect(read("Account 4417-8823", ...table, "Custodian: Example Bank", ...table)).toEqual([null]);
  });
  it("reads an advisor's shorthand", () => {
    const s = readText(["Ticker\tDescr.\tShs\tAvg Cost/Sh\tTotal Cost\tAcq. Dt\tLast Px\tMkt Val\tUnreal G/L\tAcct", "NKE\tNIKE INC CL B\t100\t$150.00\t$15,000.00\t11/05/21\t$35.40\t$3,540.00\t($11,460.00)\tJTWROS 1234-5678"].join("\n"));
    expect(s.holdings).toEqual([{ account: 0, symbol: "NKE", shares: 100_000_000, cost: 15_000_00, bought: day("2021-11-05"), worth: 3_540_00 }]);
    expect([s.accounts[0].kind, s.dropped]).toEqual(["taxable", ["Descr.", "Unreal G/L", "Acct"]]);
  });
});

describe("files from other places", () => {
  it("reads a list of purchases from two accounts", () => {
    const s = readText(sample("positions-lots.csv").toString());
    expect(s.accounts).toEqual([{ kind: "taxable", cash: 88_400_00 }, { kind: "retirement", cash: 3_150_00 }]);
    expect(s.holdings).toHaveLength(7);
    expect(s.holdings[0]).toMatchObject({ symbol: "NKE", shares: 420_000_000, cost: 46_830_00, bought: day("2022-03-14") });
    expect(s.dropped).toContain("Notes");
  });
  it("reads recent trades, and keeps only the purchases", () => {
    expect(readText(sample("activity.csv").toString()).bought.map((t) => [t.symbol, t.shares])).toEqual([["NKE", 12_000_000], ["AAPL", 5_000_000]]);
  });
  it("reads a PDF statement", async () => {
    const doc = await getDocument({ data: new Uint8Array(sample("statement.pdf")) }).promise;
    const s = readStatement([{ rows: rowsFrom(await piecesOf(doc)) }]);
    expect(s.accounts).toEqual([{ kind: "taxable", cash: 41_250_00 }]);
    expect(s.holdings.map((h) => [h.symbol, h.shares / 1e6, h.cost, h.bought])).toEqual([
      ["INTC", 1500, 72_300_00, day("2021-04-06")],
      ["DIS", 310, 55_180_00, day("2021-03-08")],
      ["VOO", 220, 66_000_00, day("2020-10-13")],
      ["IEFA", 800, 56_000_00, day("2020-10-13")],
    ]);
  });
  it("keeps accounts apart and drops totals that repeat the purchases", () => {
    const s = readText(
      ['"Positions for account Individual ...123 as of 12/01/2026"', "Symbol,Quantity,Cost Basis,Date Acquired", "SPY,30,9000,", "SPY,10,3000,01/02/2020", "SPY,20,6000,01/02/2021", "Account Total,30,9000,", "", '"Positions for account Roth IRA ...456"', "Symbol,Quantity,Cost Basis,Date Acquired", "SPAXX**,500,500,--"].join("\n"),
    );
    expect(s.accounts).toEqual([{ kind: "taxable", cash: 0 }, { kind: "retirement", cash: 500_00 }]);
    expect(s.holdings.map((h) => [h.account, h.symbol, h.shares / 1e6])).toEqual([[0, "SPY", 10], [0, "SPY", 20]]);
    expect(s.asOf).toBe(day("2026-12-01"));
  });
  it("reads the layout Schwab uses", () => {
    const s = readText(
      ['"Positions for account Individual ...358 as of 05:36 PM ET, 2026/09/30"', "", '"Symbol","Description","Qty (Quantity)","Price","Price Chng $ (Price Change $)","Mkt Val (Market Value)","Cost Basis","Gain $ (Gain/Loss $)","Asset Type",', '"NKE","NIKE INC","240","$35.40","-$0.21","$8,496.00","$40,000.80","-$31,504.80","Equity",', '"Cash & Cash Investments","--","--","--","--","$12,345.67","--","--","Cash and Money Market",', '"Account Total","--","--","--","--","$20,841.67","$40,000.80","-$31,504.80","--",'].join("\n"),
    );
    expect(s.accounts).toEqual([{ kind: "taxable", cash: 12_345_67 }]);
    expect(s.holdings).toEqual([{ account: 0, symbol: "NKE", shares: 240_000_000, cost: 40_000_80, bought: null, worth: 8_496_00 }]);
    expect([s.asOf, s.skipped.size]).toEqual([day("2026-09-30"), 0]);
  });
  it("reads the layout Fidelity uses, with cash under three names and the date at the end", () => {
    const row = (account: string, name: string, symbol: string, about: string, shares: string, price: string, value: string, cost: string, each: string) =>
      `${account},${name},${symbol},${about},${shares},${price},0,"${value}",0,0,0,0,10%,${cost},${each},Cash`;
    const s = readText(
      [
        "Account number,Account name,Symbol,Description,Quantity,Last price,Last price change,Current value,Today's gain/loss dollar,Today's gain/loss percent,Total gain/loss dollar,Total gain/loss percent,Percent of account,Cost basis total,Average cost basis,Type",
        row("Z12345678", "Individual", "FZFXX**", "HELD IN MONEY MARKET", "--", "$1.00", "$1,234.56", "--", "--"),
        row("Z12345678", "Individual", "CORE**", "FDIC-INSURED DEPOSIT SWEEP", "--", "$1.00", "$250.25", "--", "--"),
        row("Z12345678", "Individual", "FCASH**", "HELD IN FCASH", "--", "--", "$15.19", "--", "--"),
        row("Z12345678", "Individual", "MSFT", "MICROSOFT CORP", "12.345", "$512.90", "$6,331.75", "$7000.25", "$567.05"),
        row("234567890", "ROTH IRA", "NKE", "NIKE INC", "25", "$35.40", "$885.00", "$1011.25", "$40.45"),
        "",
        '"The data and information in this spreadsheet is provided to you solely for your use."',
        '"Date downloaded Sep-30-2026 5:43 p.m ET"',
      ].join("\n"),
    );
    expect(s.accounts).toEqual([{ kind: "taxable", cash: 1_500_00 }, { kind: "retirement", cash: 0 }]);
    expect(s.holdings.map((h) => [h.account, h.symbol, h.shares, h.cost, h.worth])).toEqual([[0, "MSFT", 12_345_000, 7_000_25, 6_331_75], [1, "NKE", 25_000_000, 1_011_25, 885_00]]);
    expect([s.asOf, s.skipped.size]).toEqual([day("2026-09-30"), 0]);
  });
  it("reads the layouts of six other brokerages, with their totals, cash and trades", () => {
    const read = (...lines: string[]) => {
      const s = readText(lines.join("\n"));
      return {
        accounts: s.accounts.map((a) => `${a.kind} ${a.cash / 100}`),
        holdings: s.holdings.map((h) => [h.symbol, h.shares / 1e6, h.cost! / 100, h.worth! / 100]),
        trades: s.bought.map((t) => [t.symbol, t.shares / 1e6, t.day]),
        rest: [s.asOf, s.skipped.size],
      };
    };
    const nike = ["NKE", 240, 40_000.8, 8_496];
    const end = day("2026-09-30");
    const etrade = read(
      "Account Summary", "Account,Net Account Value,Total Gain $", '"Individual Brokerage -4482",13016.17,-31504.80', "",
      "Symbol,Last Price $,Change $,Change %,Quantity,Price Paid $,Day's Gain $,Total Gain $,Total Gain %,Value $",
      "NKE,35.40,-0.35,-0.98,240,166.67,-84.00,-31504.80,-78.76,8496.00", "CASH,,,,,,,,,4520.17", "TOTAL,,,,,,-84.00,-31504.80,-78.76,13016.17", "", "Generated at Sep 30 2026 05:43 PM ET",
    );
    expect(etrade).toEqual({ accounts: ["taxable 4520.17"], holdings: [nike], trades: [], rest: [end, 0] });
    const interactive = read(
      'Statement,Data,Period,"September 30, 2026"', "Account Information,Data,Account Type,Individual",
      "Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Mult,Cost Price,Cost Basis,Close Price,Value,Unrealized P/L,Code",
      "Open Positions,Data,Summary,Stocks,USD,NKE,240,1,166.67,40000.8,35.4,8496,-31504.8,", "Open Positions,Data,Summary,Stocks,USD,BRK B,50,1,284,14200,480.1,24005,9805,", "Open Positions,Total,,Stocks,USD,,,,,54200.8,,32501,-21699.8,",
      "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code",
      'Trades,Data,Order,Stocks,USD,NKE,"2026-09-03, 10:12:04",10,41.1,35.4,-411,-1,412,0,-57,O', 'Trades,Data,Order,Stocks,USD,PFE,"2026-09-04, 11:00:00",-10,28,28,280,-1,-300,-21,0,C',
      'Trades,Data,ClosedLot,Stocks,USD,PFE,"2026-09-01, 11:00:00",10,30,,,,300,-21,,', "Trades,SubTotal,,Stocks,USD,NKE,,10,,,-411,-1,412,0,-57,",
    );
    expect(interactive).toEqual({ accounts: ["taxable 0"], holdings: [nike, ["BRK-B", 50, 14_200, 24_005]], trades: [["NKE", 10, day("2026-09-03")]], rest: [end, 0] });
    const robinhood = read(
      '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
      '"9/18/2026","9/18/2026","9/21/2026","NKE","Nike CUSIP: 654106103","Buy","12","$36.10","($433.20)"', '"9/15/2026","9/15/2026","9/15/2026","SPY","Cash Div: R/D 2026-09-15","CDIV","","","$24.10"', '"9/14/2026","9/14/2026","9/15/2026","PFE","Pfizer CUSIP: 717081103","Sell","100","$28.90","$2,890.00"',
    );
    expect(robinhood).toEqual({ accounts: ["null 0"], holdings: [], trades: [["NKE", 12, day("2026-09-18")]], rest: [null, 0] });
    const merrill = read(
      '"COB Date","Security #","Symbol","CUSIP #","Security Description","Quantity","Price","Unit Cost","Value","Total Cost","Unrealized Gain/Loss"',
      '"09/30/2026","","NKE","654106103","NIKE INC CL B","240","$35.40","$166.67","$8,496.00","$40,000.80","-$31,504.80"', '"09/30/2026","","--","","ML BANK DEPOSIT PROGRAM","4520","$1.00","","$4,520.00","",""',
    );
    expect(merrill).toEqual({ accounts: ["null 4520"], holdings: [nike], trades: [], rest: [end, 0] });
    const morgan = read(
      "Holdings for AAA - 4482 - 207 - Individual as of 09/30/2026 4:31 PM ET", '"Account Number","Product Type","Name","Symbol","CUSIP","Last ($)","Quantity","Unit Cost ($)","Total Cost ($)","Market Value ($)"',
      '"XXX-XX4482-207","Common Stock","NIKE INC","NKE","654106103","35.40","240.000","166.67","40,000.80","8,496.00"', '"XXX-XX4482-207","Bank Deposit Program","MORGAN STANLEY BANK N.A.","","","","","","","4,520.17"', '"Total","","","","","","","","40,000.80","13,016.17"',
    );
    expect(morgan).toEqual({ accounts: ["taxable 4520.17"], holdings: [nike], trades: [], rest: [end, 0] });
    const lots = readText("Account number,Symbol/CUSIP,Acquired date,Quantity,Cost per share,TotalCost,market_value\n41772093,BND,09/30/2020,400.0000,$88.30,\"$35,320.00\",\"$29,248.00\"");
    expect(lots.holdings).toEqual([{ account: 0, symbol: "BND", shares: 400_000_000, cost: 35_320_00, bought: day("2020-09-30"), worth: 29_248_00 }]);
  });
  it("takes the day of the trade when Schwab prints two", () => {
    const s = readText('"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"\n"09/18/2026 as of 09/17/2026","Reinvest Shares","NKE","NIKE INC","1.2","$36.10","","-$43.32"');
    expect(s.bought).toEqual([{ account: 0, symbol: "NKE", shares: 1_200_000, day: day("2026-09-17") }]);
  });
  it("reads tickers under a heading that could also stand above names, but only if most cells are tickers", () => {
    const table = (heading: string, cells: string[]) =>
      readText([`${heading};Open Date;Quantity;Cost Basis;Market Value;Gain/Loss`, ...cells.map((c) => `${c};12/31/2025;110;38,498.90;26,393.40;(12,105.50)`), "Total;;;76,997.80;52,786.80;(24,211.00)"].join("\n"));
    const tickers = table("Security", ["ADBE", "BRK.B", "Cash"]);
    expect(tickers.holdings.map((h) => [h.symbol, h.cost, h.worth])).toEqual([["ADBE", 38_498_90, 26_393_40], ["BRK-B", 38_498_90, 26_393_40]]);
    expect([tickers.kept, tickers.dropped]).toEqual([["Security", "Open Date", "Quantity", "Cost Basis", "Market Value"], ["Gain/Loss"]]);
    for (const s of [table("Security", ["Adobe Inc", "NIKE INC", "DIS"]), table("Name", ["SMITH", "JONES", "LEE"])]) {
      expect([s.holdings, s.skipped.get("holding without a symbol"), s.dropped.length]).toEqual([[], 3, 2]);
    }
  });
  it("counts what it leaves out, and says when it cannot read a file", () => {
    const s = readText("Trade Date,Action,Symbol,Quantity\n01/05/2026,Buy to Open,SPY 01/15/2027 500.00 C,1\n01/05/2026,Buy,JOHNSMITH,4");
    expect([...s.skipped]).toEqual([["option", 1], ["trade without a symbol", 1]]);
    const totals = ["Total", "Account Total", "Grand total", "Subtotal"].map((label) => `${label},30,9000,8000`);
    const plain = readText(["Symbol,Quantity,Cost Basis,Market Value", "SPY,30,9000,8000", ...totals, "TOTL,5,200,190"].join("\n"));
    expect([plain.holdings.map((h) => h.symbol), plain.skipped.size]).toEqual([["SPY", "TOTL"], 0]);
    expect(() => readText("hello,world")).toThrow(Unreadable);
  });
});

describe("several files of one account", () => {
  const columns = "Account Number,Account Name,Symbol,Quantity,Cost Basis,Date Acquired,Market Value";
  type Lot = [ticker: string, shares: number, cost: number, bought: string, worth: number];
  const NKE: Lot = ["NKE", 100, 14_000, "12/31/2021", 3_540];
  const PFE: Lot = ["PFE", 100, 5_000, "06/30/2021", 2_860];
  const positions = (asOf: string, account: string, ...lots: Lot[]) => ({ rows: parseCsv([...(asOf ? [`Holdings as of ${asOf}`] : []), columns, ...lots.map((l) => [account, ...l].join())].join("\n")) });
  const trades = (account: string, ...buys: [ticker: string, shares: number, day: string][]) => ({
    rows: parseCsv(["Account Number,Account Name,Trade Date,Action,Symbol,Quantity", ...buys.map(([t, n, on]) => `${account},${on},Buy,${t},${n}`)].join("\n")),
  });
  const read = (...files: { rows: string[][]; name?: string }[]) => {
    const s = readStatement(files);
    const f = findingsOf(s);
    return { s, f, seen: [f.accounts, f.total! / 100, f.losing.length, s.unclear] };
  };
  const [older, newer] = ["11/30/2026", "12/22/2026"];
  const one = "4417-1111,Individual";

  it("keeps only the newest statement, in either order, and says so", () => {
    for (const files of [[positions(older, one, NKE, PFE), positions(newer, one, NKE, PFE)], [positions(newer, one, NKE, PFE), positions(older, one, NKE, PFE)]]) {
      const { s, f, seen } = read(...files);
      expect(seen).toEqual([1, 6_400, 2, []]);
      expect(s.asOf).toBe(day("2026-12-22"));
      expect(readingNotes(s, f).find((n) => n.about === "Older files")!.text).toContain("One account was also in an older statement from November 30, 2026.");
    }
  });
  it("leaves out what was sold and the old cash as well", () => {
    const cash = (file: { rows: string[][] }, amount: string) => ({ rows: [...file.rows, ["4417-1111", "Individual", "Cash", "", "", "", amount]] });
    const { s, seen } = read(cash(positions(older, one, NKE, PFE), "9000"), cash(positions(newer, one, NKE), "12000"));
    expect(seen).toEqual([1, 15_540, 1, []]);
    expect(s.accounts).toEqual([{ kind: "taxable", cash: 12_000_00 }]);
  });
  it.each(["...1111", "Brokerage XXXX1111", "44171111", "4417 1111", "Individual ...111", "Account ending in 1111", "xxxx-1111"])("knows the account when it is written as %s", (written) => {
    expect(read(positions(older, one, NKE, PFE), positions(newer, `${written},Individual`, NKE, PFE)).seen).toEqual([1, 6_400, 2, []]);
    expect(read(positions(older, `${written},Individual`, NKE, PFE), positions(newer, one, NKE, PFE)).seen).toEqual([1, 6_400, 2, []]);
  });
  it("does not mistake one account for another", () => {
    for (const other of ["4417-2222,Individual", "9917-1111,Individual", "...2222,Individual", "...1111,Roth IRA"]) expect(read(positions(older, one, NKE), positions(newer, `${other}`, NKE)).seen.slice(0, 2)).toEqual([2, 7_080]);
    expect(["Roth IRA 2", "Individual", "401(k)", "529 Plan 3", ""].map(numberIn)).toEqual([null, null, null, null, null]);
    expect(isSame(numberIn("Z12345678")!, numberIn("X12345678")!)).toBe(false);
  });
  it("warns when the end of a number fits two accounts", () => {
    const { s, seen } = read(positions(older, one, NKE), positions(older, "9917-1111,Individual", NKE), positions(newer, "...1111,Individual", NKE));
    expect(seen).toEqual([3, 10_620, 3, ["apart"]]);
    expect(warnings(s)[0]).toContain("Open only the newest file of each account.");
  });
  it("replaces only the accounts that the newer file has", () => {
    const both = { rows: [...positions(older, one, NKE, PFE).rows, ..."4417-2222,Joint,PFE,100,5000,06/30/2021,2860".split("\n").map((l) => l.split(","))] };
    expect(read(both, positions(newer, one, NKE)).seen).toEqual([2, 6_400, 2, []]);
  });
  it("still combines holdings with trades, and counts trades from an older file", () => {
    const { s, f } = read(positions(newer, one, NKE, ["PFE", 10, 300, "12/10/2026", 286]), trades(one, ["PFE", 10, "12/10/2026"], ["NKE", 40, "12/15/2026"]), positions(older, one, NKE), trades("...1111,Individual", ["NKE", 40, "12/15/2026"], ["NKE", 5, "11/25/2026"]));
    expect([f.accounts, f.total, s.unclear]).toEqual([1, 3_826_00, []]);
    expect(f.bought.map((p) => [p.ticker, p.shares / 1e6, p.day])).toEqual([["PFE", 10, day("2026-12-10")], ["NKE", 40, day("2026-12-15")], ["NKE", 5, day("2026-11-25")]]);
  });
  it("counts a purchase that only an older statement shows, because it can still block a loss", () => {
    const { f } = read(positions("12/12/2026", one, NKE, ["NKE", 40, 1_500, "12/10/2026", 1_416]), positions(newer, one, NKE));
    expect([f.lots.length, f.bought.map((p) => p.shares / 1e6)]).toEqual([1, [40]]);
  });
  it("reads two files from one day as one, however much each says", () => {
    const whole: Lot = ["NKE", 100, 14_000, "", 3_540];
    const parts: Lot[] = [["NKE", 60, 9_000, "12/31/2021", 2_124], ["NKE", 40, 5_000, "12/31/2022", 1_416]];
    expect(read(positions(newer, one, whole), positions(newer, one, ...parts, PFE)).seen).toEqual([1, 6_400, 3, []]);
    expect(read(positions(newer, one, NKE), positions(newer, one, PFE)).seen).toEqual([1, 6_400, 2, []]);
    expect(read(positions(newer, one, NKE), positions(newer, one, ["NKE", 90, 12_600, "12/31/2021", 3_186])).seen).toEqual([1, 3_540, 1, ["amounts"]]);
  });
  it("warns when a file without a day could be the older one", () => {
    expect(read(positions("", one, NKE, PFE), positions(newer, one, NKE)).seen).toEqual([1, 3_540, 1, ["day"]]);
    expect(read(positions("", one, NKE), positions(newer, one, PFE)).seen).toEqual([1, 6_400, 2, ["added"]]);
    // The same holdings are no question, and a file that shows a later purchase is the newer one.
    expect(read(positions("", one, NKE), positions(newer, one, NKE)).seen).toEqual([1, 3_540, 1, []]);
    expect(read(positions("", one, NKE, ["PFE", 10, 300, "12/10/2026", 286]), positions(older, one, NKE, PFE)).seen).toEqual([1, 3_826, 2, []]);
    expect(read({ ...positions("", one, NKE, PFE), name: "lots 2026-11-30.csv" }, positions(newer, one, NKE)).seen).toEqual([1, 3_540, 1, []]);
  });
  it("warns when files give no account number", () => {
    const [mine, blank] = [",Individual", ","];
    for (const name of [mine, blank]) expect(read(positions(older, name, NKE, PFE), positions(newer, name, NKE)).seen).toEqual([1, 3_540, 1, ["alike"]]);
    expect(read(positions(older, mine, NKE), positions(newer, mine, ["NKE", 50, 6_000, "03/31/2022", 1_770])).seen).toEqual([2, 5_310, 2, ["apart"]]);
    expect(read(positions(older, one, NKE), positions(newer, mine, ["PFE", 50, 2_500, "03/31/2022", 1_430])).seen).toEqual([2, 4_970, 2, ["apart"]]);
    // Two names, two kinds or two lists from one day are two accounts.
    expect(read(positions(older, ",Individual", NKE), positions(newer, ",Roth IRA", NKE)).seen).toEqual([2, 7_080, 1, []]);
    expect(read(positions(newer, mine, NKE), positions(newer, mine, PFE)).seen).toEqual([2, 6_400, 2, []]);
  });
  it("puts trades without an account number where the same purchase is, or warns", () => {
    const bought: Lot = ["PFE", 10, 300, "12/10/2026", 286];
    const buys = trades(",", ["PFE", 10, "12/10/2026"], ["NKE", 40, "12/15/2026"]);
    expect(read(positions(newer, "4417-2222,Roth IRA", bought), buys).f.bought.map((p) => [p.ticker, p.ira])).toEqual([["PFE", true], ["NKE", true]]);
    expect(read(positions(newer, one, NKE), buys).seen).toEqual([2, 3_540, 1, ["trades"]]);
    expect(read(positions(newer, ",", NKE), buys).seen).toEqual([1, 3_540, 1, []]);
  });
  it("recognizes two statements in one file, but not two dates in one statement", () => {
    const joined = (...files: { rows: string[][] }[]) => ({ rows: files.flatMap((x) => x.rows) });
    expect(read(joined(positions(older, one, NKE, PFE), positions(newer, one, NKE, PFE))).seen).toEqual([1, 6_400, 2, []]);
    expect(read(joined(positions("12/21/2026", one, NKE), positions(newer, one, PFE))).seen).toEqual([1, 6_400, 2, []]);
  });
  it("forgets every account number and name", () => {
    const { s, f } = read(positions(older, "4417-1111,Jane Secretname", NKE), positions(newer, "...1111,Jane Secretname", NKE), trades("...1111,Jane Secretname", ["NKE", 5, "12/15/2026"]));
    expect(JSON.stringify([s, f, readingNotes(s, f)])).not.toMatch(/1111|secretname/i);
  });
});

describe("what can block a loss", () => {
  const head = ["Holdings as of 12/22/2026", "Account Number,Account Name,Symbol,Quantity,Cost Basis,Date Acquired,Market Value", "4417-1111,Individual,NKE,100,8540,12/31/2021,3540"];
  const activity = ["", "Account Number,Account Name,Trade Date,Action,Symbol,Quantity"];
  const blocked = (...lines: string[]) => {
    const f = findingsOf(readText([...head, ...lines].join("\n")));
    const sold = f.losing.filter((l) => l.bought < day("2026-01-01"));
    return { f, blocked: harvest(YEAR, sold, day("2026-12-22"), f.bought).blocked };
  };
  const [hers, his] = ["4417-2222,Roth IRA,NKE,10,400,12/10/2026,354", "4417-3333,Roth IRA,NKE,10,400,12/10/2026,354"];
  it("is a purchase in each of two retirement accounts, even on the same day", () => expect(blocked(hers, his).blocked).toBe(1_000_00));
  it("is one purchase when the holdings and the trades of an account both show it", () => {
    const trade = (account: string, shares = 10) => `${account},Roth IRA,12/10/2026,Buy,NKE,${shares}`;
    expect(blocked(hers, his, ...activity, trade("4417-2222"), trade("4417-3333")).blocked).toBe(1_000_00);
    expect(blocked(hers, ...activity, trade("4417-3333")).blocked).toBe(1_000_00);
    // An order can be filled in parts, and part of what was bought can be sold again.
    expect(blocked(hers, ...activity, trade("4417-2222", 4), trade("4417-2222", 6)).blocked).toBe(500_00);
    expect(blocked(hers, ...activity, trade("4417-2222", 15)).blocked).toBe(750_00);
    expect(blocked(...activity, trade("4417-2222"), trade("4417-2222")).blocked).toBe(1_000_00);
  });
  it("is also a losing purchase that is kept, once, under the name it has among the holdings", () => {
    const recent = "4417-1111,Individual,NKE,40,2000,12/10/2026,1416";
    for (const lines of [[recent], [recent, ...activity, "4417-1111,Individual,12/10/2026,Buy,NKE,40"]]) {
      const { f, blocked: part } = blocked(...lines);
      expect(part).toBe(2_000_00);
      expect(f.bought.map((p) => p.id)).toEqual(f.losing.filter((l) => l.shares === 40_000_000).map((l) => l.id));
    }
  });
});
