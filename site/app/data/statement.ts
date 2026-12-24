/** The example's brokerage file, as it would be downloaded. The people, address and numbers are invented, the prices are real. */
import { day, iso } from "../engine/dates.ts";
import { valueOf } from "../engine/lots.ts";
import { nameOf, priceToday, TODAY } from "../engine/market.ts";
import { dollarsAndCents, longDate, shares } from "../format.ts";
import { CASH, LOTS, RECENT, RETIREMENT, worthToday } from "./example.ts";

const JOINT = ["4417-8823", "Eleanor & Harold Whitcombe JTWROS"];
const HERS = ["4417-9950", "Eleanor Whitcombe Roth IRA"];
const HIS = ["4417-9961", "Harold Whitcombe Rollover IRA"];

export const LETTERHEAD = [
  "Prepared for: Eleanor and Harold Whitcombe",
  "27 Lantern Street, Marlow Bay, TX 77999",
  "Social Security 078-05-1120, phone (361) 555-0142, whitcombe@example.com",
];
export const AS_OF = `Holdings as of ${longDate(TODAY)}`;
export const CLOSING = "Questions? Call your advisor, Priya Raman, at (361) 555-0199.";
export const COLUMNS = ["Account Number", "Account Name", "Symbol", "Description", "Quantity", "Cost Basis", "Date Acquired", "Market Value", "Notes"];

const us = (on: number) => iso(on).replace(/(\d+)-(\d+)-(\d+)/, "$2/$3/$1");
const NOTES: Record<string, string> = { "NKE-2021-12-31": "Harold's bonus", "NVDA-2019-12-31": "Maya's college" };

/** The first retirement account was filled at the end of 2020. The second came from a former employer's plan this summer, and everything in it was bought that day. */
const [FILLED, ROLLED_OVER] = [day("2020-12-31"), day("2026-08-14")];
/** Each retirement holding, with the newest purchase on a line of its own. */
const inRetirement = RETIREMENT.flatMap(({ ticker, shares: all }) => {
  const newest = RECENT.filter((p) => p.ticker === ticker);
  const older = all - newest.reduce((s, p) => s + p.shares, 0);
  const owner = ticker === "NKE" || ticker === "SPY" || ticker === "SPDW" ? HERS : HIS;
  const row = (n: number, bought: string) => [...owner, ticker, nameOf(ticker), shares(n), "", bought, dollarsAndCents(valueOf(n, priceToday(ticker))), ""];
  return [...(older > 0 ? [row(older, us(owner === HERS ? FILLED : ROLLED_OVER))] : []), ...newest.map((p) => row(p.shares, us(p.day)))];
});

export const ROWS: readonly (readonly string[])[] = [
  ...LOTS.map((l) => [...JOINT, l.ticker, nameOf(l.ticker), shares(l.shares), dollarsAndCents(l.cost), us(l.bought), dollarsAndCents(worthToday(l)), NOTES[l.id] ?? ""]),
  [...JOINT, "Cash & Cash Investments", "", "", "", "", dollarsAndCents(CASH), ""],
  ...inRetirement,
];

const cell = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export const statementCsv = [...LETTERHEAD.map((l) => [l]), [AS_OF], COLUMNS, ...ROWS, [CLOSING]].map((row) => row.map(cell).join(",")).join("\r\n");
