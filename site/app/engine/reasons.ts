/**
 * Why a plan does what it does on each of its dates. Every sentence comes from the plan itself, so that it stays true
 * whatever the reader chooses.
 */
import { capital, count, dollars, inText, list, longDate, percent } from "../format.ts";
import { sum } from "./exact.ts";
import { tradingDayFrom } from "./dates.ts";
import { clearDay, type Lot } from "./lots.ts";
import { DATES, nameOf } from "./market.ts";
import { groupOf } from "./same.ts";
import { LAW, MEDICARE } from "./law.ts";
import { atOnceIn, BONDS, gainWithin, holdingsNow, investedIn, isDone, jobOf, returnFor, swing, worthIn, type Plan, type PlanInput, type PlanYear } from "./plan.ts";
import { taxReturn } from "./tax.ts";

/** The first date after which everything is in place, if the plan gets that far. */
export const doneBy = (plan: Plan): PlanYear | undefined => plan.years.find(isDone);

/** Amounts smaller than these, in cents, are not worth a sentence. */
const WORTH_SAYING = 10_000_00;
const SOME = 1_000_00;
/** Everything that is not shares in companies. */
const STEADY = ["SPAB", "IUSB", "SPTL", "CASH"];

const profitOf = (y: PlanYear) => sum(y.sold, (s) => Math.max(0, s.gain));
const lossesOf = (y: PlanYear) => sum(y.sold, (s) => Math.max(0, -s.gain));
const worth = (input: PlanInput, l: Lot) => worthIn(input, l.ticker, l.shares);
const moves = (y: PlanYear) => y.sold.length + y.bought.length + y.retirement.sold.length + y.retirement.bought.length > 0;

/** Why several small steps cost less tax than one big one, for the income the reader has chosen. */
export function whyWait(input: PlanInput): string {
  const climbs = `Waiting saves tax, because the rate on a profit climbs with the year's income: 0%, then 15%, then 20%, and another 3.8% once income passes ${dollars(LAW[input.year.status].surtaxFrom * 100)}. Selling a little each year keeps more of the profit in the lower rates.`;
  const free = input.year.wages > input.pension && input.lastWages < input.finish ? gainWithin(returnFor(input, input.lastWages + 1), 0) : 0;
  return free >= SOME ? `${climbs} And once the wages stop, the first ${dollars(free)} of profit in a year is taxed at 0%.` : climbs;
}

/** A reason for what happens on a date, and what it is about. */
export interface Reason {
  about: string;
  text: string;
}
/** Why a date looks the way it does: the day itself, its tax, which winners go first, the bond fund sold at a loss, and the retirement accounts. */
export function reasons(input: PlanInput, plan: Plan, i: number): Reason[] | string {
  const y = plan.years[i];
  if (!moves(y)) return isDone(y) ? "Everything is already in place, so there is nothing left to do." : `Nothing more can move this year without going over the limit of ${dollars(input.limit)}.`;
  if (isDone(plan.years[i - 1])) return "Everything is already in place. These few trades only even out small differences, at no cost in tax.";
  const all = [
    { about: "The day", said: dayOf(input, plan, i) },
    { about: "Tax", said: taxOf(input, plan, i) },
    { about: "Winners", said: i ? [] : orderOf(input, y) },
    { about: "Bonds", said: i ? [] : bondsOf(input, y) },
    { about: "Retirement accounts", said: insideOf(plan, i) },
  ].filter((r) => r.said.length);
  if (isDone(y)) all.at(-1)!.said.push("After this date everything is in place.");
  return all.map(({ about, said }) => ({ about, text: said.join(" ") }));
}

/** Why this day and no other, when there is something to say about it. */
function dayOf(input: PlanInput, plan: Plan, i: number): string[] {
  const y = plan.years[i];
  if (i) {
    const gap = y.on - plan.years[i - 1].on;
    return gap < 120 ? [`A new year brings a new limit, so this step comes only ${count(Math.round(gap / 7))} weeks after the first.`] : [];
  }
  if (y.on <= tradingDayFrom(input.from)) return [];
  const last = [...new Set(input.lots.filter((l) => worth(input, l) < l.cost).map((l) => l.ticker))].filter((t) => clearDay(t, input.from, input.recent) === y.on);
  return last.length ? [`This is the first day on which all of the losses count, because by then the last purchase of ${list(last.map((t) => inText(nameOf(t))))} is more than 30 days old.`] : [];
}

