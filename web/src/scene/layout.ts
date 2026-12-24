/** Pure geometry: where each lot stands. No Three.js here, so it is easy to test. */
import type { Book } from "../api";
import type { LotState } from "./palette";

export const DEPTH = 26;
export const SPAN = 31; // tallest gain to deepest loss
const MAX_AGE = 3000;
export const STAGE = 58;

/** Square-root scale: the first weeks need room and old lots do not. */
export const depthOf = (ageDays: number) => -Math.sqrt(Math.min(Math.max(ageDays, 0), MAX_AGE) / MAX_AGE) * DEPTH;

export interface Bars {
  x: Float32Array;
  z: Float32Array;
  h: Float32Array; // signed height
  w: Float32Array; // footprint
  top: number; // highest and lowest reach of the drawing
  bottom: number;
}
export interface Slot {
  symbol: number;
  x: number;
  z: number; // average depth of its lots, so a label can line up with them
}
export type Show = "losses" | "all";

export function gains(book: Book, prices: (number | null)[]): Float64Array {
  const { qty, basis, symbol } = book.lots;
  return Float64Array.from(qty, (q, i) => {
    const p = prices[symbol[i]];
    const b = basis[i];
    return p === null || b === null ? 0 : q * p - b;
  });
}

export function states(book: Book, gain: Float64Array): LotState[] {
  return book.lots.id.map((id, i) => {
    if (gain[i] >= 0) return "gain";
    const flag = book.lots.taxable[i] ? book.flags[id] : undefined;
    return flag === "ready" ? "loss" : flag === "locked" ? "locked" : "idle";
  });
}

/** Households ranked by what acting on them is worth. */
export function ranking(book: Book): number[] {
  const worth = (i: number) => book.households[i].tax_saved + book.households[i].cash_drag;
  return book.households.map((_, i) => i).sort((a, b) => worth(b) - worth(a));
}

/**
 * One square-root scale for both signs, so a gain and a loss of the same size
 * draw the same length, fitted so the tallest and deepest bars fill the stage.
 */
function fitHeights(values: number[]): { of(v: number): number; top: number; bottom: number } {
  const up = Math.sqrt(values.reduce((m, v) => Math.max(m, v), 0));
  const down = Math.sqrt(values.reduce((m, v) => Math.max(m, -v), 0));
  const unit = up + down > 0 ? SPAN / (up + down) : 0;
  return { of: (v) => Math.sign(v) * Math.sqrt(Math.abs(v)) * unit, top: up * unit, bottom: -down * unit };
}

const empty = (n: number): Bars => ({
  x: new Float32Array(n), z: new Float32Array(n), h: new Float32Array(n), w: new Float32Array(n), top: 0, bottom: 0,
});

export const pitchFor = (households: number) => Math.min(STAGE / Math.max(households, 1), 6);

export function bookLayout(book: Book, gain: Float64Array, rank: number[], show: Show): Bars {
  const bars = empty(gain.length);
  const pitch = pitchFor(rank.length);
  const place = new Float32Array(rank.length);
  rank.forEach((h, k) => (place[h] = (k - (rank.length - 1) / 2) * pitch));
  const height = fitHeights(show === "all" ? [...gain] : Array.from(gain, (g) => Math.min(g, 0)));
  for (let i = 0; i < gain.length; i++) {
    bars.x[i] = place[book.lots.household[i]];
    bars.z[i] = depthOf(book.lots.age[i] ?? MAX_AGE);
    if (show === "losses" && gain[i] >= 0) continue; // zero width: hidden and not pickable
    bars.h[i] = height.of(gain[i]);
    bars.w[i] = Math.min(pitch * 0.72, 0.9);
  }
  return Object.assign(bars, { top: height.top, bottom: height.bottom });
}

/** One household fills the stage, a column per security; every other lot shrinks to nothing. */
export function householdLayout(book: Book, gain: Float64Array, household: number, from: Bars): { bars: Bars; slots: Slot[] } {
  const bars = empty(gain.length);
  const mine: number[] = [];
  const net = new Map<number, number>();
  for (let i = 0; i < gain.length; i++) {
    if (book.lots.household[i] !== household) {
      bars.x[i] = from.x[i];
      bars.z[i] = from.z[i];
      continue;
    }
    mine.push(i);
    const s = book.lots.symbol[i];
    net.set(s, (net.get(s) ?? 0) + gain[i]);
  }
  const order = [...net].sort((a, b) => a[1] - b[1]).map(([s]) => s);
  // Leave the left end of the floor clear for the holding-period labels.
  const room = STAGE - 11;
  const pitch = Math.min(room / Math.max(order.length, 1), 5);
  const slots = order.map((symbol, k) => ({ symbol, x: 5.5 + (k - (order.length - 1) / 2) * pitch, z: 0 }));
  const height = fitHeights(mine.map((i) => gain[i]));
  const at = new Map(slots.map((s) => [s.symbol, s.x]));
  for (const i of mine) {
    bars.x[i] = at.get(book.lots.symbol[i])!;
    bars.z[i] = depthOf(book.lots.age[i] ?? MAX_AGE);
    bars.h[i] = height.of(gain[i]);
    bars.w[i] = Math.min(pitch * 0.42, 1.1);
  }
  for (const s of slots) {
    const own = mine.filter((i) => book.lots.symbol[i] === s.symbol);
    s.z = own.reduce((t, i) => t + bars.z[i], 0) / own.length;
  }
  return { bars: Object.assign(bars, { top: height.top, bottom: height.bottom }), slots };
}

/** Nearest bar hit by a ray, as slab tests over flat arrays (about 0.1 ms for 10,000 lots). */
export function pick(b: Bars, o: [number, number, number], d: [number, number, number], pad: number): number {
  let best = -1;
  let near = Infinity;
  for (let i = 0; i < b.h.length; i++) {
    if (b.w[i] < 0.02) continue;
    const r = b.w[i] / 2 + pad;
    const h = b.h[i];
    let t0 = 0;
    let t1 = near;
    const slab = (lo: number, hi: number, from: number, dir: number) => {
      if (Math.abs(dir) < 1e-9) {
        if (from < lo || from > hi) t1 = -1;
        return;
      }
      const a = (lo - from) / dir;
      const c = (hi - from) / dir;
      t0 = Math.max(t0, Math.min(a, c));
      t1 = Math.min(t1, Math.max(a, c));
    };
    slab(b.x[i] - r, b.x[i] + r, o[0], d[0]);
    if (t1 < t0) continue;
    slab(b.z[i] - r, b.z[i] + r, o[2], d[2]);
    if (t1 < t0) continue;
    slab(Math.min(h, 0) - pad, Math.max(h, 0) + pad, o[1], d[1]);
    if (t1 >= t0 && t0 < near) (near = t0), (best = i);
  }
  return best;
}
