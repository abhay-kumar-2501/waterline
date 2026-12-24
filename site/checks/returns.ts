/** Made-up tax returns for the checks. */
import { LAW, type Status } from "../app/engine/law.ts";
import { taxReturn, type Return } from "../app/engine/tax.ts";
import type { generator } from "../app/random.ts";

export function madeUp({ next: random, whole, pick }: ReturnType<typeof generator>) {
  /** Dollars and cents, spread evenly over sizes from cents to millions, and often nothing. */
  const money = (max: number) => (random() < 0.25 ? 0 : Math.floor(Math.exp(random() * Math.log(max * 100))));

  function randomReturn(): Return {
    const status = pick<Status>(["joint", "single", "head"]);
    const dividends = money(400_000);
    const r: Return = {
      status,
      wages: money(1_500_000),
      interest: money(100_000),
      dividends,
      qualified: random() < 0.3 ? dividends : Math.floor(dividends * random()),
      short: money(1_000_000) * pick([-1, 1]),
      long: money(3_000_000) * pick([-1, 1, 1]),
      carriedShort: random() < 0.6 ? 0 : money(500_000),
      carriedLong: random() < 0.6 ? 0 : money(500_000),
    };
    if (random() < 0.4) {
      // Move wages so that taxable income sits within a dollar of a rate change.
      const law = LAW[status];
      const edge = pick([...law.ordinary.map(([top]) => top), ...law.gains, law.surtaxFrom - law.standardDeduction, law.minimumTax.phaseOutFrom - law.standardDeduction]);
      if (edge !== Infinity) r.wages = Math.max(0, r.wages + edge * 100 + whole(-100, 100) - taxReturn(r).taxable);
    }
    return r;
  }
  return { money, randomReturn };
}
