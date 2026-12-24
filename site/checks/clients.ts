/** Made-up clients for the checks and the tests: sample clients with changed settings, and brokerage files written out as text and read back in. */
import { PENSION, planFor, YEAR } from "../app/data/example.ts";
import { sampleClients } from "../app/data/samples.ts";
import { day, iso, type Day } from "../app/engine/dates.ts";
import { LAW, type Status } from "../app/engine/law.ts";
import { isPriced, priceToday, TICKERS } from "../app/engine/market.ts";
import { allAtOnce, type PlanInput } from "../app/engine/plan.ts";
import type { Return } from "../app/engine/tax.ts";
import { readText } from "../app/privacy/read-file.ts";
import { generator } from "../app/random.ts";
import { fromFile, fromSample, planInput, startFor, total, type Client, type Work } from "../app/tool/client.ts";

/** One client with everything set, and for a file its text. */
export interface Case {
  about: string;
  client: Client;
  work: Work;
  input: PlanInput;
  csv?: string;
}

const hundreds = (dollars: number) => Math.round(dollars / 100) * 100_00;

/** What a year can bring before the plan: profits and losses of both kinds, taken this year or carried in, next to any income. */
export function anyProfits({ pick, chance, between, size }: ReturnType<typeof generator>): Return {
  const status = pick<Status>(["joint", "single", "head"]);
  const dividends = hundreds(between(0, 60_000));
  const either = () => hundreds(size(1_000, 600_000)) * pick([-1, 1]);
  // Half of the incomes end within a few hundred dollars of a line where a rate changes.
  const lines = [...LAW[status].ordinary.map(([top]) => top).filter(Number.isFinite), ...LAW[status].gains, LAW[status].surtaxFrom, LAW[status].minimumTax.phaseOutFrom];
  return {
    status,
    wages: chance(0.5) ? Math.max(0, (pick(lines) + LAW[status].standardDeduction) * 100 - dividends + hundreds(between(-900, 900))) : hundreds(size(1_000, 2_000_000)),
    interest: 0,
    dividends,
    qualified: Math.round(dividends * between(0, 1)),
    short: chance(0.65) ? either() : 0,
    long: chance(0.5) ? either() : 0,
    carriedShort: chance(0.3) ? Math.abs(either()) : 0,
    carriedLong: chance(0.3) ? Math.abs(either()) : 0,
  };
}

/** Any position that someone could put the tool's controls in. */
export function anyWork(client: Client, dice: ReturnType<typeof generator>): Work {
  const { whole, pick, chance, between, size } = dice;
  const work = startFor(client);
  const first = work.move.finish - 3;
  if (chance(0.7)) {
    const stocks = whole(0, 10) * 100;
    const abroad = whole(0, stocks / 100) * 100;
    const emerging = whole(0, abroad / 50) * 50;
    work.goal = { SPY: stocks - abroad, SPDW: abroad - emerging, SPEM: emerging, IUSB: 1000 - stocks };
  }
  if (chance(0.5)) work.reserve = Math.min(client.cash, hundreds(Math.max(0, client.cash / 100) * between(0, 1)));
  if (chance(0.3)) work.year = anyProfits(dice);
  else if (chance(0.5)) {
    work.year = {
      ...client.year,
      status: pick<Status>(["joint", "single", "head"]),
      wages: chance(0.15) ? 0 : hundreds(size(10_000, chance(0.2) ? 5_000_000 : 600_000)),
      short: chance(0.25) ? hundreds(between(-60_000, 60_000)) : 0,
      long: chance(0.6) ? hundreds(between(-100_000, 400_000)) : 0,
    };
  }
  const once = Math.max(0, allAtOnce(planInput(client, work)));
  work.move = {
    finish: first + whole(0, 5),
    limit: chance(0.1) ? 0 : chance(0.3) ? work.move.limit : Math.round((once * between(0, 1.2)) / 1_000_00) * 1_000_00,
    lastWages: first + whole(0, 5),
    pension: hundreds(chance(0.2) ? 0 : between(0, 150_000)),
  };
  return work;
}

