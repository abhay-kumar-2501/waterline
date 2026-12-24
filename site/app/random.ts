/** Mulberry32: a small random number generator that gives the same numbers for the same seed everywhere. */
export function generator(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    next,
    chance: (p: number) => next() < p,
    whole: (from: number, to: number) => Math.floor(from + next() * (to - from + 1)),
    between: (from: number, to: number) => from + next() * (to - from),
    /** Spread evenly over sizes, as incomes and fortunes roughly are. */
    size: (from: number, to: number) => from * (to / from) ** next(),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
  };
}
