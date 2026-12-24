import { create } from "zustand";
import { CASH, CASH_RATE, CASH_SINCE, LOTS, PENSION, worthToday, YEAR } from "./data/example.ts";
import type { Day } from "./engine/dates.ts";
import { DATES, TODAY } from "./engine/market.ts";
import type { Move } from "./engine/plan.ts";
import type { Status } from "./engine/law.ts";
import type { Return } from "./engine/tax.ts";

export const FILING: readonly { value: Status; name: string }[] = [
  { value: "joint", name: "as a married couple" },
  { value: "single", name: "as a single person" },
  { value: "head", name: "as a single parent" },
];

/** Everything a reader can change, kept while they move between sections. */
export interface Choices {
  /** The example's tax year, before any losses are sold, and whether the profit in it was held for more than a year. */
  year: Return;
  held: "longer" | "shorter";
  /** Losing purchases ticked for sale, when to sell them, and whether dividends keep buying more shares. */
  ticked: readonly string[];
  sellOn: Day;
  reinvesting: boolean;
  cash: { amount: number; since: number; rate: number };
  move: Move;
}

export const start: Choices = {
  year: YEAR,
  held: "longer",
  ticked: LOTS.filter((l) => worthToday(l) < l.cost).map((l) => l.id),
  sellOn: TODAY,
  reinvesting: true,
  cash: { amount: CASH, since: DATES.indexOf(CASH_SINCE), rate: CASH_RATE },
  move: { finish: 2029, limit: 15_000_00, lastWages: 2027, pension: PENSION },
};

export const useChoices = create<Choices>()(() => start);
export const choose = useChoices.setState;

export const save = () => ({ today: TODAY, choices: useChoices.getState() });

/** The names and kinds of everything in some choices, which tells whether two versions of the site mean the same by them. */
export const shape = (choices: unknown) => JSON.stringify(choices, (_, v) => (Array.isArray(v) ? "list" : v !== null && typeof v === "object" ? v : typeof v));

/** Puts back what a reader had chosen when a newer version of the site replaces the one they had open. */
export function restore(saved: unknown): void {
  const { today, choices } = (saved ?? {}) as Partial<ReturnType<typeof save>>;
  // With newer prices, or other controls, everything starts afresh.
  if (choices && today === TODAY && shape(choices) === shape(start)) choose(choices);
}