/** One to three purchases, few enough years, and anything from before: small enough to try most plans there are. */
export function smallCase(dice: ReturnType<typeof generator>): PlanInput {
  const { whole, pick, chance, between, size } = dice;
  const from = pick(["2026-09-30", "2026-10-30", "2026-12-22"].map(day));
  const input = planFor({ finish: whole(2026, 2028), limit: 0, lastWages: whole(2026, 2028), pension: PENSION }, chance(0.6) ? anyProfits(dice) : { ...YEAR, long: chance(0.5) ? 0 : YEAR.long });
  const lots = ["NVDA", "AAPL", pick(["PFE", "SPY"])].slice(0, whole(1, 3)).map((ticker) => {
    const shares = Math.max(1, Math.round(size(8_000, 400_000) / (priceToday(ticker) / 100))) * 1000;
    const bought = from - (chance(0.6) ? whole(35, 364) : whole(366, 3_000));
    return { id: ticker, ticker, bought, shares, cost: Math.round(((shares / 1000) * priceToday(ticker)) / (chance(0.3) ? between(0.5, 1) : between(1, 3))) };
  });
  const small = { ...input, from, lots, retirement: [], recent: [], cash: chance(0.5) ? hundreds(between(0, 20_000)) : 0, reserve: 0, retirementCash: 0 };
  return { ...small, limit: chance(0.1) ? 0 : Math.max(0, hundreds((allAtOnce(small) / 100) * between(0.05, 1.3))) };
}

const samples = sampleClients();
/** Sample client number `index` with other settings, or as the tool opens it. */
export function sampleCase(index: number, dice?: ReturnType<typeof generator>): Case {
  const client = fromSample(samples[index % samples.length], index % samples.length);
  const work = dice ? anyWork(client, dice) : startFor(client);
  return { about: `sample ${index % samples.length}`, client, work, input: planInput(client, work) };
}

/** Funds with a job, funds without one, and things nobody has heard of. */
const OTHERS = ["VOO", "IVV", "VFIAX", "FXAIX", "SWPPX", "VTI", "VTSAX", "ITOT", "SCHB", "VEA", "VTMGX", "VXUS", "VTIAX", "IEFA", "VWO", "VEMAX", "IEMG", "AGG", "BND", "VBTLX", "FXNAX", "QQQ", "QQQM", "GOOG", "BRK.B", "NVR", "ABCDE", "ZQWV", "QQ", "MNOPX", "KLMNX"];
const DEAR: Readonly<Record<string, number>> = { NVR: 8_146.27, "BRK.B": 497.12 };
const DAYS = ["2026-09-30", "2026-10-17", "2026-11-14", "2026-12-24", "2026-12-31", "2026-07-02", "2023-12-31", "2024-12-31"].map(day);

const us = (d: Day) => iso(d).replace(/^(\d+)-(\d+)-(\d+)$/, "$2/$3/$1");
const money = (dollars: number) => (dollars < 0 ? `-$${(-dollars).toFixed(2)}` : `$${dollars.toFixed(2)}`);

/** A brokerage file with most of what goes wrong in real ones. */
export function anyFile({ whole, pick, chance, between, size }: ReturnType<typeof generator>): string {
  const asOf = pick(DAYS);
  const wealth = size(20_000, 8_000_000);
  const pool = [...new Set(Array.from({ length: whole(1, 16) }, () => (chance(0.5) ? pick(TICKERS) : pick(OTHERS))))];
  const prices = new Map(pool.map((t) => [t, DEAR[t] ?? (isPriced(t) ? (priceToday(t) / 100) * between(0.7, 1.2) : size(4, 700))]));
  const accounts = [["X11112222", "Individual"], ...(chance(0.3) ? [["X33334444", "Joint WROS"]] : []), ...(chance(0.7) ? [["R55556666", "Rollover IRA"]] : []), ...(chance(0.3) ? [["R77778888", "Roth IRA"]] : []), ...(chance(0.1) ? [["C99990000", "UTMA for a minor"]] : [])];
  const rows: string[][] = [];
  const add = (account: string[], ticker: string, shares: number, bought: Day | null, grown: number) => {
    const price = prices.get(ticker)!;
    const worth = shares * price;
    const count = pick([shares.toFixed(3), shares.toFixed(6), String(Math.max(1, Math.round(shares)))]);
    const cost = chance(0.02) ? "--" : money(((Number(count) * price) / grown));
    rows.push([...account, ticker, `Name of ${ticker}`, count, price.toFixed(4), worth && money(Number(count) * price), cost, bought === null ? pick(["", "various", "--"]) : us(bought)].map((c) => (/,/.test(String(c)) ? `"${c}"` : String(c))));
  };
  const count = whole(1, 40);
  for (let i = 0; i < count; i++) {
    const account = pick(accounts);
    const ticker = pick(pool);
    const inside = /IRA/.test(account[1]);
    const bought = chance(0.1) || (inside && chance(0.7)) ? null : asOf - (chance(0.12) ? whole(0, 40) : whole(40, 3_500));
    add(account, ticker, Math.max(0.001, ((wealth / count) * between(0.1, 2)) / prices.get(ticker)!), bought, chance(0.35) ? between(0.4, 1) : between(1, 4));
  }
  // Years of reinvested dividends, week after week or month after month.
  if (chance(0.45)) {
    for (let i = whole(1, 3); i > 0; i--) {
      const [ticker, every] = [pick(pool), pick([7, 30, 91])];
      const last = whole(0, 45);
      for (let k = whole(5, 160); k > 0; k--) add(accounts[0], ticker, (size(3, 2_000) / prices.get(ticker)!) * between(0.5, 1), asOf - last - k * every, between(0.6, 2.5));
    }
  }
  // One holding that is far larger than all the others.
  if (chance(0.12)) add(chance(0.7) ? accounts[0] : pick(accounts), pick(pool), size(60_000, 5_000_000), asOf - whole(400, 4_000), between(0.6, 8));
  const cash = accounts.flatMap(([number, kind]) =>
    chance(0.85) ? [[number, kind, "", "Cash", "", "", money(chance(0.15) && !/IRA/.test(kind) ? -wealth * between(0, 0.3) : wealth * between(0, 0.2)), "", ""]] : [],
  );
  const activity = chance(0.5)
    ? ["", "Account Number,Account Type,Trade Date,Action,Symbol,Quantity", ...Array.from({ length: whole(1, 5) }, () => [...pick(accounts), us(asOf - whole(0, 35)), pick(["Buy", "Reinvest Shares", "Sell"]), pick(pool), between(0.1, 40).toFixed(3)].join(","))]
    : [];
  return [`"Positions as of ${us(asOf)}"`, "", "Account Number,Account Type,Symbol,Description,Quantity,Price,Market Value,Cost Basis,Date Acquired", ...[...rows, ...cash].map((r) => r.join(",")), ...activity].join("\n");
}

