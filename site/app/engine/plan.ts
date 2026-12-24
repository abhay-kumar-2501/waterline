/**
 * Changing a whole portfolio over several tax years.
 *
 * The solver picks whole shares to sell and buy each year so that money leaves the wrong places as early as
 * possible, while the tax on each year's sales stays within a limit. Its answer is then replayed through the
 * full tax return, year by year, and only those exact figures are shown.
 */
import type { Highs, VariableType } from "highs";
import { day, longTermFrom, tradingDayFrom, WASH_DAYS, yearOf, type Day } from "./dates.ts";
import { mulDiv, sum } from "./exact.ts";
import { clearDay, type Lot, type Purchase } from "./lots.ts";
import { jobFund } from "../data/names.ts";
import { DATES, isPriced, isStock, priceToday, TICKERS, worthOn } from "./market.ts";
import { groupOf } from "./same.ts";
import { taxReturn, type Return, type Tax } from "./tax.ts";

export interface PlanInput {
  /** Purchases in accounts that are taxed. One marked `whole` stands for many small ones, and is sold at once or not at all. */
  lots: readonly (Lot & { whole?: boolean; parts?: number })[];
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
  const byJob = new Map<string, number>();
  for (const [t, v] of Object.entries(holdings)) byJob.set(jobOf(input, t), (byJob.get(jobOf(input, t)) ?? 0) + v);
  const misplaced = sum([...byJob], ([t, v]) => Math.max(0, v - (t === "CASH" ? input.reserve : mulDiv(invested, input.goal[t] ?? 0, 1000))));
  return 1 - misplaced / invested;
}

/** Everything is where it should be, give or take a few whole shares. */
export const isDone = (y?: PlanYear): boolean => y !== undefined && y.placed > 0.999;

/** The return for one year of the plan, before its sales. */
export const returnFor = (input: PlanInput, year: number): Return => {
  const first = year === yearOf(input.from);
  return {
    ...input.year,
    wages: year > input.lastWages ? input.pension : input.year.wages,
    ...(first ? {} : { short: 0, long: 0, carriedShort: 0, carriedLong: 0 }),
  };
};

/** Tax added by a long-term gain on top of the year's other income. */
const taxOn = (base: Return, gain: number): number => {
  const without = { ...base, short: 0, long: 0, carriedShort: 0, carriedLong: 0 };
  return taxReturn({ ...without, long: gain }).total - taxReturn(without).total;
};

/** What a year already owes on profit taken before the plan's own sales. */
const owedAnyway = (base: Return): number => taxReturn(base).total - taxReturn({ ...base, short: 0, long: 0, carriedShort: 0, carriedLong: 0 }).total;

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