/** What is sold in the ordinary account, what that does to the year's tax, and why it stops there. */
function taxOf(input: PlanInput, plan: Plan, i: number): string[] {
  const y = plan.years[i];
  const [profit, losses] = [profitOf(y), lossesOf(y)];
  const whole = Math.round(y.added / 100);
  const adds = whole > 0 ? `adds ${dollars(y.added)} to the year's tax` : whole < 0 ? `takes ${dollars(-y.added)} off the year's tax` : "adds nothing to the year's tax";
  const out: string[] = [];

  const stopped = (p: PlanYear) => input.year.wages > input.pension && p.year > input.lastWages;
  const free = stopped(y) && profit > 0 ? gainWithin(returnFor(input, y.year), 0) : 0;
  const room = free >= SOME ? free : 0;
  const before = plan.years.slice(0, i).some((p) => stopped(p) && profitOf(p) > 0);
  if (stopped(y) && profit > 0 && !room && !before) out.push(`The wages have stopped, but with a pension of ${dollars(input.pension)} no profit falls under the 0% rate.`);
  if (room > 0)
    out.push(
      before
        ? `Without wages, the first ${dollars(room)} of profit is taxed at 0% again.`
        : `The wages have stopped. With only ${input.pension ? "the pension and " : ""}dividends coming in, the first ${dollars(room)} of profit in a year is taxed at 0%.`,
    );

  // Losses that are too small to matter go without a word.
  if (profit > 0 && losses > profit / 100) {
    const all = sum(input.lots, (l) => Math.max(0, l.cost - worth(input, l)));
    out.push(
      i === 0
        ? `${losses > 0.99 * all ? "The losing" : "Losing"} purchases go first, because a dollar of loss cancels a dollar of profit. With ${dollars(losses)} of losses, selling winners with ${dollars(profit)} of profit ${adds}.`
        : `This time ${dollars(losses)} of losses is sold too, and it cancels profit. Selling winners with ${dollars(profit)} of profit then ${adds}.`,
    );
  }
  else if (profit > 0) out.push(`Selling winners with ${dollars(profit)} of profit ${adds}.`);
  else if (losses > 0) out.push(`Only losing purchases are sold here, and their ${dollars(losses)} of losses ${adds}.`);
  else out.push("Nothing is sold in the ordinary account, so this date adds nothing to the tax.");

  if (!isDone(y) && input.limit - Math.max(0, y.added) < 100_00)
    out.push(
      plan.years[i + 1]
        ? `That uses up the limit for ${y.year}, so the rest waits.`
        : `That uses up the limit, with ${percent(1 - y.placed)} of the money still in the wrong place. A higher limit or a later finish would move it too.`,
    );

  // The same thing in a year with wages, when that shows how much cheaper it has become.
  const working = plan.years.slice(1, i).findLast((p) => !stopped(p) && p.added > 0 && !lossesOf(p) && !p.taxes.carriedLong && !p.taxes.carriedShort);
  if (room > 0 && working && !losses && profit * working.added > 1.2 * profitOf(working) * Math.max(0, y.added))
    out.push(`In ${working.year}, with wages, ${dollars(profitOf(working))} of profit was enough to add ${dollars(working.added)}.`);
  return out;
}