/** A file, read the way the tool reads one, with settings of its own. */
export function fileCase(csv: string, dice?: ReturnType<typeof generator>): Case {
  const client = fromFile(readText(csv), "file-1", "Your file");
  const work = dice ? anyWork(client, dice) : startFor(client);
  return { about: `file of ${client.lots.length} purchases, ${Math.round(total(client) / 100)} dollars`, client, work, input: planInput(client, work), csv };
}

const file = (asOf: string, ...rows: string[]) => [`"Positions as of ${asOf}"`, "", "Account Number,Account Type,Symbol,Description,Quantity,Price,Market Value,Cost Basis,Date Acquired", ...rows].join("\n");
const trades = (...rows: string[]) => ["", "Account Number,Account Type,Trade Date,Action,Symbol,Quantity", ...rows];
const taxed = (symbol: string, shares: number, price: number, cost: number, bought: string) => `X11112222,Individual,${symbol},,${shares},${price},${(shares * price).toFixed(2)},${cost.toFixed(2)},${bought}`;
const sheltered = (symbol: string, shares: number, price: number) => `R55556666,Rollover IRA,${symbol},,${shares},${price},${(shares * price).toFixed(2)},,`;
const cash = (dollars: number, inside = false) => `${inside ? "R55556666,Rollover IRA" : "X11112222,Individual"},,Cash,,,${dollars.toFixed(2)},,`;

