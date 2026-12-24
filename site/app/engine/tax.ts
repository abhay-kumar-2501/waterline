/**
 * One federal income tax return, following the official worksheets line by line.
 *
 * Money goes in and comes out in whole cents. In between, amounts are held in thousandths of a cent and
 * tax in millionths of a cent, as integers, so no step rounds. Only the final figures do, to the cent.
 */
import { GAINS_RATES, LAW, LOSS_LIMIT, MINIMUM_TAX, SURTAX, type Status } from "./law.ts";

/** Everything the tax depends on, in cents. */
export interface Return {
  status: Status;
  wages: number;
  interest: number;
  /** All dividends, and the part of them taxed like long-term gains. */
  dividends: number;
  qualified: number;
  /** This year's sales: positive for a gain, negative for a loss. */
  short: number;
  long: number;
  /** Losses carried in from earlier years, as positive amounts. */
  carriedShort: number;
  carriedLong: number;
}

export interface Tax {
  /** Schedule D, lines 7 and 15: each side after losses carried in. */
  netShort: number;
  netLong: number;
  /** Loss set against wages and other income this year, at most $3,000. */
  againstIncome: number;
  /** Losses left over for next year. */
  carryShort: number;
  carryLong: number;
  income: number;
  taxable: number;
  regular: number;
  minimum: number;
  surtax: number;
  total: number;
}

const max = (a: bigint, b: bigint) => (a > b ? a : b);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
/** Whole dollars, or cents, in thousandths of a cent. */
const dollars = (d: number) => BigInt(d) * 100_000n;
const cents = (c: number) => BigInt(c) * 1000n;
const toCents = (amount: bigint) => Number(amount / 1000n);
/** Millionths of a cent, rounded to the nearest cent, halves up. */
const round = (tax: bigint) => Number((tax + 500_000n) / 1_000_000n);

/** Tax on ordinary income from the rate schedule. */
function schedule(status: Status, income: bigint): bigint {
  let tax = 0n;
  let from = 0n;
  for (const [top, rate] of LAW[status].ordinary) {
    const to = top === Infinity ? income : min(income, dollars(top));
    if (to <= from) break;
    tax += (to - from) * BigInt(rate);
    from = to;
  }
  return tax;
}

/** Qualified Dividends and Capital Gain Tax Worksheet. `line4` is the income taxed at the lower rates. */
function regularTax(status: Status, taxable: bigint, line4: bigint): bigint {
  const [zeroTo, fifteenTo] = LAW[status].gains.map(dollars);
  const line5 = max(0n, taxable - line4);
  const line7 = min(taxable, zeroTo);
  const line9 = line7 - min(line5, line7);
  const line10 = min(taxable, line4);
  const line16 = max(0n, min(taxable, fifteenTo) - (line5 + line9));
  const line17 = min(line10 - line9, line16);
  const line20 = line10 - line9 - line17;
  const line23 = line17 * BigInt(GAINS_RATES[1]) + line20 * BigInt(GAINS_RATES[2]) + schedule(status, line5);
  return min(line23, schedule(status, taxable));
}

/** Form 6251 for a return that takes the standard deduction, before subtracting the regular tax. */
function tentativeMinimumTax(status: Status, income: bigint, taxable: bigint, lowRate: bigint): bigint {
  const { exemption, phaseOutFrom } = LAW[status].minimumTax;
  const flat = (amount: bigint) => {
    const low = min(amount, dollars(MINIMUM_TAX.lowerRateTo));
    return low * BigInt(MINIMUM_TAX.rates[0]) + (amount - low) * BigInt(MINIMUM_TAX.rates[1]);
  };
  const phasedOut = (max(0n, income - dollars(phaseOutFrom)) * BigInt(MINIMUM_TAX.phaseOutRate)) / 1000n;
  const line6 = income - max(0n, dollars(exemption) - phasedOut);
  if (line6 <= 0n) return 0n;

  // Part III: the lower rates on gains apply here too.
  const [zeroTo, fifteenTo] = LAW[status].gains.map(dollars);
  const ordinary = max(0n, taxable - lowRate);
  const line16 = min(line6, lowRate);
  const line21 = max(0n, zeroTo - ordinary);
  const line23 = min(line21, line16);
  const line24 = line16 - line23;
  const line30 = min(line24, max(0n, fifteenTo - (line21 + ordinary)));
  const line38 =
    flat(line6 - line16) + line30 * BigInt(GAINS_RATES[1]) + (line24 - line30) * BigInt(GAINS_RATES[2]);
  return min(line38, flat(line6));
}

export function taxReturn(r: Return): Tax {
  // Schedule D
  const short = cents(r.short) - cents(r.carriedShort);
  const long = cents(r.long) - cents(r.carriedLong);
  const net = short + long;
  const allowed = net < 0n ? min(-net, dollars(LOSS_LIMIT)) : 0n;
  const reported = net < 0n ? -allowed : net;

  // Form 1040
  const investment = cents(r.interest) + cents(r.dividends);
  const income = cents(r.wages) + investment + reported;
  const beforeFloor = income - dollars(LAW[r.status].standardDeduction);
  const taxable = max(0n, beforeFloor);
  const lowRate = cents(r.qualified) + max(0n, min(long, net));
  const regular = regularTax(r.status, taxable, lowRate);
  const minimum = max(0n, tentativeMinimumTax(r.status, income, taxable, lowRate) - regular);

  // Form 8960. The loss allowed above also reduces investment income (Reg. 1.1411-4(h), Example 1).
  const surtaxed = min(max(0n, investment + reported), max(0n, income - dollars(LAW[r.status].surtaxFrom)));
  const surtax = surtaxed * BigInt(SURTAX);

  // Capital Loss Carryover Worksheet, lines 1 to 13
  let carryShort = 0n;
  let carryLong = 0n;
  if (net < 0n) {
    const line4 = min(allowed, max(0n, beforeFloor + allowed));
    const line5 = max(0n, -short);
    carryShort = max(0n, line5 - (line4 + max(0n, long)));
    carryLong = max(0n, max(0n, -long) - (max(0n, short) + max(0n, line4 - line5)));
  }

  return {
    netShort: toCents(short),
    netLong: toCents(long),
    againstIncome: toCents(allowed),
    carryShort: toCents(carryShort),
    carryLong: toCents(carryLong),
    income: toCents(income),
    taxable: toCents(taxable),
    regular: round(regular),
    minimum: round(minimum),
    surtax: round(surtax),
    total: round(regular + minimum + surtax),
  };
}
