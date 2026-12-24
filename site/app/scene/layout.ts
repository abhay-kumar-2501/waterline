/** Where every block goes. Used for the 3D scene, for the plain version behind it, and for the labels on top. */
import { LOTS } from "../data/example.ts";
import type { Lot } from "../engine/lots.ts";
import { DAYS, worthOn } from "../engine/market.ts";

export interface Group {
  ticker: string;
  lots: readonly Lot[];
}
/** Names short enough to stand side by side under the blocks. */
export const SHORT: Readonly<Record<string, string>> = { SPTL: "Treasury fund", SPAB: "Bond fund", JPM: "JPMorgan", SPDW: "Overseas fund", XLK: "Tech fund" };
export const GROUPS: readonly Group[] = [...new Set(LOTS.map((l) => l.ticker))].map((ticker) => ({
  ticker,
  lots: LOTS.filter((l) => l.ticker === ticker),
}));

export interface Bar {
  id: string;
  ticker: string;
  lots: readonly Lot[];
  x: number;
  width: number;
  /** Dollars above or below what was paid, in cents. Null before the purchase. */
  gain: number | null;
}

/** Pixels above the water, or below it as a negative number. On the day of a purchase there is no profit yet, only a thin plate. */
export const heightOf = (gain: number | null, perPixel: number): number => (gain === null ? 0 : (gain < 0 ? -1 : 1) * Math.max(2, Math.abs(gain) / perPixel));

/** Profit or loss of a purchase at one of the 29 dates. */
export const gainOn = (lot: Lot, date: number): number | null =>
  lot.bought > DAYS[date] ? null : worthOn(lot.ticker, lot.shares, date)! - lot.cost;

interface Label {
  /** Where its middle would like to be, and half the room it takes. */
  wish: number;
  half: number;
}

/** Moves labels sideways, as little as possible, until none of them touch. They come from left to right. */
export function spread(labels: readonly Label[], left: number, right: number): number[] {
  // Take away the room that the labels before each one need, and "must not touch" becomes "must not go down".
  let before = 0;
  const need = labels.map(({ half }, i) => (before += i ? labels[i - 1].half + half : 0));
  const runs: { sum: number; count: number }[] = [];
  labels.forEach(({ wish }, i) => {
    let run = { sum: wish - need[i], count: 1 };
    // Neighbors that would touch meet in the middle of what they wanted.
    for (let last = runs.at(-1); last && last.sum / last.count > run.sum / run.count; last = runs.at(-1)) {
      run = { sum: last.sum + run.sum, count: last.count + run.count };
      runs.pop();
    }
    runs.push(run);
  });
  const low = left + (labels[0]?.half ?? 0);
  const high = right - (labels.at(-1)?.half ?? 0) - (need.at(-1) ?? 0);
  return runs.flatMap((r) => Array<number>(r.count).fill(r.sum / r.count)).map((at, i) => Math.max(low, Math.min(high, at)) + need[i]);
}

const total = (lots: readonly Lot[], date: number): number | null => {
  const known = lots.map((l) => gainOn(l, date)).filter((g) => g !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

/** The most any block rises or sinks over the seven years, so that the scale never changes while time moves. */
const reach = (merged: boolean) => {
  const all = DAYS.flatMap((_, date) => (merged ? GROUPS.map((g) => total(g.lots, date)) : LOTS.map((l) => gainOn(l, date)))).filter((g) => g !== null);
  return { up: Math.max(...all), down: -Math.min(...all) };
};
export const REACH = { each: reach(false), whole: reach(true) };

/**
 * Lines blocks up from the deepest loss to the highest profit. Blocks of one company stand close together, and
 * touch when the company is shown as a whole.
 */
export function arrange(width: number, date: number, merged: boolean): { bars: Bar[]; groups: { ticker: string; x: number; width: number; gain: number | null }[] } {
  const thick = Math.min(22, width / 50);
  const within = merged ? 0 : Math.min(3, width / 300);
  const between = (width - thick * LOTS.length - within * (LOTS.length - GROUPS.length)) / (GROUPS.length - 1);
  let x = 0;
  const bars: Bar[] = [];
  const groups = GROUPS.map(({ ticker, lots }) => {
    const start = x;
    const whole = total(lots, date);
    for (const lot of lots) {
      bars.push({ id: lot.id, ticker, lots: merged ? lots : [lot], x, width: thick, gain: merged ? whole : gainOn(lot, date) });
      x += thick + within;
    }
    x -= within;
    const group = { ticker, x: start, width: x - start, gain: whole };
    x += between;
    return group;
  });
  return { bars, groups };
}
