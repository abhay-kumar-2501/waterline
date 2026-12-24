/**
 * One client of the tool: a portfolio, a tax return and nothing that says whose they are. The example, the sample
 * clients and a brokerage file all become one of these, so every page of the tool works the same way for each.
 */
import { groupBy, isEqual, sortBy } from "es-toolkit";
import { CASH_SINCE, GOAL, planFor, RESERVE, RETIREMENT, YEAR } from "../data/example.ts";
import { JOBS, jobFund } from "../data/names.ts";
import type { SampleClient } from "../data/samples.ts";
import { retirementOf } from "../data/samples.ts";
import { day, longTermFrom, tradingDayFrom, tradingDayTo, yearOf, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { FIRST, LAST } from "../engine/library.ts";
import { worthOf, type Lot, type Purchase } from "../engine/lots.ts";
import { DATES, DAYS, TODAY } from "../engine/market.ts";
import { allAtOnce, gainWithin, returnFor, tradeDays, type Move, type PlanInput } from "../engine/plan.ts";
import { groupOf } from "../engine/same.ts";
import type { Return } from "../engine/tax.ts";
import { findingsOf, type Findings } from "../privacy/findings.ts";
import type { Statement } from "../privacy/statement-file.ts";

/** Shares are in millionths here, as in a file. */
export const SHARE = 1_000_000;

export interface Client {
  id: string;
  name: string;
  from: "example" | "sample" | "file";
  /** Purchases in accounts that are taxed, each with what it is worth. */
  lots: readonly Lot[];
  /** Everything in retirement accounts, one entry for each holding. */
  retirement: readonly { ticker: string; shares: number; worth: number }[];
  recent: readonly Purchase[];
  cash: number;
  retirementCash: number;
  /** What the account pays on cash, in hundredths of a percent a year. */
  rate: number;
  /** The day the prices are from. */
  asOf: Day;
  year: Return;
  /** Only for a file: what was found in it, and what it leaves open. */
  file?: { statement: Statement; findings: Findings };
}

/** What an advisor decides or knows about a client, and can change on the tool's pages. */
export interface Work {
  year: Return;
  /** The day of the sale, and the losing purchases ticked for it. */
  on: Day;
  ticked: readonly string[];
  cash: { amount: number; since: number; rate: number };
  /** The mix to reach, in thousandths, under the names in `JOBS`. */
  goal: Readonly<Record<string, number>>;
  reserve: number;
  move: Move;
}

const inMillionths = <T extends { shares: number }>(x: T): T => ({ ...x, shares: x.shares * 1000 });

export function fromSample(h: SampleClient, index: number): Client {
  const inside = h.known ? RETIREMENT : retirementOf(h, index);
  return {
    id: h.code,
    name: h.known ? "The example portfolio" : `Client ${h.code}`,
    from: h.known ? "example" : "sample",
    lots: h.lots.map((l) => ({ ...inMillionths(l), worth: worthOf(l) })),
    retirement: inside.map((r) => ({ ...inMillionths(r), worth: worthOf(r) })),
    recent: h.recent.map(inMillionths),
    cash: h.cash,
    retirementCash: 0,
    rate: h.rate,
    asOf: TODAY,
    year: h.year,
  };
}

/** A file says nothing about income, so it starts from round numbers. */
export const ROUND: Return = { ...YEAR, wages: 120_000_00, long: 0, interest: 0, dividends: 0, qualified: 0 };

/** Today, by the clock of the computer. */
export const now = (): Day => Math.floor(Date.now() / 86_400_000);

export function fromFile(statement: Statement, id: string, name: string): Client {
  const findings = findingsOf(statement);
  const inside = statement.holdings.filter((h) => statement.accounts[h.account].kind === "retirement" && h.worth !== null);
  return {
    id,
    name,
    from: "file",
    lots: findings.lots,
    retirement: Object.values(groupBy(inside, (h) => h.symbol)).map((all) => ({ ticker: all[0].symbol, shares: sum(all, (h) => h.shares), worth: sum(all, (h) => h.worth!) })),
    recent: findings.bought,
    cash: findings.cash,
    retirementCash: sum(statement.accounts.filter((a) => a.kind === "retirement"), (a) => a.cash),
    rate: 1,
    asOf: Math.max(statement.asOf ?? now(), findings.newest),
    year: ROUND,
    file: { statement, findings },
  };
}

/** Purchases worth less than they cost, the largest loss first. */
export const losing = (c: Client): Lot[] => sortBy(c.lots.filter((l) => worthOf(l) < l.cost), [(l) => worthOf(l) - l.cost]);
export const invested = (c: Client): number => sum(c.lots, worthOf) + sum(c.retirement, (r) => r.worth);
export const total = (c: Client): number => invested(c) + c.cash + c.retirementCash;
/** Every holding in every account, by value. */
export const holdingsOf = (c: Client): { ticker: string; value: number }[] =>
  sortBy(
    Object.entries(groupBy([...c.lots.map((l) => ({ ticker: l.ticker, value: worthOf(l) })), ...c.retirement.map((r) => ({ ticker: r.ticker, value: r.worth }))], (h) => h.ticker)).map(([ticker, all]) => ({ ticker, value: sum(all, (h) => h.value) })),
    [(h) => -h.value],
  );

/** The days on which a sale still counts for the client's tax year. */
export const saleDays = (c: Client): readonly [Day, Day] => {
  const first = tradingDayFrom(c.asOf);
  return [first, Math.max(first, tradingDayTo(day(`${yearOf(first)}-12-31`)))];
};

/** The plan runs for up to five years after the year of its first date. */
export const planYears = (c: Client): readonly [number, number] => {
  const first = yearOf(saleDays(c)[0]);
  return [first, first + (LAST - FIRST)];
};

export function startFor(c: Client): Work {
  const [first, last] = planYears(c);
  const work: Work = {
    year: c.year,
    on: saleDays(c)[0],
    ticked: losing(c).map((l) => l.id),
    cash: { amount: Math.max(0, c.cash), since: c.from === "example" ? DATES.indexOf(CASH_SINCE) : DAYS.length - 5, rate: c.rate },
    goal: GOAL,
    reserve: c.from === "example" ? RESERVE : Math.max(0, Math.min(c.cash, Math.round((total(c) * 0.01) / 1_000_00) * 1_000_00)),
    move: { finish: first + 3, limit: 15_000_00, lastWages: c.from === "example" ? first + 1 : last, pension: 50_000_00 },
  };
  if (c.from === "example" || !c.lots.length) return work;
  // A quarter of what moving at once would cost is a limit that makes the years matter.
  const limit = Math.max(1, Math.round(allAtOnce(planInput(c, work)) / 4 / 1_000_00)) * 1_000_00;
  return { ...work, move: { ...work.move, limit } };
}

/** Purchases worth less than this, in cents, are not planned one by one. */
const SMALL = 2_500_00;

/** What the planner needs. It counts in thousandths of a share, and buys whole ones. */
export function planInput(c: Client, { goal, reserve, year, move, cash }: Work): PlanInput {
  if (c.from !== "file") {
    const whole = <T extends { shares: number }>(x: T): T => ({ ...x, shares: x.shares / 1000 });
    const input: PlanInput = {
      lots: c.lots.map(({ worth, ...l }) => whole(l)),
      retirement: c.retirement.map(({ worth, ...r }) => whole(r)),
      cash: cash.amount,
      reserve: Math.min(reserve, cash.amount),
      year,
      recent: c.recent.map(whole),
      ...goalFor(c, goal),
      from: saleDays(c)[0],
      ...move,
    };
    // The example is asked exactly as the website asks it, so that both show the same plan.
    if (c.from === "example") return { ...planFor(move, year), cash: input.cash, reserve: input.reserve, ...(isEqual(goal, GOAL) ? {} : goalFor(c, goal)) };
    return { ...input, lots: together(input) };
  }
  const round = (shares: number) => Math.round(shares / 1000);
  const lots = c.lots.map(({ worth, ...l }) => ({ ...l, shares: round(l.shares) })).filter((l) => l.shares > 0);
  const retirement = c.retirement.map((r) => ({ ticker: r.ticker, shares: round(r.shares) })).filter((r) => r.shares > 0);
  const held = groupBy([...c.lots.map((l) => ({ ticker: l.ticker, shares: round(l.shares), worth: worthOf(l) })), ...c.retirement.map((r) => ({ ...r, shares: round(r.shares) }))].filter((h) => h.shares > 0), (h) => h.ticker);
  const input: PlanInput = {
    lots,
    prices: Object.fromEntries(Object.entries(held).map(([t, all]) => [t, { worth: sum(all, (h) => h.worth), shares: sum(all, (h) => h.shares) }])),
    retirement,
    cash: cash.amount,
    reserve: Math.min(reserve, cash.amount),
    retirementCash: c.retirementCash,
    year,
    recent: c.recent.map((p) => ({ ...p, shares: round(p.shares) })),
    ...goalFor(c, goal),
    from: saleDays(c)[0],
    ...move,
  };
  return { ...input, lots: together(input) };
}

/**
 * The goal in funds. Money for stocks goes into the fund the client already has the most of for that job, if it is worth
 * anything, so that nothing is sold to buy its twin. Money for bonds always goes into the broader fund, so that an old one can be sold at a loss.
 */
function goalFor(c: Client, goal: Work["goal"]): Pick<PlanInput, "goal" | "alike"> {
  const held = holdingsOf(c);
  const fund = (job: string) => (job === "IUSB" ? job : (held.find((h) => h.value > 0 && jobFund(h.ticker) === job)?.ticker ?? job));
  const wanted = Object.entries(goal).filter(([, part]) => part > 0).map(([job, part]) => [fund(job), part] as const);
  const funds = new Map(wanted.map(([f]) => [jobFund(f)!, f]));
  const alike = held.flatMap(({ ticker }) => {
    const to = funds.get(jobFund(ticker) ?? "");
    return to && to !== ticker ? [[ticker, to] as const] : [];
  });
  return { goal: Object.fromEntries(wanted), alike: Object.fromEntries(alike) };
}

/** What a purchase is worth to the planner. */
export const worthIn = ({ prices }: PlanInput, l: Lot): number => (prices?.[l.ticker] ? (l.shares * prices[l.ticker].worth) / prices[l.ticker].shares : worthOf(l));

/** The planner weighs about this many purchases at most, so that an answer takes seconds. */
const PIECES = 70;

/**
 * Reinvested dividends leave many tiny purchases. Those that are taxed alike on every date of the plan are put together, oldest first,
 * into pieces that are sold at once or not at all. With a great many purchases, larger ones are put together too.
 */
function together(input: PlanInput): PlanInput["lots"] {
  const days = tradeDays(input);
  const all = input.lots.map((l) => {
    const worth = worthIn(input, l);
    return { l, worth, key: [l.ticker, worth < l.cost, ...days.map((on) => on >= longTermFrom(l.bought))].join(" ") };
  });
  type Piece = typeof all;
  const pieces = (small: number): { alone: Piece; groups: [key: string, Piece][] } => ({
    alone: all.filter((x) => x.worth >= small),
    groups: Object.entries(groupBy(all.filter((x) => x.worth < small), (x) => x.key)).flatMap(([key, group]) => {
      const total = sum(group, (x) => x.worth) || 1;
      const count = Math.max(1, Math.floor(total / small));
      let sofar = 0;
      const cut = groupBy(sortBy(group, [(x) => x.l.bought]), (x) => {
        const piece = Math.min(count - 1, Math.floor((sofar / total) * count));
        sofar += x.worth;
        return piece;
      });
      return Object.entries(cut).map(([i, piece]): [string, Piece] => [`${key} ${i}`, piece]);
    }),
  });
  let small = SMALL;
  let found = pieces(small);
  const largest = Math.max(0, ...all.map((x) => x.worth));
  while (found.alone.length + found.groups.length > PIECES && small <= largest * PIECES) found = pieces((small *= 1.5));

  // A group is sold whole, so one with more profit than a year has room for would never go. Its largest purchases are planned on
  // their own instead, where a part can be sold, until the rest fits easily.
  const room = Math.max(...days.map((on) => gainWithin(returnFor(input, yearOf(on)), input.limit))) / 3;
  const { alone } = found;
  const groups = found.groups.flatMap(([key, group]): typeof found.groups => {
    const rest = sortBy(group, [(x) => x.worth]);
    while (rest.length && alone.length < 2 * PIECES && sum(rest, (x) => x.worth - x.l.cost) > room) alone.push(rest.pop()!);
    return rest.length ? [[key, rest]] : [];
  });
  return [
    // Only whole shares can be sold in part, so less than one of something expensive goes as it is.
    ...alone.map(({ l }) => (l.shares < 1000 ? { ...l, whole: true } : l)),
    ...groups.map(([key, piece]) => ({
      id: `small ${key}`,
      ticker: piece[0].l.ticker,
      bought: Math.max(...piece.map((x) => x.l.bought)),
      shares: sum(piece, (x) => x.l.shares),
      cost: sum(piece, (x) => x.l.cost),
      whole: true,
      parts: piece.length,
      of: piece.map((x) => x.l),
    })),
  ];
}

/** Whether a file leaves open that the same thing was bought within 30 days of a sale. */
export const isUnsure = (c: Client, ticker: string, on: Day): boolean => c.file?.findings.unsure(ticker, on) ?? false;
export const isUndated = (c: Client, id: string): boolean => c.file?.findings.undated.has(id) ?? false;
/** Holdings that already do one of the goal's jobs under another name. */
export const twins = (c: Client): string[] => holdingsOf(c).map((h) => h.ticker).filter((t) => jobFund(t) !== undefined && !(t in JOBS) && groupOf(t) !== t);
