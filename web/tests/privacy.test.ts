import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { parseCsv } from "../src/privacy/csv";
import { extract, UnreadableFile } from "../src/privacy/extract";
import { assertClean, buildPayload, LeakError, type Payload } from "../src/privacy/payload";
import { readPdf } from "../src/privacy/pdf";
import { findPii, namesIn } from "../src/privacy/redact";
import { createHasher, isMasked, newKey, type Hasher } from "../src/privacy/vault";
import { parseDate, parseNumber, parseSymbol, validCusip } from "../src/privacy/values";

const sample = (name: string) => readFileSync(new URL(`../../samples/${name}`, import.meta.url));
const entities = (s: string) => findPii(s).map((x) => [x.entity, s.slice(x.start, x.end)]);
let hasher: Hasher;
beforeAll(async () => void (hasher = createHasher(await newKey())));

describe("cell parsing", () => {
  it("reads custodian numbers", () => {
    expect(["$1,234.50", "(1,412.55)", "-80", "4.25%", "--", "N/A", "Incomplete", "12abc", ""].map(parseNumber))
      .toEqual([1234.5, -1412.55, -80, 0.0425, null, null, null, null, null]);
  });
  it("reads dates and refuses impossible ones", () => {
    expect(["03/14/2022", "2022-03-14", "Mar-14-2022", "14 Mar 2022", "3/4/21", "13/40/2022", "various"].map(parseDate))
      .toEqual(["2022-03-14", "2022-03-14", "2022-03-14", "2022-03-14", "2021-03-04", null, null]);
  });
  it("accepts tickers and real CUSIPs, not SSNs or names", () => {
    expect(["brk.b", "SPAXX**", "037833100", "536228841", "JOHNSMITH", "88231745"].map(parseSymbol))
      .toEqual(["BRK-B", "SPAXX", "037833100", null, null, null]);
    expect(validCusip("594918104")).toBe(true);
  });
  it("parses quotes, embedded newlines and tabs", () => {
    expect(parseCsv('a,"b ""q"", c"\r\n"x\ny",2\n')).toEqual([["a", 'b "q", c'], ["x\ny", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("recognizers", () => {
  it("finds each identifier type", () => {
    expect(entities("SSN on file: 536-22-8841")).toEqual([["SSN", "536-22-8841"]]);
    expect(entities("(630) 555-0142 or eleanor.w@example.com")).toEqual([["PHONE", "(630) 555-0142"], ["EMAIL", "eleanor.w@example.com"]]);
    expect(entities("card 4111 1111 1111 1111")[0][0]).toBe("CARD");
    expect(entities("Positions for Individual ...123")).toEqual([["ACCOUNT", "...123"]]);
    expect(entities("Prepared for: Eleanor Whitcombe")).toEqual([["NAME", "Eleanor Whitcombe"]]);
    expect(entities("Marcus T. Oyelaran & Denise Oyelaran JTWROS")[0][0]).toBe("NAME");
    expect(entities("77 Harbor View Drive, Mystic, CT 06355").map((e) => e[0])).toEqual(["ADDRESS", "ADDRESS"]);
    expect(entities("Marcus T. Oyelaran & Denise Oyelaran JTWROS")).toEqual([["NAME", "Marcus T. Oyelaran & Denise Oyelaran"]]);
    expect(entities("Call your advisor, Priya Raman, today")).toEqual([["NAME", "Priya Raman"]]);
  });
  it("covers a name from an identity column wherever it appears", () => {
    const known = namesIn(["Harold Whitcombe Roth IRA"]);
    const text = "gift from Harold into the Roth";
    expect(findPii(text, known).map((s) => text.slice(s.start, s.end))).toEqual(["Harold"]);
  });
  it("leaves amounts, tickers and dates alone", () => {
    expect(entities('AAPL 600 $270.00 "$25,200.00" 02/11/2019 $162,000.00')).toEqual([]);
  });
});

describe("extraction", () => {
  it("reads a lot export", () => {
    const x = extract(parseCsv(sample("positions-lots.csv").toString()));
    expect(x.kind).toBe("positions");
    expect(x.accounts.map((a) => [a.kind, a.cash])).toEqual([["taxable", 88400], ["roth", 3150]]);
    expect(x.lots).toHaveLength(7);
    expect(x.lots[0]).toMatchObject({ symbol: "NKE", qty: 420, basis: 46830, acquired: "2022-03-14", price: 61.2 });
    expect(x.droppedColumns).toEqual(["Notes"]);
    expect(x.asOf).toMatch(/^\d{4}-/);
  });
  it("reads activity, ignoring dividends", () => {
    const x = extract(parseCsv(sample("activity.csv").toString()));
    expect(x.kind).toBe("activity");
    expect(x.activity.map((a) => [a.side, a.symbol, a.qty, a.realized, a.reinvest])).toEqual([
      ["buy", "NKE", 12, null, true], ["sell", "VNQ", 80, -1412.55, false], ["buy", "AAPL", 5, null, false]]);
    expect(x.period).not.toBeNull();
  });
  it("reads a PDF statement", async () => {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await getDocument({ data: new Uint8Array(sample("statement.pdf")) }).promise;
    const x = extract(await readPdf(doc));
    expect(x.accounts).toMatchObject([{ key: "9034-1177", kind: "taxable", cash: 41250 }]);
    expect(x.lots.map((l) => [l.symbol, l.qty, l.basis, l.acquired])).toEqual([
      ["INTC", 1500, 72300, "2021-04-06"], ["DIS", 310, 55180, "2021-03-08"],
      ["VOO", 220, 66000, "2020-10-13"], ["IEFA", 800, 56000, "2020-10-13"]]);
  });
  it("separates account sections and drops undated totals that repeat dated lots", () => {
    const x = extract(parseCsv([
      '"Positions for account Individual ...123 as of 12/01/2026"', "Symbol,Quantity,Cost Basis,Date Acquired",
      "SPY,30,9000,", "SPY,10,3000,01/02/2020", "SPY,20,6000,01/02/2021", "Account Total,30,9000,", "",
      '"Positions for account Roth IRA ...456"', "Symbol,Quantity,Cost Basis,Date Acquired", "SPAXX**,500,500,--",
    ].join("\n")));
    expect(x.accounts.map((a) => [a.key, a.kind])).toEqual([["...123", "taxable"], ["...456", "roth"]]);
    expect(x.lots.map((l) => [l.account, l.symbol, l.qty])).toEqual([[0, "SPY", 10], [0, "SPY", 20], [1, "SPAXX", 500]]);
    expect(x.asOf).toBe("2026-12-01");
  });
  it("counts what it skips", () => {
    const x = extract(parseCsv("Trade Date,Action,Symbol,Quantity\n01/05/2026,Buy to Open,SPY 01/15/2027 500.00 C,1\n01/05/2026,Buy,JOHNSMITH,4"));
    expect([...x.skipped.values()]).toEqual([1, 1]);
    expect(x.activity).toEqual([]);
  });
  it("explains a file it cannot read", () => {
    expect(() => extract([["hello", "world"]])).toThrow(UnreadableFile);
  });
});

describe("outgoing payload", () => {
  const SECRETS = ["Whitcombe", "Eleanor", "Harold", "4417", "8823", "9950", "Birchwood", "536-22", "555-0142", "example.com", "Prepared", "gift"];

  async function payloadFor(name: string): Promise<Payload> {
    const x = extract(parseCsv(sample(name).toString()));
    const household = await hasher.household("Whitcombe Family");
    return buildPayload(x, x.accounts.map((a) => ({ raw: a.key, household, kind: a.kind! })), hasher, "2026-12-22", x.period);
  }

  it.each(["positions-lots.csv", "activity.csv"])("%s leaves nothing identifying", async (name) => {
    const text = JSON.stringify(await payloadFor(name));
    for (const s of SECRETS) expect(text.toLowerCase()).not.toContain(s.toLowerCase());
  });
  it("hashes the same account the same way in both files", async () => {
    const ids = async (n: string) => (await payloadFor(n)).accounts.map((a) => a.id).sort();
    expect(await ids("positions-lots.csv")).toEqual(await ids("activity.csv"));
  });
  it("does not merge two clients whose masked numbers match", async () => {
    expect(isMasked("...123")).toBe(true);
    expect(isMasked("XXXX-1234")).toBe(true);
    expect(isMasked("4417-8823")).toBe(false);
    expect(await hasher.account("...123", "H-00000001")).not.toBe(await hasher.account("...123", "H-00000002"));
  });
  it("refuses unexpected strings and echoed identifiers", async () => {
    const p = await payloadFor("positions-lots.csv");
    expect(() => assertClean({ ...p, as_of: "Eleanor" }, [])).toThrow(LeakError);
    expect(() => assertClean({ ...p, client: "x" } as Payload, [])).toThrow(LeakError);
    const lot = { ...p.lots[0], symbol: "SMITH" };
    expect(() => assertClean({ ...p, lots: [lot] }, ["Smith"])).toThrow(LeakError);
  });
});