/** Which winners go on the first date, when some have to wait. */
function orderOf(input: PlanInput, y: PlanYear): string[] {
  const out: string[] = [];
  const winners = input.lots.filter((l) => worth(input, l) > l.cost && !(jobOf(input, l.ticker) in input.goal));
  const sold = (l: Lot) => (y.sold.find((s) => s.lot.id === l.id)?.shares ?? 0) / l.shares;
  const riskiest = winners.map((l) => l.ticker).reduce((a, b) => (swing(b) > swing(a) ? b : a), winners[0]?.ticker ?? "");
  if (!isDone(y) && riskiest) {
    const others = winners.filter((l) => l.ticker !== riskiest);
    const gained = (l: Lot) => 1 - l.cost / worth(input, l);
    const [gone, waiting] = [others.filter((l) => sold(l) > 0), others.filter((l) => sold(l) < 1)];
    if (gone.length && waiting.length && Math.max(...gone.map(gained)) <= Math.min(...waiting.map(gained)))
      out.push("Of the winners, those that have grown least go first, because selling them costs the least tax.");
    const mine = winners.filter((l) => l.ticker === riskiest);
    const part = sum(mine, (l) => sold(l) * l.shares) / sum(mine, (l) => l.shares);
    const often = (Math.round(swing(riskiest) * 10) / 10).toFixed(1);
    const most = others.length > 0 && Math.max(...mine.map(gained)) > Math.max(...others.map(gained));
    if (part > 0.6)
      out.push(`${part === 1 ? "All" : "Most"} of ${inText(nameOf(riskiest))} goes ${out.length ? "too" : "now"}${most ? ", although it has grown most" : ""}. Its price has swung ${often} times as much as the S&P 500 fund's since ${DATES[0].slice(0, 4)}, so waiting with it is the biggest risk.`);
  }
  return out;
}

/** What happens to a bond fund sold at a loss. */
function bondsOf(input: PlanInput, y: PlanYear): string[] {
  const old = sum(y.sold.filter((s) => jobOf(input, s.ticker) === BONDS && s.gain < 0), (s) => s.value);
  const fresh = sum([...y.bought, ...y.retirement.bought].filter((t) => t.ticker === BONDS), (t) => t.value);
  if (!old || fresh < old) return [];
  const known = y.sold.every((s) => jobOf(input, s.ticker) !== BONDS || s.gain >= 0 || ["SPAB", "BND"].includes(groupOf(s.ticker)));
  return [
    `This money never leaves bonds. The old fund is sold at a loss, and a broader one takes its place the same day.${known ? " Only about half of the new fund's money is in the same loans, so the loss should count, though the IRS has never ruled on such a swap." : ""}`,
  ];
}

/** The retirement accounts, where nothing that is sold is taxed. */
function insideOf(plan: Plan, i: number): string[] {
  const [y, earlier] = [plan.years[i], plan.years.slice(0, i)];
  const moved = (p: PlanYear) => sum(p.retirement.sold, (t) => t.value);
  const bonds = (p: PlanYear) => sum(p.retirement.bought.filter((t) => t.ticker === BONDS), (t) => t.value);
  if (moved(y) < WORTH_SAYING) return [];
  const out = [
    earlier.some((p) => moved(p) >= WORTH_SAYING)
      ? `Another ${dollars(moved(y))} changes places in the retirement accounts, free of tax.`
      : `Nothing sold inside a retirement account is taxed, so ${dollars(moved(y))} changes places there for free.`,
  ];
  const lent = bonds(y) >= WORTH_SAYING && !earlier.some((p) => bonds(p) >= WORTH_SAYING);
  if (lent) out.push(`${bonds(y) > 0.95 * moved(y) ? "It becomes bonds" : `${dollars(bonds(y))} of it becomes bonds`}, because the interest they pay is taxed every year in an ordinary account, but not here.`);
  // What is sold to make room is not lost if the ordinary account buys it, on the same day or later.
  const outside = (p: PlanYear | undefined, ticker: string) => p?.bought.find((b) => b.ticker === ticker)?.value ?? 0;
  const large = y.retirement.sold.filter((s) => s.value >= WORTH_SAYING);
  const names = (some: typeof large) => list(some.map((s) => inText(nameOf(s.ticker))));
  const sameDay = large.filter((s) => outside(y, s.ticker) >= 0.9 * s.value);
  if (sameDay.length) {
    const many = sameDay.length > 1;
    const move = `${names(sameDay)} ${many ? "are" : "is"} sold here and bought in the ordinary account the same day, so ${many ? "they stay" : "it stays"} in the portfolio.`;
    out.push(lent ? `To make room for them, ${move}` : capital(move));
  }
  const later = large.filter((s) => !outside(y, s.ticker) && outside(plan.years[i + 1], s.ticker) > 0);
  if (later.length) {
    const many = later.length > 1;
    out.push(`${capital(names(later))} ${many ? "go" : "goes"} ${sameDay.length ? "too" : "to make room"}, and the ordinary account buys ${many ? "them" : "it"} back on ${longDate(plan.years[i + 1].on)}.`);
  }
  return out;
}

