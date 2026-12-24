/** What uninvested cash earned, and what three-month Treasury bills would have paid. */
import { sum } from "./exact.ts";
import { BILLS, DAYS } from "./market.ts";
import { taxReturn, type Return } from "./tax.ts";

const FACE = 100_000_000;

export interface Quarter {
  from: number;
  to: number;
  /** Yearly rates, as fractions, for drawing. */
  billRate: number;
  accountRate: number;
  bills: number;
  account: number;
}

/** Yearly rate of the bill on offer at a quarter end: what $1 earns until it matures, times 365 over the days that takes. */
export const billRate = (date: number): number => ((FACE - BILLS[date].price) / BILLS[date].price) * (365 / BILLS[date].days);

const round = (n: bigint, d: bigint) => Number((2n * n + d) / (2n * d));

/** Interest on a bill bought at one quarter end and held to the next, in cents. */
const billInterest = (balance: number, date: number, days: number): number =>
  round(BigInt(balance) * BigInt(FACE - BILLS[date].price) * BigInt(days), BigInt(BILLS[date].price) * BigInt(BILLS[date].days));

/** Interest at a yearly rate given in hundredths of a percent. */
export const simpleInterest = (balance: number, basisPoints: number, days: number): number =>
  round(BigInt(balance) * BigInt(basisPoints) * BigInt(days), 10_000n * 365n);

/** Each quarter's interest is credited at the end of the quarter, to the cent, and earns interest after that. */
export function idleCash(amount: number, since: number, basisPoints: number) {
  let inBills = amount;
  let inAccount = amount;
  const quarters: Quarter[] = [];
  for (let date = since; date < DAYS.length - 1; date++) {
    const days = DAYS[date + 1] - DAYS[date];
    const bills = billInterest(inBills, date, days);
    const account = simpleInterest(inAccount, basisPoints, days);
    quarters.push({ from: DAYS[date], to: DAYS[date + 1], billRate: billRate(date), accountRate: basisPoints / 10_000, bills, account });
    inBills += bills;
    inAccount += account;
  }
  return { quarters, bills: sum(quarters, (q) => q.bills), account: sum(quarters, (q) => q.account) };
}

/** Cash is worth moving when it earns at least this much more in a year, in cents. */
export const WORTH_MOVING = 100_00;

/** The next year's interest at today's bill rate, less what the account pays. */
export const yearAhead = (amount: number, basisPoints: number): number =>
  billInterest(amount, DAYS.length - 1, 365) - simpleInterest(amount, basisPoints, 365);

/**
 * The part of an account's interest that a state has to take before bills leave more, although the account pays more. No
 * state may tax bills. Interest from either is taxed the same way by the federal government.
 */
export function stateTaxToSwitch(amount: number, basisPoints: number, year: Return): number {
  const [account, bills] = [simpleInterest(amount, basisPoints, 365), billInterest(amount, DAYS.length - 1, 365)];
  const kept = (interest: number) => interest - taxReturn({ ...year, interest: year.interest + interest }).total;
  return (kept(account) - kept(bills)) / account;
}
