/**
 * Changing a whole portfolio over several tax years.
 *
 * The solver picks whole shares to sell and buy each year so that money leaves the wrong places as early as
 * possible, while the tax on each year's sales stays within a limit. Its answer is then replayed through the
 * full tax return, year by year, and only those exact figures are shown.
 */
import type { Highs, VariableType } from "highs";
import { day, inWashWindow, longTermFrom, tradingDayFrom, WASH_DAYS, yearOf, type Day } from "./dates.ts";
import { mulDiv, sum } from "./exact.ts";
import { byTerm, clearDay, sell, type Lot, type Purchase } from "./lots.ts";
import { jobFund } from "../data/names.ts";
import { DATES, isPriced, isStock, priceToday, TICKERS, worthOn } from "./market.ts";
import { groupOf } from "./same.ts";
import { LOSS_LIMIT } from "./law.ts";
import { taxReturn, type Return, type Tax } from "./tax.ts";

/** The error when no plan was found that keeps every promise. Any other means that the solver itself broke off. */
export const NO_PLAN = "No plan was found.";

/** Goes on after a solver that found nothing or gave up. One that crashed, for lack of memory perhaps, is of no use anymore, so its error goes on up. */
function unlessBroken(highs: Highs, error: unknown): void {
  if (!(error instanceof highs.errors.HighsError) && (error as Error).message !== NO_PLAN) throw error;
}

export interface PlanInput {
  /** Purchases in accounts that are taxed. One marked `whole` stands for many small ones, those in `of`, and is sold at once or not at all. */
  lots: readonly (Lot & { whole?: boolean; parts?: number; of?: readonly Lot[] })[];
  /** What a brokerage file says some holdings are worth: cents for a number of shares. The rest have their price on September 30. */
  prices?: Readonly<Record<string, { worth: number; shares: number }>>;
  /** Holdings in retirement accounts, where selling is not taxed. */
  retirement: readonly { ticker: string; shares: number }[];
  /** Uninvested money in the taxable account, and how much of it to keep. */
  cash: number;
  reserve: number;
  /** Uninvested money inside retirement accounts. */
  retirementCash?: number;
  /** This year's return before any more sales. Later years repeat it without this year's gains. */
  year: Return;
  recent: readonly Purchase[];
  /** The mix to reach, in thousandths of everything invested. */
  goal: Readonly<Record<string, number>>;
  /** Holdings that already do the job of a fund in the goal, and so may stay where they are. */
  alike: Readonly<Record<string, string>>;
  from: Day;
  /** Last year of the plan, the last year with wages, and what a pension pays in each year after that. */
  finish: number;
  lastWages: number;
  pension: number;
  /** The most tax the move may add to one year's bill, in cents. */
  limit: number;
}

/** What a reader decides about the plan. */
export type Move = Pick<PlanInput, "finish" | "limit" | "lastWages" | "pension">;

export interface Trade {
  ticker: string;
  shares: number;
  value: number;
}
export interface LotSale extends Trade {
  lot: Lot;
  gain: number;
}
export interface PlanYear {
  year: number;
  on: Day;
  sold: LotSale[];
  bought: Trade[];
  retirement: { sold: Trade[]; bought: Trade[] };
  /** The year's tax return with the sales in it, and what they add to the bill they would have had anyway. */
  taxes: Return;
  tax: Tax;
  added: number;
  /** Value of each holding after the year's trades, both accounts together. "CASH" is uninvested money. */
  holdings: Record<string, number>;
  /** Money in the right place, out of everything invested. */
  placed: number;
}
export interface Plan {
  years: PlanYear[];
  total: number;
  /**
   * The most that any other plan within the limits could improve on this one, in cents sitting in the wrong place
   * for a year. A holding that swings twice as much as the S&P 500 fund counts twice.
   */
  within: number;
}
/** Every trade of a plan as whole shares: one row for each thing traded, one number for each year. */
export interface Trades {
  lots: number[][];
  buys: number[][];
  retirementSells: number[][];
  retirementBuys: number[][];
}

/** How much more a holding has swung than the S&P 500 fund, from quarterly prices since 2019. At least 1. A company without prices here gets the middle of those that have some. */
export const swing = (() => {
  const spread = (ticker: string) => {
    const worth = DATES.map((_, i) => worthOn(ticker, 1_000_000, i));
    const moves = worth.flatMap((w, i) => (i && w && worth[i - 1] ? [Math.log(w / worth[i - 1]!)] : []));
    const mean = sum(moves, (m) => m) / moves.length;
    return Math.sqrt(sum(moves, (m) => (m - mean) ** 2) / (moves.length - 1));
  };
  const known = new Map<string, number>();
  const base = spread("SPY");
  // Mutual funds have five letters ending in X.
  const guess = (ticker: string) => {
    const like = jobFund(ticker);
    return like ? spread(like) / base : /^[A-Z]{4}X$/.test(ticker) ? 1 : usual();
  };
  const usual = () => {
    const all = TICKERS.filter(isStock).map((t) => spread(t) / base).sort((a, b) => a - b);
    return all[Math.floor(all.length / 2)];
  };
  return (ticker: string): number => {
    if (!known.has(ticker)) known.set(ticker, Math.max(1, isPriced(ticker) ? spread(ticker) / base : guess(ticker)));
    return known.get(ticker)!;
  };
})();

/** What a number of shares is worth, in cents. */
export function worthIn(input: PlanInput, ticker: string, shares: number): number {
  const known = input.prices?.[ticker];
  return known ? mulDiv(shares, known.worth, known.shares) : mulDiv(shares, priceToday(ticker), 1000);
}
/** Whether a purchase is under water. */
const isLosing = (input: PlanInput, l: Lot): boolean => worthIn(input, l.ticker, l.shares) < l.cost;

/** Uninvested money in all accounts. */
export const allCash = (input: PlanInput): number => input.cash + (input.retirementCash ?? 0);

/** Everything the plan can invest: all accounts, without the money kept aside. */
export const investedIn = (input: PlanInput): number =>
  sum(input.lots, (l) => worthIn(input, l.ticker, l.shares)) + sum(input.retirement, (h) => worthIn(input, h.ticker, h.shares)) + allCash(input) - input.reserve;

/** Every holding before the plan starts, in all accounts together. */
export function holdingsNow(input: PlanInput): Record<string, number> {
  const held: Record<string, number> = { CASH: allCash(input) };
  for (const x of [...input.lots, ...input.retirement]) held[x.ticker] = (held[x.ticker] ?? 0) + worthIn(input, x.ticker, x.shares);
  return held;
}

/** The fund in the goal whose job a holding does, or the holding itself when it does none of them. */
export const jobOf = (input: PlanInput, ticker: string): string => input.alike[ticker] ?? ticker;

/** The share of the money that sits where the goal wants it. "CASH" is uninvested money. */
export function inPlace(input: PlanInput, holdings: Readonly<Record<string, number>>): number {
  const invested = investedIn(input);
  if (invested <= 0) return 1;
  const byJob = new Map<string, number>();
  for (const [t, v] of Object.entries(holdings)) byJob.set(jobOf(input, t), (byJob.get(jobOf(input, t)) ?? 0) + v);
  const misplaced = sum([...byJob], ([t, v]) => Math.max(0, v - (t === "CASH" ? input.reserve : mulDiv(invested, input.goal[t] ?? 0, 1000))));
  return 1 - misplaced / invested;
}

/** Everything is where it should be, give or take a few whole shares. */
export const isDone = (y?: PlanYear): boolean => y !== undefined && y.placed > 0.999;