type Settings = { [K in keyof Work]?: Partial<Work[K]> } & { reserve?: number };
const YEARS = Array.from({ length: 12 }, (_, i) => i);
/** Portfolios at the edge of what the planner can be asked, each with a name. */
const ODD: Readonly<Record<string, readonly [csv: string, settings?: Settings]>> = {
  "one share": [file("09/30/2026", taxed("AAPL", 1, 333.02, 100, "03/01/2020"))],
  "a thousandth of a share": [file("09/30/2026", taxed("AAPL", 0.001, 333.02, 0.1, "03/01/2020"), cash(0.01))],
  "one holding of a fund in the goal": [file("09/30/2026", taxed("SPY", 1000, 762.63, 300_000, "03/01/2020"))],
  "everything in place": [file("09/30/2026", taxed("SPY", 1000, 500, 300_000, "03/01/2020"), taxed("SPDW", 3000, 50, 90_000, "03/01/2020"), taxed("SPEM", 1000, 50, 60_000, "03/01/2020"), taxed("IUSB", 6000, 50, 310_000, "03/01/2020"))],
  "nothing but cash": [file("09/30/2026", cash(80_000))],
  "nothing but cash that has to stay": [file("09/30/2026", cash(80_000)), { reserve: 80_000_00 }],
  "nothing taxed": [file("09/30/2026", sheltered("AAPL", 500, 333.02), sheltered("VTI", 200.5, 371.11), cash(1_234.56, true))],
  "no tax allowed": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("NKE", 900, 35.4, 90_000, "03/01/2021"), cash(9_000)), { move: { limit: 0 } }],
  "a loss from before, and no tax allowed": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("NKE", 900, 35.4, 90_000, "03/01/2021"), cash(9_000)), { year: { long: -74_500_00 }, move: { limit: 0 } }],
  "a short-term profit from before, and no tax allowed": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("NKE", 900, 35.4, 50_000, "03/01/2026"), cash(9_000)), { year: { short: 40_000_00 }, move: { limit: 0 } }],
  "hardly any income": [file("09/30/2026", taxed("NKE", 4000, 35.4, 390_000, "03/01/2021"), taxed("MSFT", 900, 512.9, 90_000, "03/01/2019"), cash(9_000)), { year: { wages: 0, short: 9_200_00, long: -16_800_00 }, move: { limit: 0, pension: 0, finish: 2028 } }],
  "nothing but losses": [file("09/30/2026", ...["NKE", "PFE", "DIS", "TGT", "ADBE"].map((t, i) => taxed(t, 700 + i, 50 + i, 90_000 + i, "03/01/2021"))), { move: { limit: 0 } }],
  "a share for more than $5,000": [file("09/30/2026", taxed("NVR", 33, 8_146.27, 90_000, "03/01/2019"), taxed("BRK.A", 0.75, 745_000.5, 200_000, "03/01/2012"), sheltered("NVR", 0.4, 8_146.27), cash(500))],
  "five million shares": [file("09/30/2026", taxed("NVDA", 5_000_017.25, 228.38, 9_000_000, "03/01/2016"), taxed("NKE", 200_009, 35.4, 30_000_000, "03/01/2021"), cash(75_000))],
  "five million shares, and a limit to match": [file("09/30/2026", taxed("NVDA", 5_000_017.25, 228.38, 9_000_000, "03/01/2016"), cash(75_000)), { move: { limit: 60_000_000_00 } }],
  "five million shares in a retirement account": [file("09/30/2026", sheltered("NVDA", 5_000_017.25, 228.38), taxed("AAPL", 10, 333.02, 100, "03/01/2020"))],
  "bought on the first day": [file("09/30/2026", taxed("AAPL", 90, 333.02, 29_000, "09/30/2026"), taxed("NKE", 900, 35.4, 32_000, "09/30/2026"), taxed("NKE", 500, 35.4, 60_000, "03/01/2021"), cash(9_000))],
  "a fresh loss that stays while an older one goes": [file("12/24/2026", taxed("SPY", 100, 700, 90_000, "03/01/2024"), taxed("SPY", 160, 700, 113_000, "12/10/2026"), taxed("AAPL", 400, 333.02, 60_000, "03/01/2020"), cash(3_000))],
  "every purchase blocked": [file("12/24/2026", taxed("NKE", 900, 35.4, 90_000, "03/01/2021"), taxed("PFE", 2_000, 28.52, 90_000, "03/01/2021"), ...trades("X11112222,Individual,12/20/2026,Buy,NKE,1", "X11112222,Individual,12/21/2026,Buy,PFE,1"))],
  "done in the first year": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("NKE", 900.5, 35.4, 90_000, "03/01/2021"), cash(9_000)), { move: { finish: 2026, limit: 900_000_00 } }],
  "a very high income": [file("09/30/2026", taxed("AAPL", 9_000, 333.02, 60_000, "03/01/2020"), cash(9_000)), { year: { wages: 90_000_000_00, short: 3_000_000_00, long: 4_000_000_00 } }],
  "a high income and large losses": [file("09/30/2026", taxed("AAPL", 9_000, 333.02, 60_000, "03/01/2020"), taxed("NKE", 90_000, 35.4, 9_000_000, "03/01/2021"), cash(9_000)), { year: { wages: 990_000_00, long: 4_000_000_00 }, move: { limit: 0 } }],
  "a weekend at the end of the year": [file("12/31/2023", taxed("AAPL", 900, 192.53, 60_000, "03/01/2020"), taxed("NKE", 900, 108.57, 130_000, "03/01/2021"), cash(9_000)), { year: { long: -30_000_00 } }],
  "a loan against the portfolio": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("VTI", 300, 371.11, 90_000, "03/01/2021"), cash(-90_000))],
  "a holding that is worth nothing": [file("09/30/2026", taxed("ZQWV", 900, 0, 60_000, "03/01/2020"), taxed("AAPL", 90, 333.02, 6_000, "03/01/2020"), cash(3_000))],
  "a goal fund that is worth nothing": [file("09/30/2026", taxed("SPY", 900, 0, 60_000, "03/01/2020"), taxed("AAPL", 90, 333.02, 6_000, "03/01/2020"), cash(3_000))],
  "prices that never come out even": [file("09/30/2026", ...YEARS.map((i) => taxed(["FXAIX", "VTSAX", "MNOPX", "KLMNX"][i % 4], 100.123 + i * 7.337, 33.3333 + (i % 4) * 11.1111, 2_000 + i * 111, `03/0${(i % 9) + 1}/2020`)), ...YEARS.slice(0, 4).map((i) => sheltered(["QQ", "ABCDE", "FXAIX", "VTIAX"][i], 77.777 + i, 21.2121 + i))), { reserve: 0 }],
  "a short-term profit that fits the limit": [file("12/22/2026", taxed("NVDA", 1000, 200, 150_000, "09/15/2026")), { move: { limit: 100_000_00, finish: 2029 } }],
  "short-term profits and losses of both kinds": [file("09/30/2026", taxed("NVDA", 1000, 228.38, 150_000, "05/15/2026"), taxed("AAPL", 600, 333.02, 170_000, "07/01/2026"), taxed("NKE", 1500, 35.4, 90_000, "03/01/2021"), taxed("PFE", 2_000, 28.52, 70_000, "04/01/2026"), taxed("MSFT", 300, 512.9, 60_000, "03/01/2019"), cash(9_000)), { move: { limit: 12_000_00, finish: 2029 } }],
  "in place, with losses from earlier years": [file("09/30/2026", taxed("SPY", 1000, 500, 300_000, "03/01/2020"), taxed("SPDW", 3000, 50, 90_000, "03/01/2020"), taxed("SPEM", 1000, 50, 60_000, "03/01/2020"), taxed("IUSB", 6000, 50, 310_000, "03/01/2020")), { year: { short: 0, long: 0, carriedLong: 100_000_00 }, move: { finish: 2029 } }],
  "losses of both kinds from earlier years": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("NVDA", 900, 228.38, 150_000, "05/15/2026"), cash(9_000)), { year: { short: 0, long: 0, carriedShort: 31_000_00, carriedLong: 44_000_00 }, move: { limit: 2_000_00, finish: 2030 } }],
  "one fund as the goal": [file("09/30/2026", taxed("AAPL", 900, 333.02, 60_000, "03/01/2020"), taxed("VOO", 90, 690.1, 30_000, "03/01/2020"), cash(9_000)), { goal: { SPY: 1000, SPDW: 0, SPEM: 0, IUSB: 0 } }],
};
const LARGE: typeof ODD = {
  "300 purchases": [largeFile(300, 30, generator(1))],
  "5,000 purchases": [largeFile(5_000, 40, generator(5))],
};
export const oddCases = (large = false): Case[] =>
  Object.entries(large ? { ...ODD, ...LARGE } : ODD).map(([about, [csv, settings = {}]]) => {
    const client = fromFile(readText(csv), "file-1", "Your file");
    const start = startFor(client);
    const work = { ...start, ...settings, year: { ...start.year, ...settings.year }, goal: { ...start.goal, ...settings.goal } as Work["goal"], move: { ...start.move, ...settings.move } } as Work;
    return { about, client, work, input: planInput(client, work), csv };
  });

/** A file with this many purchases of this many things, none of them small. */
export function largeFile(purchases: number, things: number, { pick, whole, chance, between, size }: ReturnType<typeof generator>): string {
  const code = (i: number) => String.fromCharCode(65 + (i % 26), 65 + (Math.floor(i / 26) % 26), 81);
  const symbols = Array.from({ length: things }, (_, i) => TICKERS[i] ?? code(i));
  const prices = symbols.map(() => size(8, 600));
  return file(
    "09/30/2026",
    ...Array.from({ length: purchases }, () => {
      const i = whole(0, things - 1);
      const shares = Number((size(2_600, 60_000) / prices[i]).toFixed(3));
      return taxed(symbols[i], shares, Number(prices[i].toFixed(2)), (shares * prices[i]) / (chance(0.35) ? between(0.4, 1) : between(1, 4)), us(day("2026-09-30") - whole(3, 3_500)));
    }),
    ...symbols.filter(() => chance(0.3)).map((s) => sheltered(s, whole(10, 900), pick([25.5, 99.99]))),
    cash(90_000),
  );
}
