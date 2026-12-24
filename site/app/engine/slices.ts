/**
 * The same tax, worked out a second way: stack the year's income, cut it wherever a rate changes, and add up
 * width times rate. The site draws these slices, and every total has to match the worksheets in tax.ts.
 */
import { sum } from "./exact.ts";
import { GAINS_RATES, LAW, LOSS_LIMIT, MINIMUM_TAX, SURTAX } from "./law.ts";
import type { Return } from "./tax.ts";

export type Source = "wages" | "interest" | "dividends" | "gains";

export interface Slice {
  source: Source;
  /** Position in the stack of income, in cents. */
  from: number;
  to: number;
  /** Thousandths: 150 is 15%. */
  rate: number;
  /** The extra 3.8% on investment income, when it applies. */
  surtax: number;
}

/** The lower rates on gains are a ceiling, not an order: in a narrow band around the 12% rate, ordinary rates are cheaper. */
export function slices(r: Return): { slices: Slice[]; income: number } {
  const usual = cut(r, true);
  const ordinary = cut(r, false);
  return total(ordinary.slices) < total(usual.slices) ? ordinary : usual;
}

const total = (all: Slice[]): bigint =>
  all.reduce((tax, s) => tax + BigInt(s.to - s.from) * BigInt(s.rate + s.surtax), 0n);

function cut(r: Return, lowerRates: boolean): { slices: Slice[]; income: number } {
  const law = LAW[r.status];
  const short = r.short - r.carriedShort;
  const long = r.long - r.carriedLong;
  const net = short + long;
  const loss = net < 0 ? Math.min(-net, LOSS_LIMIT * 100) : 0;

  // Ordinary income at the bottom, income with lower rates on top.
  const lowGains = Math.max(0, Math.min(long, net));
  const shortGains = Math.max(0, net) - lowGains;
  const layers: [Source, number][] = [
    ["wages", r.wages],
    ["interest", r.interest],
    ["dividends", r.dividends - r.qualified],
    ["gains", shortGains],
    ["dividends", r.qualified],
    ["gains", lowGains],
  ];
  // An allowed loss is shown coming off wages, then off other ordinary income, and last off dividends with lower rates.
  let left = loss;
  for (const i of [3, 0, 2, 1, 4]) {
    const off = Math.min(layers[i][1], left);
    layers[i][1] -= off;
    left -= off;
  }
  const ordinaryTop = layers.slice(0, 4).reduce((s, [, amount]) => s + amount, 0);
  const income = layers.reduce((s, [, amount]) => s + amount, 0);

  const free = law.standardDeduction * 100;
  const investment = Math.max(0, r.interest + r.dividends + (net < 0 ? -loss : net));
  const surtaxAbove = Math.max(law.surtaxFrom * 100, income - investment);
  const cuts = [
    0,
    free,
    surtaxAbove,
    ...law.ordinary.map(([top]) => free + top * 100),
    ...law.gains.map((top) => free + top * 100),
  ];

  const out: Slice[] = [];
  let base = 0;
  for (const [source, amount] of layers) {
    const low = lowerRates && base >= ordinaryTop;
    const edges = [base, ...cuts.filter((c) => c > base && c < base + amount).sort((a, b) => a - b), base + amount];
    for (let i = 1; i < edges.length; i++) {
      const [from, to] = [edges[i - 1], edges[i]];
      if (to <= from) continue;
      const at = from - free;
      const rate =
        at < 0
          ? 0
          : low
            ? GAINS_RATES[at < law.gains[0] * 100 ? 0 : at < law.gains[1] * 100 ? 1 : 2]
            : law.ordinary.find(([top]) => at < top * 100)![1];
      out.push({ source, from, to, rate, surtax: from >= surtaxAbove ? SURTAX : 0 });
    }
    base += amount;
  }
  return { slices: out, income };
}

/**
 * The least that a return has to pay on its income, by the rules of the alternative minimum tax: 26% and then 28% above
 * an exemption that shrinks as income grows, with the lower rates still on whatever profit and dividends had them.
 * In two-thousandths of a cent, because the exemption can end on half a cent.
 */
function least(r: Return, income: number): number {
  const { standardDeduction, gains, minimumTax } = LAW[r.status];
  const spared = Math.max(0, 200 * minimumTax.exemption - Math.max(0, income - 100 * minimumTax.phaseOutFrom));
  const base = Math.max(0, 2 * income - spared);
  const flat = (amount: number) => {
    const low = Math.min(amount, 200 * MINIMUM_TAX.lowerRateTo);
    return low * MINIMUM_TAX.rates[0] + (amount - low) * MINIMUM_TAX.rates[1];
  };
  // Income with lower rates lies on top of the rest, at the same height as in the usual stack.
  const [short, long] = [r.short - r.carriedShort, r.long - r.carriedLong];
  const low = r.qualified + Math.max(0, Math.min(long, short + long));
  const from = 2 * Math.max(0, income - 100 * standardDeduction - low);
  const on = Math.min(base, 2 * low);
  const [free, fifteen] = gains.map((top) => Math.min(from + on, Math.max(from, 200 * top)));
  const cut = flat(base - on) + (fifteen - free) * GAINS_RATES[1] + (from + on - fifteen) * GAINS_RATES[2];
  return Math.min(cut, flat(base));
}

/** The whole tax from the slices, to the cent. */
export function taxFromSlices(r: Return): number {
  const { slices: all, income } = slices(r);
  const [usual, surtax] = (["rate", "surtax"] as const).map((of) => 2 * sum(all, (s) => (s.to - s.from) * s[of]));
  return Math.floor((Math.max(usual, least(r, income)) + surtax + 1000) / 2000);
}