/** The tax year of the first trades. Prices from a weekend at the end of December can only be traded on in January. */
const firstYear = (input: PlanInput): number => yearOf(tradingDayFrom(input.from));

/**
 * The return for one year without the plan. The client's own losses go on lowering it, $3,000 a year, until they are used up,
 * so they are no saving of the plan, and a plan that uses them up sooner has to answer for the tax they no longer lower.
 */
export const returnFor = (input: PlanInput, year: number): Return => {
  const own = { ...input.year, wages: year > input.lastWages ? input.pension : input.year.wages };
  if (year <= yearOf(input.from)) return own;
  const { carryShort, carryLong } = taxReturn(returnFor(input, year - 1));
  return { ...own, short: 0, long: 0, carriedShort: carryShort, carriedLong: carryLong };
};

/** Tax added by a long-term gain on top of the year's other income. */
const taxOn = (base: Return, gain: number): number => {
  const without = withoutSales(base);
  return taxReturn({ ...without, long: gain }).total - taxReturn(without).total;
};

/** A year without any sales, in it or carried into it. */
const withoutSales = (base: Return): Return => ({ ...base, short: 0, long: 0, carriedShort: 0, carriedLong: 0 });
/** Profit less losses, with those carried in. */
const netOf = (r: Return): number => r.short + r.long - r.carriedShort - r.carriedLong;
/** How much of a loss a year can use up against other income: $3,000, or less when there is less income to tax. */
const usableLoss = (base: Return): number => {
  const all = LOSS_LIMIT * 100;
  return all - taxReturn({ ...withoutSales(base), long: -all }).carryLong;
};