/** How much of the money is in shares after the first date, when that has changed a lot, and how much is meant to be there. */
export function inShares(input: PlanInput, plan: Plan, i: number): string {
  const now = holdingsNow(input);
  const isSteady = (t: string) => STEADY.includes(t) || jobOf(input, t) === BONDS;
  const all = sum(Object.values(now), (v) => v);
  const part = (holdings: Readonly<Record<string, number>>) => 1 - sum(Object.keys(holdings).filter(isSteady), (t) => holdings[t]) / all;
  const wanted = (investedIn(input) * (1000 - sum(STEADY, (t) => input.goal[t] ?? 0))) / 1000 / all;
  const [from, to] = [part(now), part(plan.years[i].holdings)];
  if (i || from - to <= 0.03) return "";
  return `By that evening ${percent(to)} of the money is in shares, directly or through funds, down from ${percent(from)}. ${percent(to) === percent(wanted) ? "That is the goal." : `The goal is ${percent(wanted)}.`}`;
}

/** What Medicare adds to a couple's or a person's premiums for a whole year, two years after an income like this, in cents. */
export function premiumsAfter({ year: { status } }: PlanInput, income: number): number {
  const monthly = MEDICARE[status].findLast(([above]) => income > Math.round(above * 100))?.[1] ?? 0;
  return monthly * 12 * (status === "joint" ? 2 : 1);
}

/** What the plan's profits would add to Medicare premiums, next to doing it all at once, and what could be avoided for the same tax. */
export function medicare(input: PlanInput, plan: Plan): string {
  const from = MEDICARE[input.year.status][0][0] * 100;
  const extra = (year: number, income: number) => premiumsAfter(input, income) - premiumsAfter(input, taxReturn(returnFor(input, year)).income);
  const each = plan.years.map((y) => extra(y.year, y.tax.income));
  const all = sum(each, (e) => e);
  const both = input.year.status === "joint";
  const rule = `From 65 on, ${both ? "couples" : "people"} with incomes above ${dollars(from)}, profit included, pay more for Medicare two years later.`;
  if (all <= 0) return `${rule} This plan would not add to that.`;
  const once = extra(plan.years[0].year, atOnceIn(input).income);
  const adds = `${rule} ${both ? "With both people on it, this" : "This"} plan would add ${dollars(all)} in all at this year's prices, and moving everything at once ${once > 0 ? dollars(once) : "nothing"}.`;

  // The last date that crosses a line may do so by little enough for the rest of it to wait a year at no cost in tax.
  const k = each.findLastIndex((e) => e > 0);
  const [y, next] = [plan.years[k], plan.years[k + 1]];
  const line = MEDICARE[input.year.status].map(([above]) => Math.round(above * 100)).findLast((above) => y.tax.income > above)!;
  const excess = y.tax.income - line;
  if (!next || y.taxes.long < excess) return adds;
  const [less, more] = [taxReturn({ ...y.taxes, long: y.taxes.long - excess }), taxReturn({ ...next.taxes, long: next.taxes.long + excess })];
  const saved = premiumsAfter(input, y.tax.income) - premiumsAfter(input, less.income) - premiumsAfter(input, more.income) + premiumsAfter(input, next.tax.income);
  if (saved <= 0 || less.total + more.total - y.tax.total - next.tax.total >= 1_00 || next.added + more.total - next.tax.total > input.limit) return adds;
  return `${adds} An advisor could bring the ${dollars(all)} down by ${dollars(saved)} at no extra tax, by leaving ${dollars(excess)} of profit for ${next.year}. The income of ${y.year} would then stay under ${line === from ? "that line" : `the higher step at ${dollars(line)}`}.`;
}

/** The year without wages in which the tax takes the largest part of what comes in, and how much of that tax is for the sales. */
export function heaviest(input: PlanInput, plan: Plan): { year: number; tax: number; added: number; comesIn: number } | undefined {
  const all = plan.years.filter((y) => y.year > input.lastWages).map((y) => ({ year: y.year, tax: y.tax.total, added: y.added, comesIn: y.taxes.wages + y.taxes.interest + y.taxes.dividends }));
  return all.filter((y) => y.added >= 1_00 && y.tax > 0.15 * y.comesIn).toSorted((a, b) => b.tax * a.comesIn - a.tax * b.comesIn)[0];
}
