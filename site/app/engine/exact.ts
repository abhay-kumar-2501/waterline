/** a x b / c in whole numbers of any size, rounded to the nearest integer, halves away from zero. */
export function mulDiv(a: number, b: number, c: number): number {
  const n = BigInt(a) * BigInt(b);
  const d = BigInt(c);
  const half = n < 0n ? -d : d;
  return Number((2n * n + half) / (2n * d));
}

export const sum = <T>(items: readonly T[], of: (item: T) => number): number => {
  let total = 0;
  for (const item of items) total += of(item);
  return total;
};