/** The largest long-term gain whose tax stays within the limit, to the cent. */
export function gainWithin(base: Return, limit: number, most = 100_000_000_00): number {
  let low = 0;
  let high = most;
  if (taxOn(base, high) <= limit) return high;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (taxOn(base, middle) <= limit) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * The most that a year's profits may exceed its losses by, to the cent, for its tax to stay within a total. Below zero, it is
 * the least that the losses must be ahead. `short` is how much of it is short-term profit, which is taxed like wages.
 */
function netWithin(base: Return, total: number, short: number, most: number): number {
  const fits = (net: number) => taxReturn({ ...withoutSales(base), short, long: net - short }).total <= total;
  let low = -LOSS_LIMIT * 100;
  let high = most;
  if (fits(high)) return high;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** How much of a year's net profit is taxed like wages: its short-term part, as far as losses leave any of it. */
const shortPart = (short: number, long: number): number => Math.max(0, Math.min(short, short + long));

/** A curve of straight pieces, to the dollar: its corners between two points, wherever they are. */
export function corners(curve: (at: number) => number, from: number, to: number): [at: number, value: number][] {
  const known = new Map<number, number>();
  const at = (x: number) => known.get(x) ?? (known.set(x, curve(x)), known.get(x)!);
  const isStraight = (a: number, b: number) =>
    [0.21, 0.5, 0.83].every((part) => {
      const x = Math.round(a + (b - a) * part);
      return Math.abs(at(a) + ((at(b) - at(a)) * (x - a)) / (b - a) - at(x)) <= 3;
    });
  const between = (a: number, b: number): [number, number][] => {
    if (b - a <= 100 || isStraight(a, b)) return [[b, at(b)]];
    const middle = Math.floor((a + b) / 2);
    return [...between(a, middle), ...between(middle, b)];
  };
  const found: [number, number][] = [[from, at(from)], ...(to > from ? between(from, to) : [])];
  // Pieces that go on in the same direction become one. Next to a corner the points are so close that the bend shows only from afar,
  // so each is compared with the last one that was kept.
  const kept: [number, number][] = [found[0]];
  for (let i = 1; i < found.length; i++) {
    const [[a, low], [x, y], next] = [kept.at(-1)!, found[i], found[i + 1]];
    if (!next || Math.abs(low + ((next[1] - low) * (x - a)) / (next[0] - a) - y) > 3) kept.push(found[i]);
  }
  return kept;
}
/** The straight lines that a curve never crosses: all above it, or all below it. */
function hull(points: readonly [number, number][], above: boolean): { slope: number; start: number }[] {
  const side = above ? 1 : -1;
  const slope = ([a, b]: readonly [number, number], [c, d]: readonly [number, number]) => (d - b) / (c - a);
  const kept: [number, number][] = [];
  for (const p of points) {
    while (kept.length > 1 && side * (slope(kept.at(-1)!, p) - slope(kept.at(-2)!, kept.at(-1)!)) >= 0) kept.pop();
    kept.push(p);
  }
  // A corner is known to the dollar.
  const lines = kept.slice(1).map((p, i) => ({ slope: slope(kept[i], p), start: kept[i][1] - slope(kept[i], p) * kept[i][0] + side * 100 }));
  return lines.length ? lines : [{ slope: 0, start: points[0][1] + side * 100 }];
}

/** Every rate has its last step below this much profit, in cents. */
const STEPS_END = 2_000_000_00;
/** Where the rate on one more dollar of long-term gain changes, up to `most` cents. Rates in thousandths. */
export function rateSteps(base: Return, most: number): { from: number; to: number; rate: number }[] {
  const steps: { from: number; to: number; rate: number }[] = [];
  let before = 0;
  for (let from = 0; from < most; ) {
    const to = from < STEPS_END ? Math.min(most, from + 200_000) : most;
    const next = taxOn(base, to);
    const rate = Math.round(((next - before) / (to - from)) * 1000);
    const last = steps.at(-1);
    if (last && Math.abs(last.rate - rate) <= 1) last.to = to;
    else steps.push({ from, to, rate });
    before = next;
    from = to;
  }
  return steps;
}

/** Trading days for each year: once this year's blocks have cleared, then early every January, but never so soon after the last that a purchase could block a loss. */
export function tradeDays(input: PlanInput): Day[] {
  const losing = [...new Set(input.lots.filter((l) => isLosing(input, l)).map((l) => l.ticker))];
  // Losses that stay blocked until next year do not hold up the rest of this one.
  const clear = losing.map((t) => clearDay(t, input.from, input.recent)).filter((d) => yearOf(d) === firstYear(input));
  const first = Math.max(tradingDayFrom(input.from), ...clear);
  const years = Math.max(0, input.finish - firstYear(input));
  return [first, ...Array.from({ length: years }, (_, i) => tradingDayFrom(Math.max(day(`${firstYear(input) + i + 1}-01-02`), first + WASH_DAYS + 1)))];
}

/** Smaller trades than this, in dollars, are not worth placing. A small sale must still be able to pay for a purchase. */
const SMALLEST = { sale: 2_500, purchase: 1_000 };
/** How far any one step may go, in the solver's own small steps. Seconds would stop a slow computer at a different answer than a fast one. */
const WORK = 8_000;
/** The same as a number of branches, for small portfolios whose steps take hardly any work but never end. */
const BRANCHES = 5_000;
/** And in portfolios of more than a hundred pieces, how often the solver may sharpen its model before it branches. */
const ROUNDS = 15;
/** What counts as a good answer there: this close to the bound, in parts of what is misplaced. */
const GOOD = 0.02;
/** What a dollar of tax, and a dollar of bonds held for a year where interest is taxed, count for next to a dollar misplaced for a year. */
const TAX_WEIGHT = 0.05;
const BOND_TAX = 0.011;
/** And a dollar still missing from bonds, which are bought first because they steady everything else. */
const BONDS_FIRST = 0.2;
/** What a dollar traded costs, so that nothing is sold for no reason. */
const SPREAD = 0.0002;
/** The fund that all new money for bonds goes into. */
export const BONDS = "IUSB";

/** HiGHS's name for: zero, or a whole number between two bounds. */
const WHOLE_OR_NONE: VariableType = 3;
/** Each step may stop this close to its own best answer, in dollars misplaced for a year, or in parts of a large portfolio. */
const CLOSE = { dollars: 100, part: 4e-5 };

/** Very large holdings are traded ten, a hundred or more shares at a time, because the solver only counts to 100,000. */
const blockOf = (shares: number): number => 10 ** Math.max(0, Math.ceil(Math.log10(shares / 90_000)));

type Term = [variable: number, factor: number];

/** Rows and columns for the solver. Money is in dollars here, or in more than one at a time; exact cents come back in the replay. */
class Model {
  cost: number[] = [];
  lower: number[] = [];
  upper: number[] = [];
  /** 0 any amount, 1 whole numbers. */
  kind: VariableType[] = [];
  rowLower: number[] = [];
  rowUpper: number[] = [];
  starts = [0];
  at: number[] = [];
  values: number[] = [];

  /** The variables that count shares. A series is the same trade in each year, or what is left after each. */
  shares: { v: number; year: number; series: readonly number[]; left: boolean; least: number; most: number }[] = [];

  variable(lower: number, upper: number, { cost = 0, kind = 0 as VariableType } = {}): number {
    this.cost.push(cost);
    this.lower.push(lower);
    this.upper.push(upper);
    this.kind.push(kind);
    return this.cost.length - 1;
  }
  /** Shares of one thing traded, or left, in each year: none, or enough to be worth the trouble. */
  counts(most: readonly number[], price: number, smallest: number, left = false): number[] {
    const series = most.map((n) => this.variable(0, n, { cost: left ? 0 : SPREAD * price }));
    most.forEach((n, year) => {
      if (n > 0) this.shares.push({ v: series[year], year, series, left, least: Math.min(n, Math.ceil(smallest / price)), most: n });
    });
    return series;
  }
  row(lower: number, terms: Term[], upper: number): void {
    const merged = new Map<number, number>();
    for (const [v, f] of terms) merged.set(v, (merged.get(v) ?? 0) + f);
    for (const [v, f] of merged) {
      if (!f) continue;
      this.at.push(v);
      this.values.push(f);
    }
    this.starts.push(this.at.length);
    this.rowLower.push(lower);
    this.rowUpper.push(upper);
  }
}

/** The plan that a set of trades makes, in exact cents. */
export function planFrom(input: PlanInput, trades: Trades, within: number): Plan {
  const years = replay(input, trades);
  return { years, total: sum(years, (y) => y.added), within };
}

/** Trades as a short list of numbers: which row and year, how many shares, and so on. */
export const pack = (t: Trades): number[] =>
  [...t.lots, ...t.buys, ...t.retirementSells, ...t.retirementBuys].flatMap((row, i) => row.flatMap((n, k) => (n ? [i * row.length + k, n] : [])));
export function unpack(input: PlanInput, packed: readonly number[]): Trades {
  const years = tradeDays(input).length;
  const goals = Object.keys(input.goal).length;
  const rows = (n: number) => Array.from({ length: n }, () => Array<number>(years).fill(0));
  const trades = { lots: rows(input.lots.length), buys: rows(goals), retirementSells: rows(input.retirement.length), retirementBuys: rows(goals) };
  const all = [...trades.lots, ...trades.buys, ...trades.retirementSells, ...trades.retirementBuys];
  for (let i = 0; i < packed.length; i += 2) all[Math.floor(packed[i] / years)][packed[i] % years] = packed[i + 1];
  return trades;
}

/** Whether something is worth more than it cost and was bought so lately that its profit is taxed like wages on a date. */
const isEarly = (input: PlanInput, l: Lot, on: Day): boolean => on < longTermFrom(l.bought) && worthIn(input, l.ticker, l.shares) > l.cost;

/** The best trades the solver can find, and how far from perfect they could be. */
export function findPlan(highs: Highs, input: PlanInput): { trades: Trades; within: number } {
  /**
   * What no plan can score less than. Without a proof, anything is possible. More freedom can never raise it, so when the solver says
   * that it does, its rounding has gone wrong, and only the answer without any yes-or-no choices counts.
   */
  const prove = (lots: PlanInput["lots"], early: boolean, highest = Infinity) => {
    try {
      const { bound, loosest } = search(highs, { ...input, lots }, { early, proof: true });
      return bound <= highest + 100_00 ? Math.min(bound, highest) : loosest;
    } catch (e) {
      unlessBroken(highs, e);
      return -Infinity;
    }
  };
  const [first] = tradeDays(input);
  const early = input.lots.some((l) => isEarly(input, l, first));
  // Taking a profit within a year seldom helps. When even the freest plan is no better for it, nobody has to look for one that does.
  const waiting = early ? prove(input.lots, false) : Infinity;
  const least = early ? prove(input.lots, true, waiting) : Infinity;
  const helps = least < waiting - 0.01;
  let best: Found | undefined;
  try {
    best = search(highs, input, { early: helps });
  } catch (e) {
    // In a large portfolio the larger choice can leave the solver without any answer in the time there is.
    unlessBroken(highs, e);
    if (!helps) throw e;
  }
  // It can also lead to a worse plan, but only one worse than the bound without it leaves room for that.
  if (!best || (helps && best.score > waiting && input.lots.length + input.retirement.length <= 100)) {
    const patient = search(highs, input);
    if (!best || patient.score < best.score) best = patient;
  }
  const bound = helps ? least : best.bound;
  // Purchases that were put together could also be sold one by one, and no plan that does so may beat the bound either.
  const apart = input.lots.some((l) => l.of) ? prove(input.lots.flatMap((l) => l.of ?? l), early, bound) : bound;
  return { trades: best.trades, within: Math.max(0, Math.ceil(best.score - Math.min(bound, apart))) };
}

/** Trades with their score in cents, what no plan can score less than, and the same from the plainest model. */
interface Found {
  trades: Trades;
  score: number;
  bound: number;
  loosest: number;
}

/**
 * The best plan there is time for, with its score and what no plan can score less than, in cents. Or only the latter, as a `proof`.
 * Profits on what was bought within a year are only taken if `early` says so.
 */
function search(highs: Highs, input: PlanInput, { early = false, proof = false } = {}): Found {
  const days = tradeDays(input);
  // The solver works in dollars, and in tens, hundreds or more of them for large portfolios, because it cannot tell a cent from
  // nothing next to millions.
  const unit = 100 * 10 ** Math.max(0, Math.ceil(Math.log10(Math.max(1, investedIn(input)) / 4_000_000_00)));
  const price = (t: string) => {
    const known = input.prices?.[t];
    return known ? (known.worth * 1000) / known.shares / unit : priceToday(t) / unit;
  };
  const bases = days.map((_, k) => returnFor(input, firstYear(input) + k));

  const invested = investedIn(input);
  const target = (t: string) => mulDiv(invested, input.goal[t] ?? 0, 1000);
  const goalFunds = Object.keys(input.goal);
  /** More than all the profit there is. */
  const mostGain = Math.max(2_000_000_00, netOf(bases[0]) + sum(input.lots, (l) => Math.max(0, worthIn(input, l.ticker, l.shares) - l.cost)));
  /** Whether each date comes too early for the profit on a purchase, or the loss, to be long-term. */
  const isShort = days.map((on) => (l: Lot) => on < longTermFrom(l.bought));
  /** What each year holds on either side before the plan's sales. Losses carried into later years depend on the plan. */
  const before = bases.map((r, k) => (k ? { short: 0, long: 0 } : { short: r.short - r.carriedShort, long: r.long - r.carriedLong }));
  /** The most that could be taxed like wages in each year. Mostly nothing, and then the year needs no more than its net profit. */
  const mostShort = days.map((on, k) => Math.max(0, before[k].short) + (early ? sum(input.lots.filter((l) => isEarly(input, l, on)), (l) => worthIn(input, l.ticker, l.shares) - l.cost) : 0));
  const jobs = [...new Set([...[...input.lots, ...input.retirement].map((x) => jobOf(input, x.ticker)), ...goalFunds])];

  const size = input.lots.length + input.retirement.length;
  const goalGroups = new Set(goalFunds.map(groupOf));

  let attempt = 0;
  /** Trims the allowed gain if rounding to cents ever puts a year over its limit. */
  const trim = days.map(() => 0);
  /** Keeps half a cent for every share traded, for the few plans whose cash runs out because each trade is rounded to the cent. */
  let careful = false;
  /** The first model is the freest one, so its bound holds for every plan. */
  let bound: number | undefined;
  let plainest: number | undefined;
  /** Rules out swapping an old fund for a new one with the same job inside a retirement account, where a loss is worth nothing. Few plans need telling. */
  let strict = false;
  for (;;) {
    const found = solve();
    if (proof) return found;
    const years = replay(input, found.trades);
    if (!strict && years.some(({ retirement: { sold, bought } }) => sold.some((s) => bought.some((b) => jobOf(input, s.ticker) === b.ticker)))) {
      strict = true;
      continue;
    }
    if (!careful && runsOut(years)) {
      careful = true;
      continue;
    }
    const excess = years.map((y, k) => y.tax.total - mostTax(k, years[k - 1]));
    const over = excess.findIndex((e) => e > 0);
    // No bound can be above a real plan either.
    if (over < 0) return found.bound > found.score + 100_00 ? { ...found, bound: found.loosest } : found;
    // A profit is taxed at 15% or more there. If that does not settle it soon, the year does without any, and then every year does.
    if (attempt > 16) throw new Error(NO_PLAN);
    if (attempt > 14) trim.fill(Infinity);
    trim[over] = attempt++ > 12 ? Infinity : trim[over] + Math.max(100, 8 * excess[over]);
  }

  /** Whether an account ever pays for more than it has. */
  function runsOut(years: readonly PlanYear[]): boolean {
    const value = (trades: readonly Trade[]) => sum(trades, (t) => t.value);
    let [outside, inside] = [input.cash, input.retirementCash ?? 0];
    return years.some((y) => {
      outside += value(y.sold) - value(y.bought);
      inside += value(y.retirement.sold) - value(y.retirement.bought);
      return outside < input.reserve || inside < 0;
    });
  }

  /**
   * The most that a year's whole tax may come to. Once everything is in place, small corrections are only worth making when they
   * cost no tax: no more than a year without trades would, after what the plan has done to the losses carried into it.
   */
  function mostTax(k: number, last?: PlanYear): number {
    const { total } = taxReturn(bases[k]);
    if (!last || !isDone(last)) return total + input.limit;
    const idle = taxReturn({ ...bases[k], carriedShort: last.tax.carryShort, carriedLong: last.tax.carryLong }).total;
    return Math.min(total + input.limit, Math.max(total, idle));
  }

  /**
   * The most profit that may be left after losses in one year, to the cent, when `short` of it is taxed like wages. Below zero, it
   * is the least loss that must be left.
   */
  function allowedGain(k: number, total: number, short = 0): number {
    const most = netWithin(bases[k], total, short, mostGain);
    // Leaving the year as it is must always be possible.
    return Math.max(most - trim[k], short <= ownShort(k) ? Math.min(most, netOf(bases[k])) : -Infinity);
  }
  /** What is taxed like wages in a year without the plan. */
  function ownShort(k: number): number {
    return shortPart(bases[k].short - bases[k].carriedShort, bases[k].long - bases[k].carriedLong);
  }
  /** The same for every amount of short-term profit that fits: each dollar of it leaves less room for the rest. */
  function allowedGains(k: number, total: number): [short: number, net: number][] {
    const fits = (short: number) => allowedGain(k, total, short) >= short;
    let [low, high] = [0, mostShort[k]];
    if (fits(high)) low = high;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (fits(middle)) low = middle;
      else high = middle;
    }
    return corners((short) => allowedGain(k, total, short), 0, low);
  }

  function solve(): Found {
    const m = new Model();
    const close = Math.max(CLOSE.dollars * 100, CLOSE.part * invested) / unit;
    // Steps through a portfolio of hundreds of pieces take longer, so there are fewer of them.
    const work = Math.max(WORK / 4, WORK * Math.min(1, 200 / size));
    const longest = size > 200 ? WORK / 2 : WORK;
    const branches = size > 100 ? 40_000 / size : BRANCHES;
    const smallest = { sale: (SMALLEST.sale * 100) / unit, purchase: (SMALLEST.purchase * 100) / unit };
    const INF = highs.infinity;
    const span = days.map((_, k) => k);
    // Money counts for as long as it stays put: until the next trading day, or for a year after the last one.
    const years = span.map((k) => (k + 1 < days.length ? (days[k + 1] - days[k]) / 365 : 1));

    /** What is left of the funds in the goal, and of those that count as the same. */
    const staying = new Set<number>();
    let always: number | undefined;
    /** One, as a variable: what is there before the first date. */
    const one = () => (always ??= m.variable(1, 1));
    /** Whether the odd rest of a holding is still there after a year, and the row that ties it to the rest of its shares. */
    const rests: { v: number; year: number; row: number }[] = [];
    // Shares sold in each year, and shares left after it: nothing, or enough to be worth keeping. What does not fill a whole share or a
    // whole block goes with the last of them.
    const selling = ({ ticker, shares, whole = false }: { ticker: string; shares: number; whole?: boolean }, may = (_: Day) => true) => {
      const single = whole || shares < 1000;
      const full = single ? 1 : Math.floor(shares / 1000);
      const block = blockOf(full);
      const all = Math.floor(full / block);
      const each = single ? price(ticker) * (shares / 1000) : price(ticker) * block;
      const sell = m.counts(days.map((on) => (may(on) ? all : 0)), each, smallest.sale);
      const left = m.counts(days.map(() => all), each, smallest.sale, true);
      if (goalGroups.has(groupOf(ticker))) for (const v of left) staying.add(v);
      for (const k of span) m.row(k ? 0 : all, [[left[k], 1], [sell[k], 1], ...(k ? [[left[k - 1], -1] as Term] : [])], k ? 0 : all);
      const count = single ? 1 : shares / 1000 / block;
      const rest = count - all;
      const stays = rest * each < 1 / unit ? [] : span.map(() => m.variable(0, 1));
      stays.forEach((v, k) => {
        m.row(-INF, [[left[k], 1], [v, -all]], 0);
        m.row(-INF, [[v, 1], [k ? stays[k - 1] : one(), -1]], 0);
        rests.push({ v, year: k, row: m.rowLower.length });
        m.row(-INF, [[left[k], 1], [v, -Math.min(all, Math.ceil(smallest.sale / each))]], INF);
      });
      if (stays.length) m.cost[stays.at(-1)!] -= SPREAD * each * rest;
      return {
        ticker, each, block, full, count, sell, left,
        /** What goes in a year and what is there after it, in blocks, times a factor. */
        gone: (k: number, factor: number): Term[] => [[sell[k], factor], ...(stays.length ? [[k ? stays[k - 1] : one(), rest * factor] as Term, [stays[k], -rest * factor] as Term] : [])],
        there: (k: number, factor: number): Term[] => [[left[k], factor], ...(stays.length ? [[stays[k], rest * factor] as Term] : [])],
      };
    };
    // Nothing is sold at a loss that is still blocked, or too early.
    const lots = input.lots.map((l) => {
      const clear = isLosing(input, l) ? clearDay(l.ticker, input.from, input.recent) : early ? 0 : longTermFrom(l.bought);
      const pieces = selling(l, (on) => on >= clear);
      return { l, gain: pieces.each - l.cost / unit / pieces.count, ...pieces };
    });
    const kept = input.retirement.map((h) => selling(h));
    // A fund that a file calls worthless cannot be bought.
    const block = Object.fromEntries(goalFunds.map((t) => [t, price(t) ? blockOf(target(t) / unit / price(t)) : 1]));
    const most = (t: string) => (price(t) ? Math.ceil(target(t) / unit / price(t) / block[t]) + 1 : 0);
    const buying = () => Object.fromEntries(goalFunds.map((t) => [t, m.counts(days.map(() => most(t)), price(t) * block[t], smallest.purchase)]));
    const buys = buying();
    const retirementBuys = buying();

    // A fund is not sold and bought back on the same date, nor is one that counts as the same. It would undo a loss, and gain nothing otherwise. The proof
    // leaves plans free to do it, through the variable that is taken away when a year's turn comes.
    const swaps: { sold: number; anyway: number; year: number }[] = [];
    const never = (year: number, sales: number[], bought: number[], most: number) => {
      const all = sum(sales, (v) => m.upper[v]);
      if (!all) return;
      const [sold, anyway] = [m.variable(0, 1), m.variable(0, all)];
      swaps.push({ sold, anyway, year });
      m.row(-INF, [...sales.map((v): Term => [v, 1]), [sold, -all], [anyway, -1]], 0);
      m.row(-INF, [...bought.map((v): Term => [v, 1]), [sold, most]], most);
    };
    for (const t of goalFunds) {
      for (const k of span) {
        const sales = (from: typeof kept) => from.filter((x) => groupOf(x.ticker) === groupOf(t)).map((x) => x.sell[k]);
        never(k, sales(lots), [buys[t][k], retirementBuys[t][k]], 2 * most(t));
        never(k, sales(kept), [retirementBuys[t][k]], most(t));
      }
    }
    // Shares bought in the last 30 days block a loss on older ones, unless they are sold by the same evening.
    for (const x of lots.filter((x) => isLosing(input, x.l))) {
      for (const k of span) {
        const fresh = lots.filter((y) => y !== x && groupOf(y.ticker) === groupOf(x.ticker) && inWashWindow(days[k], y.l.bought));
        if (m.upper[x.sell[k]]) never(k, fresh.map((y) => y.left[k]), [x.sell[k]], m.upper[x.sell[k]]);
      }
    }
    if (strict) {
      for (const [old, job] of Object.entries(input.alike).filter(([, job]) => job in input.goal)) {
        for (const k of span) never(k, kept.filter((x) => x.ticker === old).map((x) => x.sell[k]), [retirementBuys[job][k]], most(job));
      }
    }

    /** The most that could ever be carried forward. */
    const allLosses =
      1 + Math.max(0, -netOf(bases[0])) / unit + sum(lots, (x) => Math.max(0, -x.gain) * x.count);
    const netting: { gain: number; most: number; used: number; usable: number; carriedOut: number; losing: number; carrying: number }[] = [];
    /**
     * For years with short-term profit: how much of the net profit is taxed like wages, what that adds to the tax, and the rows that say so.
     * Each piece of `pieces` lies between two amounts of it.
     */
    const mixed: ({ isLow: (x: ArrayLike<number>) => boolean; short: number; more: number; taxed: number[]; netFirst: number; enough: number; orAll: number; pieces: { from: number; to: number; row: number; most: number }[] } | undefined)[] = [];
    /** Years in which a higher rate comes before a lower one. The solver counts the lower one first, so its tax is a little too low there. A last step of a few cents has no rate to speak of. */
    const bent: { gain: number; taxed: number[] }[] = [];
    let carriedIn: number | undefined;
    const cash: number[] = [];
    const retirementCash: number[] = [];
    /** For each year, the rows that keep half a cent for every share traded so far, and what must stay besides. */
    const floors: { row: number; least: number }[][] = span.map(() => []);
    for (const k of span) {
      // Each account pays for its own purchases. Money left uninvested counts as misplaced.
      const pay = (account: number[], opening: number, least: number, from: typeof kept, bought: typeof buys) => {
        account.push(m.variable(least, INF, { cost: years[k] }));
        m.row(k ? 0 : opening, [[account[k], 1], ...(k ? [[account[k - 1], -1] as Term] : []), ...from.flatMap((x) => x.gone(k, -x.each)), ...goalFunds.map((t): Term => [bought[t][k], price(t) * block[t]])], k ? 0 : opening);
        if (careful) {
          floors[k].push({ row: m.rowLower.length, least });
          const traded = [...from.map((x) => x.sell), ...goalFunds.map((t) => bought[t])];
          m.row(-INF, [[account[k], 1], ...traded.flatMap((series) => series.slice(0, k + 1).map((v): Term => [v, -0.5 / unit]))], INF);
        }
      };
      pay(cash, input.cash / unit, input.reserve / unit, lots, buys);
      pay(retirementCash, (input.retirementCash ?? 0) / unit, 0, kept, retirementBuys);

      // Gains less losses, less losses carried in, is a taxable gain, or a loss of which $3,000 a year is used.
      const base = bases[k];
      const most = mostTax(k);
      const fronts = mostShort[k] ? allowedGains(k, most) : undefined;
      const net = fronts ? fronts[0][1] : allowedGain(k, most);
      const allowed = Math.max(0, net);
      const usable = usableLoss(base) / unit;
      const steps = rateSteps(base, allowed);
      const taxed = steps.map((s) => m.variable(0, (s.to - s.from) / unit, { cost: TAX_WEIGHT * (s.rate / 1000) }));
      const gain = m.variable(0, allowed / unit);
      if (!fronts && steps.some((s, i) => i && s.to - s.from >= 100 && s.rate < steps[i - 1].rate)) bent.push({ gain, taxed });
      m.row(0, [[gain, 1], ...taxed.map((v): Term => [v, -1])], 0);
      const carriedOut = m.variable(trim[k] ? Math.max(0, -net / unit - usable) : 0, allLosses);
      const used = m.variable(Math.min(usable, Math.max(0, -net) / unit), usable);
      const losing = m.variable(0, 1);
      const carrying = m.variable(0, 1);
      m.row(-INF, [[gain, 1], [losing, allowed / unit + 1]], allowed / unit + 1);
      m.row(-INF, [[used, 1], [losing, -usable]], 0);
      m.row(-INF, [[carriedOut, 1], [carrying, -allLosses]], 0);
      m.row(0, [[used, 1], [carrying, -usable]], INF);
      // With income too low to use a loss, the rows above no longer say that a year with a loss to carry has no gain.
      if (usable * unit < LOSS_LIMIT * 100) m.row(-INF, [[carrying, 1], [losing, -1]], 0);
      netting.push({ gain, most: allowed / unit, used, usable, carriedOut, losing, carrying });
      const already = k ? 0 : netOf(base) / unit;
      const sales = lots.flatMap((x) => x.gone(k, -x.gain));
      m.row(already, [[gain, 1], [carriedOut, -1], [used, -1], ...(carriedIn === undefined ? [] : [[carriedIn, 1] as Term]), ...sales], already);
      if (fronts) {
        // The bound counts as little as possible as taxed like wages: what no loss of either kind could cancel.
        const mostNow = fronts.at(-1)![0];
        const short = m.variable(0, mostNow / unit);
        const more = m.variable(0, INF, { cost: TAX_WEIGHT });
        const cancel = lots.filter((x) => x.gain < 0 || isShort[k](x.l)).flatMap((x) => x.gone(k, -x.gain));
        m.row((before[k].short + Math.min(0, before[k].long)) / unit, [[short, 1], ...cancel, ...(carriedIn === undefined ? [] : [[carriedIn, 1] as Term])], INF);
        if (net > 0) for (const line of hull(fronts, true)) m.row(-INF, [[gain, 1], [short, -line.slope]], line.start / unit);
        const alone = withoutSales(base);
        const wages = corners((amount) => taxReturn({ ...alone, short: amount }).total - taxReturn(alone).total, 0, mostNow);
        for (const line of hull(wages, false)) m.row(line.start / unit, [[more, 1], ...taxed.map((v, i): Term => [v, steps[i].rate / 1000]), [short, -line.slope]], INF);
        // More exactly, it is all of the short-term profit less losses, or all of the net profit if that is less. Losses carried
        // into a later year may be of either kind, and only the plan's own step for that year knows which.
        const netFirst = m.variable(0, 1);
        const ofShort = lots.filter((x) => isShort[k](x.l)).flatMap((x) => x.gone(k, -x.gain));
        const enough = m.rowLower.length;
        const rest = carriedIn === undefined ? [] : [[carriedIn, 1] as Term];
        m.row(before[k].short / unit, [[short, 1], ...ofShort, ...rest, [netFirst, mostShort[k] / unit + 1]], INF);
        const orAll = m.rowLower.length;
        m.row(-allowed / unit - 1, [[short, 1], [gain, -1], [netFirst, -allowed / unit - 1]], INF);
        const pieces = fronts.slice(1).map(([to, high], i) => {
          const [from, low] = fronts[i];
          const slope = (high - low) / (to - from);
          m.row(-INF, [[gain, 1], [short, -slope]], INF);
          return { from: from / unit, to: to / unit, row: m.rowLower.length - 1, most: (low - slope * from) / unit };
        });
        /** Whether an answer counts less as taxed like wages than these rows ask for. */
        const isLow = (x: ArrayLike<number>) => {
          const left = before[k].short / unit - sum([...ofShort, ...rest], ([v, f]) => f * x[v]);
          return x[short] < Math.min(left, x[gain]) - 50 / unit;
        };
        mixed[k] = { isLow, short, more, taxed, netFirst, enough, orAll, pieces };
      }
      carriedIn = carriedOut;

      /** What does one job after this year's trades, with the sign turned around. */
      const until = span.slice(0, k + 1);
      const held = (job: string, from: typeof kept, bought: typeof buys): Term[] => [
        ...from.filter((x) => jobOf(input, x.ticker) === job).flatMap((x) => x.there(k, -x.each)),
        ...(goalFunds.includes(job) ? until.map((j): Term => [bought[job][j], -price(job) * block[job]]) : []),
      ];
      // Money above its target is in the wrong place. A jumpier holding weighs more.
      for (const job of jobs) {
        const over = m.variable(0, INF, { cost: swing(job) * years[k] });
        m.row(-target(job) / unit, [[over, 1], ...held(job, lots, buys), ...held(job, kept, retirementBuys)], INF);
      }
      // Bond interest is taxed every year in the joint account and not in a retirement account.
      const taxable = m.variable(0, INF, { cost: BOND_TAX * years[k] });
      m.row(0, [[taxable, 1], ...held(BONDS, lots, buys)], INF);
      const missing = m.variable(0, INF, { cost: BONDS_FIRST * years[k] });
      m.row(-INF, [[missing, -1], ...held(BONDS, lots, buys), ...held(BONDS, kept, retirementBuys)], -target(BONDS) / unit);
    }

    return highs.withModel(
      {
        numCols: m.cost.length,
        numRows: m.rowLower.length,
        colCost: m.cost,
        colLower: m.lower,
        colUpper: m.upper,
        rowLower: m.rowLower,
        rowUpper: m.rowUpper,
        integrality: m.kind,
        matrix: { format: "csr", numRows: m.rowLower.length, numCols: m.cost.length, starts: m.starts, indices: m.at, values: m.values },
      },
      (solver) => {
        // The solver's presolve now and then calls a possible step impossible, or gives up, so it gets a second try without it. In a very
        // large portfolio that can break down as well, so there is a third, with time to finish and a little less strict about what is whole.
        const tries = [
          { presolve: "choose", patience: 0.1, exact: 1e-9 },
          { presolve: "off", patience: size > 400 ? 0.5 : 2, exact: 1e-9 },
          { presolve: "choose", patience: 2, exact: 1e-7 },
        ];
        const run = (): Float64Array => {
          for (const { presolve, patience, exact } of tries) {
            solver.options.set({ presolve, mip_feasibility_tolerance: exact });
            try {
              let asked = 0;
              solver.run({
                [highs.constants.callbackType.mipInterrupt]: ({ data, interrupt }) => {
                  asked++;
                  const [best, bound] = [data.mip_primal_bound!, data.mip_dual_bound!];
                  // A large portfolio may stop early once the best answer so far is a good one.
                  const early = size > 100 && best - bound < GOOD * Math.abs(best) && (asked > ROUNDS || data.mip_total_lp_iterations! > work);
                  // Simplifying the model first can leave the solver searching for any answer at all, so then it soon starts again without.
                  const spent = Math.max(Number(data.mip_total_lp_iterations) / longest, Number(data.mip_node_count) / branches);
                  if (early || spent > (best < INF ? 1 : patience)) interrupt();
                },
              });
            } catch (e) {
              unlessBroken(highs, e);
              continue;
            }
            if (Number(solver.info.get("primal_solution_status")) === 2) return Float64Array.from(solver.getSolution().colValue);
          }
          throw new Error(NO_PLAN);
        };
        solver.options.set({ output_flag: false, mip_rel_gap: 1e-5, ...(size > 400 && { mip_max_nodes: 1_000 }) });

        // First with fractions of a share and trades of any size. No real plan can beat this one, so it proves the bound.
        // A year nets its gains against its losses. That yes-or-no choice is only enforced where a year needs it.
        const whole = (series: number[], block: number) => series.map((v) => Math.round(x[v]) * block);
        /** The last block to go takes what is left over with it. */
        const sold = ({ sell, left, block, full }: (typeof kept)[number]) =>
          whole(sell, block).map((n, k) => (block > 1 && n && !Math.round(x[left[k]]) ? n + (full % block) : n));
        const trades = (): Trades => ({
          lots: lots.map(sold),
          buys: goalFunds.map((t) => whole(buys[t], block[t])),
          retirementSells: kept.map(sold),
          retirementBuys: goalFunds.map((t) => whole(retirementBuys[t], block[t])),
        });
        const some = 50 / unit;
        const wrong = (x: ArrayLike<number>) =>
          netting.filter((y) => (x[y.gain] > some && x[y.used] + x[y.carriedOut] > some) || (x[y.carriedOut] > some && x[y.used] < y.usable - some));
        /** The yes-or-no choices that an answer gets wrong for lack of having to make them. */
        const wrongIn = (x: ArrayLike<number>) => [...wrong(x).flatMap((y) => [y.losing, y.carrying]), ...mixed.flatMap((y) => (y?.isLow(x) ? [y.netFirst] : []))];
        const enforced = new Set<number>();
        const enforce = (choices: number[]) => {
          for (const v of choices) solver.changeColIntegrality(v, 1);
          for (const v of choices) enforced.add(v);
        };
        let x = run();
        const loosest = solver.getObjectiveValue();
        // A sharper bound takes minutes for a large file and is hardly lower. The loosest model already allows every plan.
        const plain: Found = { trades: trades(), score: loosest * unit, bound: loosest * unit, loosest: loosest * unit };
        if (proof && size > 400) return plain;
        for (let bad = wrongIn(x); bad.some((v) => !enforced.has(v)); bad = wrongIn(x)) {
          enforce(bad);
          try {
            x = run();
          } catch (e) {
            unlessBroken(highs, e);
            // A proof is still one without the choices the solver could not settle, only less sharp.
            if (!proof) throw e;
            return plain;
          }
        }
        // Without a yes-or-no choice in it, the answer is its own bound.
        let score = enforced.size ? Math.max(loosest, Number(solver.info.get("mip_dual_bound"))) : loosest;
        bound ??= score;
        plainest ??= loosest;
        if (proof) return { trades: trades(), score: score * unit, bound: bound * unit, loosest: plainest * unit };

        /** The losses that have to be left after each year, so that no later one goes over its limit for lack of them. And a dollar for rounding. */
        const keep = span.map((k) => {
          const uses = span.slice(k + 1).map((i) => ({ all: Math.round(netting[i].usable * unit), least: Math.min(Math.round(netting[i].usable * unit), -allowedGain(i, mostTax(i))) }));
          return Math.max(0, ...uses.map(({ least }, i) => (least > 0 ? sum(uses.slice(0, i), (u) => u.all) + least + 100 : 0)));
        });

        // Then one year at a time. This year's trades become whole shares, and nothing too small, while later years stay
        // loose. Doing nothing is always possible, so every step has an answer.
        solver.options.set({ mip_abs_gap: close });
        enforce(netting.flatMap((y) => [y.losing, y.carrying]));
        for (const k of span) {
          // Doing nothing must stay possible in the years to come as well, without losses that may or may not be sold by then.
          const own = netting[k];
          const need = Math.min(-netOf(bases[k + 1] ?? withoutSales(bases[k])), keep[k]) / unit;
          if (need > 0) solver.changeColBounds(own.carriedOut, Math.max(m.lower[own.carriedOut], need), allLosses);
          const now = m.shares.filter((s) => s.year === k);
          for (const { sold, anyway } of swaps.filter((s) => s.year === k)) {
            solver.changeColIntegrality(sold, 1);
            solver.changeColBounds(anyway, 0, 0);
          }
          for (const { v, row } of rests.filter((r) => r.year === k)) {
            solver.changeColIntegrality(v, 1);
            solver.changeRowBounds(row, 0, INF);
          }
          for (const { row, least } of floors[k]) solver.changeRowBounds(row, least, INF);
          const year = netting[k];
          let loose = x;
          const last = k ? replay(input, trades())[k - 1] : undefined;
          const total = mostTax(k, last);
          const settled = isDone(last);
          const most = allowedGain(k, total, settled ? 0 : Math.min(ownShort(k), mostShort[k]));
          if (!mixed[k]) year.most = Math.min(year.most, Math.max(0, most) / unit);
          solver.changeColBounds(year.gain, 0, year.most);
          const leastUsed = Math.min(year.usable, Math.max(0, -most) / unit);
          if (settled && leastUsed) solver.changeColBounds(year.used, leastUsed, year.usable);
          const wanted = (s: (typeof now)[number]) => s.series.some((v) => loose[v] > 1e-6);
          const only = (open: typeof wanted) => {
            for (const s of now) {
              const may = open(s);
              solver.changeColIntegrality(s.v, may ? WHOLE_OR_NONE : 0);
              solver.changeColBounds(s.v, may ? s.least : 0, may ? s.most : 0);
            }
          };
          let found = Infinity;
          const step = () => {
            // First only with trades the loose answer makes in some year, which is quick. If that costs much, again from
            // there, free to keep a part of anything it would sell out.
            // That also makes doing nothing possible, for when what the loose answer sells out has to stay after all.
            // In a large portfolio the loose answer often sells some of a fund that it buys the same day, so those are free to stay from the start.
            only((s) => wanted(s) || (size > 100 && staying.has(s.v)));
            let now = Infinity;
            let answer = x;
            try {
              answer = run();
              now = solver.getObjectiveValue();
            } catch (e) {
              unlessBroken(highs, e);
            }
            if (now - score > 3 * close) {
              only((s) => s.left || wanted(s));
              if (now < Infinity) solver.setSolution({ colValue: answer });
              const wider = run();
              if (solver.getObjectiveValue() < now) [answer, now] = [wider, solver.getObjectiveValue()];
            }
            if (now < found) [x, found] = [answer, now];
            return answer;
          };
          const mix = mixed[k];
          if (!mix) step();
          else {
            const start = k ? { short: -last!.tax.carryShort, long: -last!.tax.carryLong } : before[0];
            solver.changeColIntegrality(mix.netFirst, 1);
            solver.changeRowBounds(mix.enough, start.short / unit + (k ? loose[netting[k - 1].carriedOut] : 0), INF);
            /** What some trades leave to be taxed like wages. */
            const shortIn = (x: ArrayLike<number>) => {
              const gains = (some: typeof lots) => sum(some, (l) => l.gain * sum(l.gone(k, 1), ([v, f]) => f * x[v]));
              return shortPart(start.short / unit + gains(lots.filter((l) => isShort[k](l.l))), start.long / unit + gains(lots.filter((l) => !isShort[k](l.l))));
            };
            // How much net profit fits depends on how much of it is short-term, along a line with a few corners. The loose answer says
            // which piece of it to stay on, and a better answer may lead to the next.
            const own = Math.min(ownShort(k), mostShort[k]) / unit;
            const idle = { from: 0, to: settled ? 0 : own, row: -1, most: Math.max(0, most) / unit };
            const pieceAt = (amount: number) => (settled ? idle : (mix.pieces.find((p) => amount <= p.to + 1e-9) ?? mix.pieces.at(-1) ?? idle));
            const tried = new Set<typeof idle>();
            const stay = (piece: typeof idle) => {
              tried.add(piece);
              for (const p of mix.pieces) solver.changeRowBounds(p.row, -INF, p === piece ? p.most : INF);
              solver.changeColBounds(year.gain, 0, piece === idle ? Math.min(year.most, idle.most) : year.most);
              solver.changeColBounds(mix.short, piece.from, piece.to);
              try {
                return step();
              } catch (e) {
                unlessBroken(highs, e);
              }
            };
            for (let piece = pieceAt(shortIn(loose)); !tried.has(piece) && tried.size < (size > 100 ? 1 : 3); ) {
              const answer = stay(piece);
              if (answer) piece = pieceAt(shortIn((loose = answer)));
            }
            // Leaving the year as it is always fits.
            if (found === Infinity) stay(idle);
            if (found === Infinity) throw new Error(NO_PLAN);
            // From here on the year is what its trades make of it, a hair over a line or not.
            for (const p of mix.pieces) solver.changeRowBounds(p.row, -INF, INF);
            solver.changeColBounds(mix.short, 0, INF);
            solver.changeColIntegrality(mix.netFirst, 0);
            solver.changeColBounds(mix.netFirst, Math.round(x[mix.netFirst]), Math.round(x[mix.netFirst]));
          }
          score = found;
          for (const { v } of now) {
            solver.changeColIntegrality(v, 0);
            solver.changeColBounds(v, Math.round(x[v]), Math.round(x[v]));
          }
          for (const { v } of rests.filter((r) => r.year === k)) {
            solver.changeColIntegrality(v, 0);
            solver.changeColBounds(v, Math.round(x[v]), Math.round(x[v]));
          }
          for (const { row } of floors[k]) solver.changeRowBounds(row, -INF, INF);
          // A year decided exactly at a limit may be a hair over it in floating point. The replay checks it to the cent.
          solver.changeColBounds(year.gain, 0, year.most + 1 / unit);
          if (settled && leastUsed) solver.changeColBounds(year.used, Math.max(0, leastUsed - 1 / unit), year.usable);
          if (need > 0) solver.changeColBounds(own.carriedOut, Math.max(0, need - 1 / unit), allLosses);
          solver.changeColBounds(cash[k], (input.reserve - 1) / unit, INF);
          solver.changeColBounds(retirementCash[k], -1 / unit, INF);
        }
        for (const { gain, taxed } of bent) {
          let rest = x[gain];
          for (const v of taxed) {
            const inTurn = Math.min(rest, m.upper[v]);
            score += m.cost[v] * (inTurn - x[v]);
            rest -= inTurn;
          }
        }
        // The model guesses low what short-term profits are taxed on top, so those years are counted from the returns themselves.
        const years = mixed.some(Boolean) ? replay(input, trades()) : [];
        mixed.forEach((mix, k) => {
          if (!mix) return;
          const { netShort, netLong } = years[k].tax;
          const short = shortPart(netShort, netLong);
          const alone = withoutSales(bases[k]);
          const tax = taxReturn({ ...alone, short, long: Math.max(0, netShort + netLong) - short }).total - taxReturn(alone).total;
          score += (TAX_WEIGHT * tax) / unit - TAX_WEIGHT * x[mix.more] - sum(mix.taxed, (v) => m.cost[v] * x[v]);
        });
        return { trades: trades(), score: score * unit, bound: bound * unit, loosest: plainest * unit };
      },
    );
  }
}

/** Works out every year from the share counts alone, in exact cents. */
function replay(input: PlanInput, trades: Trades): PlanYear[] {
  const worth = (ticker: string, shares: number) => worthIn(input, ticker, shares);
  /** So many whole shares, or everything when less than one share would be left. */
  const taken = (shares: number, left: number) => (shares && left - shares < 1000 ? left : shares);
  const left = input.lots.map((l) => ({ shares: l.shares, cost: l.cost }));
  const inside = input.retirement.map((h) => h.shares);
  const held = new Map<string, number>();
  const add = (t: string, shares: number) => held.set(t, (held.get(t) ?? 0) + shares);
  for (const x of [...input.lots, ...input.retirement]) add(x.ticker, x.shares);
  let cash = allCash(input);
  let carriedShort = 0;
  let carriedLong = 0;

  return tradeDays(input).map((on, k) => {
    const sold: LotSale[] = [];
    input.lots.forEach((lot, i) => {
      const shares = lot.whole && trades.lots[i][k] ? lot.shares : taken(trades.lots[i][k] * 1000, left[i].shares);
      if (!shares) return;
      const cost = shares === left[i].shares ? left[i].cost : mulDiv(lot.cost, shares, lot.shares);
      left[i] = { shares: left[i].shares - shares, cost: left[i].cost - cost };
      const value = worth(lot.ticker, shares);
      sold.push({ lot, ticker: lot.ticker, shares, value, gain: value - cost });
    });
    const goalFunds = Object.keys(input.goal);
    const buying = (rows: number[][]): Trade[] =>
      goalFunds.map((ticker, i) => ({ ticker, shares: rows[i][k] * 1000, value: worth(ticker, rows[i][k] * 1000) })).filter((t) => t.shares > 0);
    const bought = buying(trades.buys);
    const goes = input.retirement.map(({ ticker }, i): Trade => {
      const shares = taken(trades.retirementSells[i][k] * 1000, inside[i]);
      inside[i] -= shares;
      return { ticker, shares, value: worth(ticker, shares) };
    });
    const retirement = { sold: goes.filter((t) => t.shares > 0), bought: buying(trades.retirementBuys) };
    for (const t of [...sold, ...retirement.sold]) {
      add(t.ticker, -t.shares);
      cash += t.value;
    }
    for (const t of [...bought, ...retirement.bought]) {
      add(t.ticker, t.shares);
      cash -= t.value;
    }

    const year = firstYear(input) + k;
    const base = returnFor(input, year);
    const isLong = (x: LotSale) => on >= longTermFrom(x.lot.bought);
    const taxes: Return = {
      ...base,
      short: base.short + sum(sold.filter((x) => !isLong(x)), (x) => x.gain),
      long: base.long + sum(sold.filter(isLong), (x) => x.gain),
      carriedShort: k ? carriedShort : base.carriedShort,
      carriedLong: k ? carriedLong : base.carriedLong,
    };
    const tax = taxReturn(taxes);
    ({ carryShort: carriedShort, carryLong: carriedLong } = tax);
    const holdings = { ...Object.fromEntries([...held].filter(([, n]) => n > 0).map(([t, n]) => [t, worth(t, n)])), CASH: cash };
    return { year, on, sold, bought, retirement, taxes, tax, added: tax.total - taxReturn(base).total, holdings, placed: inPlace(input, holdings) };
  });
}

/**
 * The tax for moving everything on the first date: what the plan is measured against. To be fair to it, losing purchases
 * of a fund that could stay are swapped as well, because the plan uses those losses too. A loss that a recent purchase still
 * blocks on that date does not count, and neither does one in the very thing that is bought.
 */
export const allAtOnce = (input: PlanInput): number => atOnceIn(input).total - taxReturn(returnFor(input, firstYear(input))).total;

/** This year's whole tax return if everything moves at once. */
export function atOnceIn(input: PlanInput): Tax {
  const wanted = new Set(Object.keys(input.goal).map(groupOf));
  const lots = input.lots.map((l) => ({ ...l, worth: worthIn(input, l.ticker, l.shares) }));
  const leaves = lots.filter((l) => !(l.ticker in input.goal) && (!(jobOf(input, l.ticker) in input.goal) || (l.worth < l.cost && !wanted.has(groupOf(l.ticker)))));
  // One by one, because a recent purchase blocks the loss of the shares that were bought first, not a part of every loss.
  const single = leaves.flatMap((l) => (l.of ?? [l]).map((p) => ({ ...p, worth: worthIn(input, p.ticker, p.shares) })));
  const ids = new Set(single.map((l) => l.id));
  const base = returnFor(input, firstYear(input));
  const [on] = tradeDays(input);
  const { short, long } = byTerm(sell(single, on, input.recent.filter((p) => !ids.has(p.id))));
  return taxReturn({ ...base, short: base.short + short, long: base.long + long });
}
