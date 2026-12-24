/** Plans solved in advance, one for every position of the controls. A plan is kept as its share counts and worked out again from them. */
import { PENSION, YEAR } from "../data/example.ts";
import { yearOf } from "./dates.ts";
import { TODAY } from "./market.ts";
import { planFrom, unpack, type Move, type Plan, type PlanInput } from "./plan.ts";

export const FIRST = yearOf(TODAY);
export const LAST = FIRST + 5;
export const STEP = 1_000_00;
export const LIMITS: readonly number[] = Array.from({ length: 101 }, (_, i) => i * STEP);

/** Wages that go on after the last trades change nothing, so those plans share a shelf. */
export const shelf = ({ finish, lastWages }: Pick<Move, "finish" | "lastWages">): string => `${finish} ${Math.min(finish, lastWages)}`;

/** For each shelf, one plan per limit: how far from perfect it could be, then its packed trades. */
export type Library = Readonly<Record<string, readonly (readonly number[])[]>>;

const sameYear = (a: PlanInput["year"]) => (Object.keys(YEAR) as (keyof typeof YEAR)[]).every((k) => a[k] === YEAR[k]);

export function lookUp(library: Library, input: PlanInput): Plan | undefined {
  // A pension that starts after the last trades changes nothing either.
  if (!sameYear(input.year) || (input.pension !== PENSION && input.lastWages < input.finish)) return undefined;
  const [within, ...trades] = library[shelf(input)]?.[LIMITS.indexOf(input.limit)] ?? [];
  return within === undefined ? undefined : planFrom(input, unpack(input, trades), within);
}