/** Where the rate on one more dollar of long-term gain changes, up to `most` cents. Rates in thousandths. */
export function rateSteps(base: Return, most: number): { from: number; to: number; rate: number }[] {
  const steps: { from: number; to: number; rate: number }[] = [];
  let before = 0;
  for (let from = 0; from < most; ) {
    const to = Math.min(most, from + 200_000);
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
  const clear = losing.map((t) => clearDay(t, input.from, input.recent)).filter((d) => yearOf(d) === yearOf(input.from));
  const first = Math.max(tradingDayFrom(input.from), ...clear);
  const years = input.finish - yearOf(input.from);
  return [first, ...Array.from({ length: years }, (_, i) => tradingDayFrom(Math.max(day(`${yearOf(input.from) + i + 1}-01-02`), first + WASH_DAYS + 1)))];
}

/** Smaller trades than this, in dollars, are not worth placing. A small sale must still be able to pay for a purchase. */
const SMALLEST = { sale: 2_500, purchase: 1_000 };
/** How far any one step may go, in the solver's own small steps. Seconds would stop a slow computer at a different answer than a fast one. */
const WORK = 8_000;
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
/** Each step may stop this close to its own best answer, in dollars misplaced for a year. */
const CLOSE = 100;

/** Very large holdings are traded ten, a hundred or more shares at a time, because the solver only counts to 100,000. */
const blockOf = (shares: number): number => 10 ** Math.max(0, Math.ceil(Math.log10(shares / 90_000)));

type Term = [variable: number, factor: number];

/** Rows and columns for the solver. Money is in dollars here; exact cents come back in the replay. */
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

/** The best trades the solver can find, and how far from perfect they could be. */
export function findPlan(highs: Highs, input: PlanInput): { trades: Trades; within: number } {
  const days = tradeDays(input);
  const price = (t: string) => {
    const known = input.prices?.[t];
    return known ? (known.worth * 10) / known.shares : priceToday(t) / 100;
  };
  const bases = days.map((_, k) => returnFor(input, yearOf(input.from) + k));

  const invested = investedIn(input);
  const target = (t: string) => mulDiv(invested, input.goal[t] ?? 0, 1000);
  const goalFunds = Object.keys(input.goal);
  const jobs = [...new Set([...[...input.lots, ...input.retirement].map((x) => jobOf(input, x.ticker)), ...goalFunds])];

  let attempt = 0;
  /** Trims the allowed gain if rounding to cents ever puts a year over its limit. */
  const trim = days.map(() => 0);
  /** Rules out swapping an old fund for a new one with the same job inside a retirement account, where a loss is worth nothing. Few plans need telling. */
  let strict = false;
  for (;;) {
    const found = solve();
    const years = replay(input, found.trades);
    if (!strict && years.some(({ retirement: { sold, bought } }) => sold.some((s) => bought.some((b) => jobOf(input, s.ticker) === b.ticker)))) {
      strict = true;
      continue;
    }
    const over = years.findIndex((y, k) => y.added > limitAfter(years[k - 1]));
    if (over < 0 || attempt++ > 12) return found;
    // Parts of a share go with the last whole one, and the solver does not see them. A profit is taxed at 15% or more there.
    trim[over] += Math.max(100, 8 * (years[over].added - limitAfter(years[over - 1])));
  }

  /** Once everything is in place, small corrections are only worth making when they cost no tax. */
  function limitAfter(before?: PlanYear): number {
    return isDone(before) ? 0 : input.limit;
  }

  /** The most profit that may be left after losses in one year, to the cent. */
  function allowedGain(k: number, limit: number): number {
    return Math.max(0, gainWithin(bases[k], limit + owedAnyway(bases[k]), 2_000_000_00) - trim[k]);
  }

  function solve(): { trades: Trades; within: number } {
    const m = new Model();
    const INF = highs.infinity;
    const span = days.map((_, k) => k);
    // Money counts for as long as it stays put: until the next trading day, or for a year after the last one.
    const years = span.map((k) => (k + 1 < days.length ? (days[k + 1] - days[k]) / 365 : 1));

    // Shares sold in each year, and shares left after it: nothing, or enough to be worth keeping.
    const selling = ({ ticker, shares, whole = false }: { ticker: string; shares: number; whole?: boolean }, may = (_: Day) => true) => {
      const full = whole ? 1 : Math.floor(shares / 1000);
      const block = blockOf(full);
      const all = Math.floor(full / block);
      const each = whole ? price(ticker) * (shares / 1000) : price(ticker) * block;
      const sell = m.counts(days.map((on) => (may(on) ? all : 0)), each, SMALLEST.sale);
      const left = m.counts(days.map(() => all), each, SMALLEST.sale, true);
      for (const k of span) m.row(k ? 0 : all, [[left[k], 1], [sell[k], 1], ...(k ? [[left[k - 1], -1] as Term] : [])], k ? 0 : all);
      return { ticker, each, block, full, sell, left };
    };
    // Nothing is sold at a short-term gain, or at a loss that is still blocked.
    const lots = input.lots.map((l) => {
      const clear = isLosing(input, l) ? clearDay(l.ticker, input.from, input.recent) : longTermFrom(l.bought);
      const pieces = selling(l, (on) => on >= clear);
      const count = l.whole ? 1 : l.shares / 1000 / pieces.block;
      return { l, count, gain: pieces.each - l.cost / 100 / count, ...pieces };
    });
    const kept = input.retirement.map((h) => selling(h));
    const block = Object.fromEntries(goalFunds.map((t) => [t, blockOf(target(t) / 100 / price(t))]));
    const most = (t: string) => Math.ceil(target(t) / 100 / price(t) / block[t]) + 1;
    const buying = () => Object.fromEntries(goalFunds.map((t) => [t, m.counts(days.map(() => most(t)), price(t) * block[t], SMALLEST.purchase)]));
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
    if (strict) {
      for (const [old, job] of Object.entries(input.alike).filter(([, job]) => job in input.goal)) {
        for (const k of span) never(k, kept.filter((x) => x.ticker === old).map((x) => x.sell[k]), [retirementBuys[job][k]], most(job));
      }
    }

    /** The most that could ever be carried forward. */
    const allLosses =
      1 + (input.year.carriedShort + input.year.carriedLong + Math.max(0, -input.year.short - input.year.long)) / 100 + sum(lots, (x) => Math.max(0, -x.gain) * x.count);
    const netting: { gain: number; most: number; used: number; carriedOut: number; losing: number; carrying: number }[] = [];
    let carriedIn: number | undefined;
    const cash: number[] = [];
    const retirementCash: number[] = [];
    for (const k of span) {
      // Each account pays for its own purchases. Money left uninvested counts as misplaced.
      const pay = (account: number[], opening: number, least: number, sales: Term[], bought: typeof buys) => {
        account.push(m.variable(least, INF, { cost: years[k] }));
        m.row(k ? 0 : opening, [[account[k], 1], ...(k ? [[account[k - 1], -1] as Term] : []), ...sales, ...goalFunds.map((t): Term => [bought[t][k], price(t) * block[t]])], k ? 0 : opening);
      };
      pay(cash, input.cash / 100, input.reserve / 100, lots.map((x) => [x.sell[k], -x.each]), buys);
      pay(retirementCash, (input.retirementCash ?? 0) / 100, 0, kept.map((x) => [x.sell[k], -x.each]), retirementBuys);

      // Gains less losses, less losses carried in, is a taxable gain, or a loss of which $3,000 a year is used.
      const base = bases[k];
      const allowed = allowedGain(k, input.limit);
      const steps = rateSteps(base, allowed);
      const taxed = steps.map((s) => m.variable(0, (s.to - s.from) / 100, { cost: TAX_WEIGHT * (s.rate / 1000) }));
      const gain = m.variable(0, allowed / 100);
      m.row(0, [[gain, 1], ...taxed.map((v): Term => [v, -1])], 0);
      const carriedOut = m.variable(0, allLosses);
      const used = m.variable(0, 3000);
      const losing = m.variable(0, 1);
      const carrying = m.variable(0, 1);
      m.row(-INF, [[gain, 1], [losing, allowed / 100 + 1]], allowed / 100 + 1);
      m.row(-INF, [[used, 1], [losing, -3000]], 0);
      m.row(-INF, [[carriedOut, 1], [carrying, -allLosses]], 0);
      m.row(0, [[used, 1], [carrying, -3000]], INF);
      netting.push({ gain, most: allowed / 100, used, carriedOut, losing, carrying });
      const already = (base.short + base.long - base.carriedShort - base.carriedLong) / 100;
      const sales = lots.map((x): Term => [x.sell[k], -x.gain]);
      m.row(already, [[gain, 1], [carriedOut, -1], [used, -1], ...(carriedIn === undefined ? [] : [[carriedIn, 1] as Term]), ...sales], already);
      carriedIn = carriedOut;

      /** What does one job after this year's trades, with the sign turned around. */
      const until = span.slice(0, k + 1);
      const held = (job: string, from: typeof kept, bought: typeof buys): Term[] => [
        ...from.filter((x) => jobOf(input, x.ticker) === job).map((x): Term => [x.left[k], -x.each]),
        ...(goalFunds.includes(job) ? until.map((j): Term => [bought[job][j], -price(job) * block[job]]) : []),
      ];
      // Money above its target is in the wrong place. A jumpier holding weighs more.
      for (const job of jobs) {
        const over = m.variable(0, INF, { cost: swing(job) * years[k] });
        m.row(-target(job) / 100, [[over, 1], ...held(job, lots, buys), ...held(job, kept, retirementBuys)], INF);
      }
      // Bond interest is taxed every year in the joint account and not in a retirement account.
      const taxable = m.variable(0, INF, { cost: BOND_TAX * years[k] });
      m.row(0, [[taxable, 1], ...held(BONDS, lots, buys)], INF);
      const missing = m.variable(0, INF, { cost: BONDS_FIRST * years[k] });
      m.row(-INF, [[missing, -1], ...held(BONDS, lots, buys), ...held(BONDS, kept, retirementBuys)], -target(BONDS) / 100);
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
        // The solver's presolve now and then calls a possible step impossible, or gives up, so it gets a second try without it.
        const run = (): Float64Array => {
          for (const presolve of ["choose", "off"]) {
            solver.options.set({ presolve });
            try {
              solver.run({
                [highs.constants.callbackType.mipInterrupt]: ({ data, interrupt }) => {
                  if (data.mip_total_lp_iterations! > WORK && data.mip_primal_bound! < INF) interrupt();
                },
              });
            } catch (e) {
              if (presolve === "off") throw e;
              continue;
            }
            if (Number(solver.info.get("primal_solution_status")) === 2) return Float64Array.from(solver.getSolution().colValue);
          }
          throw new Error("No plan was found.");
        };
        solver.options.set({ output_flag: false, mip_rel_gap: 1e-5, mip_feasibility_tolerance: 1e-9 });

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
        const wrong = (x: ArrayLike<number>) =>
          netting.filter((y) => (x[y.gain] > 0.5 && x[y.used] + x[y.carriedOut] > 0.5) || (x[y.carriedOut] > 0.5 && x[y.used] < 2999.5));
        let choices = false;
        const enforce = (list: typeof netting) => {
          for (const y of list) for (const v of [y.losing, y.carrying]) solver.changeColIntegrality(v, 1);
          choices = true;
        };
        let x = run();
        for (let bad = wrong(x); bad.length; bad = wrong(x)) {
          enforce(bad);
          x = run();
        }
        // Without a yes-or-no choice in it, the answer is its own bound.
        let score = choices ? Number(solver.info.get("mip_dual_bound")) : solver.getObjectiveValue();
        const bound = score;

        // Then one year at a time. This year's trades become whole shares, and nothing too small, while later years stay
        // loose. Doing nothing is always possible, so every step has an answer.
        solver.options.set({ mip_abs_gap: CLOSE });
        enforce(netting);
        for (const k of span) {
          const now = m.shares.filter((s) => s.year === k);
          for (const { sold, anyway } of swaps.filter((s) => s.year === k)) {
            solver.changeColIntegrality(sold, 1);
            solver.changeColBounds(anyway, 0, 0);
          }
          const year = netting[k];
          if (k) year.most = Math.min(year.most, allowedGain(k, limitAfter(replay(input, trades())[k - 1])) / 100);
          solver.changeColBounds(year.gain, 0, year.most);
          const loose = x;
          const wanted = (s: (typeof now)[number]) => s.series.some((v) => loose[v] > 1e-6);
          const only = (open: typeof wanted) => {
            for (const s of now) {
              const may = open(s);
              solver.changeColIntegrality(s.v, may ? WHOLE_OR_NONE : 0);
              solver.changeColBounds(s.v, may ? s.least : 0, may ? s.most : 0);
            }
          };
          // First only with trades the loose answer makes in some year, which is quick. If that costs much, again from
          // there, free to keep a part of anything it would sell out.
          only(wanted);
          x = run();
          let found = solver.getObjectiveValue();
          if (found - score > 3 * CLOSE) {
            only((s) => s.left || wanted(s));
            solver.setSolution({ colValue: x });
            const wider = run();
            if (solver.getObjectiveValue() < found) [x, found] = [wider, solver.getObjectiveValue()];
          }
          score = found;
          for (const { v } of now) {
            solver.changeColIntegrality(v, 0);
            solver.changeColBounds(v, Math.round(x[v]), Math.round(x[v]));
          }
          // A year decided exactly at a limit may be a hair over it in floating point. The replay checks it to the cent.
          solver.changeColBounds(year.gain, 0, year.most + 0.01);
          solver.changeColBounds(cash[k], input.reserve / 100 - 0.01, INF);
          solver.changeColBounds(retirementCash[k], -0.01, INF);
        }
        return { within: Math.max(0, Math.ceil((score - bound) * 100)), trades: trades() };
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

    const year = yearOf(input.from) + k;
    const base = returnFor(input, year);
    const isLong = (x: LotSale) => on >= longTermFrom(x.lot.bought);
    const taxes: Return = {
      ...base,
      short: base.short + sum(sold.filter((x) => !isLong(x)), (x) => x.gain),
      long: base.long + sum(sold.filter(isLong), (x) => x.gain),
      carriedShort: base.carriedShort + carriedShort,
      carriedLong: base.carriedLong + carriedLong,
    };
    const tax = taxReturn(taxes);
    ({ carryShort: carriedShort, carryLong: carriedLong } = tax);
    const holdings = { ...Object.fromEntries([...held].filter(([, n]) => n > 0).map(([t, n]) => [t, worth(t, n)])), CASH: cash };
    return { year, on, sold, bought, retirement, taxes, tax, added: tax.total - taxReturn(base).total, holdings, placed: inPlace(input, holdings) };
  });
}

/**
 * The tax for moving everything on the first date: what the plan is measured against. To be fair to it, losing purchases
 * of a fund that could stay are swapped as well, because the plan uses those losses too.
 */
export const allAtOnce = (input: PlanInput): number => atOnceIn(input).total - taxReturn(returnFor(input, yearOf(input.from))).total;

/** This year's whole tax return if everything moves at once. */
export function atOnceIn(input: PlanInput): Tax {
  const gainOf = (l: Lot) => worthIn(input, l.ticker, l.shares) - l.cost;
  const sold = input.lots.filter((l) => !(l.ticker in input.goal) && (!(jobOf(input, l.ticker) in input.goal) || gainOf(l) < 0));
  const base = returnFor(input, yearOf(input.from));
  const [on] = tradeDays(input);
  const short = sum(sold.filter((l) => on < longTermFrom(l.bought)), gainOf);
  return taxReturn({ ...base, short: base.short + short, long: base.long + sum(sold, gainOf) - short });
}
