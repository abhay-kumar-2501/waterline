/** A plan as a picture: what every holding is worth before the first trades and after each date. */
import { valueOf } from "./lots.ts";
import { priceToday } from "./market.ts";
import { holdingsNow, inPlace, jobOf, type Plan, type PlanInput } from "./plan.ts";

/** The goal funds and the money kept aside stay. Everything else has to move, and is taxed or not when it does. */
export type Kind = "goal" | "reserve" | "cash" | "untaxed" | "loss" | "profit";
export interface Band {
  id: string;
  ticker: string;
  kind: Kind;
  values: number[];
}

const ORDER: Kind[] = ["goal", "reserve", "cash", "untaxed", "loss", "profit"];

export function stages(input: PlanInput, plan: Plan): { bands: Band[]; placed: number[] } {
  const bands = new Map<string, Band>();
  const last = plan.years.length;
  const add = (kind: Kind, ticker: string, stage: number, value: number) => {
    const job = kind === "goal" ? jobOf(input, ticker) : ticker;
    const id = `${kind}-${job}`;
    if (!bands.has(id)) bands.set(id, { id, ticker: job, kind, values: Array<number>(last + 1).fill(0) });
    bands.get(id)!.values[stage] += value;
  };
  const worth = (ticker: string, shares: number) => valueOf(shares, priceToday(ticker));
  const inGoal = (ticker: string) => jobOf(input, ticker) in input.goal;

  const lots = new Map(input.lots.map((l) => [l.id, l.shares]));
  const retirement = new Map(input.retirement.map((h) => [h.ticker, h.shares]));
  const bought = new Map<string, number>();
  const placed: number[] = [];
  for (let stage = 0; stage <= last; stage++) {
    const year = plan.years[stage - 1];
    for (const s of year?.sold ?? []) lots.set(s.lot.id, lots.get(s.lot.id)! - s.shares);
    for (const s of year?.retirement.sold ?? []) retirement.set(s.ticker, retirement.get(s.ticker)! - s.shares);
    for (const b of [...(year?.bought ?? []), ...(year?.retirement.bought ?? [])]) bought.set(b.ticker, (bought.get(b.ticker) ?? 0) + b.shares);

    for (const l of input.lots) add(inGoal(l.ticker) ? "goal" : worth(l.ticker, l.shares) < l.cost ? "loss" : "profit", l.ticker, stage, worth(l.ticker, lots.get(l.id)!));
    for (const [t, shares] of retirement) add(inGoal(t) ? "goal" : "untaxed", t, stage, worth(t, shares));
    for (const [t, shares] of bought) add("goal", t, stage, worth(t, shares));
    const cash = year ? year.holdings.CASH : input.cash;
    add("reserve", "CASH", stage, Math.min(cash, input.reserve));
    add("cash", "CASH", stage, Math.max(0, cash - input.reserve));

    placed.push(year ? year.placed : inPlace(input, holdingsNow(input)));
  }
  const goal = Object.keys(input.goal);
  return { placed, bands: [...bands.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.kind === "goal" ? goal.indexOf(a.ticker) - goal.indexOf(b.ticker) : 0)) };
}
