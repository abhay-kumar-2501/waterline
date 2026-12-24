/** The trades of a plan as rows for a spreadsheet. */
import { iso } from "../engine/dates.ts";
import { mulDiv } from "../engine/exact.ts";
import type { LotSale, Plan, PlanInput } from "../engine/plan.ts";

/** A sale by purchase, because a broker asks which shares are sold. Those of a group add up to what the group shows, to the cent. */
function purchasesIn(s: LotSale): { ticker: string; shares: number; value: number; gain: number; bought: number }[] {
  const { of = [] }: PlanInput["lots"][number] = s.lot;
  if (!of.length) return [{ ...s, bought: s.lot.bought }];
  let [shares, value] = [0, 0];
  return of.map((l) => {
    shares += l.shares;
    const part = mulDiv(s.value, shares, s.shares) - value;
    value += part;
    return { ticker: l.ticker, shares: l.shares, value: part, gain: part - l.cost, bought: l.bought };
  });
}

export function orders(plan: Plan): string[][] {
  const row = (on: number, account: string, action: string, t: { ticker: string; shares: number; value: number }, gain?: number) => [iso(on), account, action, t.ticker, String(t.shares / 1000), (t.value / 100).toFixed(2), gain === undefined ? "" : (gain / 100).toFixed(2)];
  return [
    ["Date", "Account", "Action", "Symbol", "Shares", "Worth", "Profit or loss", "Bought"],
    ...plan.years.flatMap((y) => [
      ...y.sold.flatMap(purchasesIn).map((p) => [...row(y.on, "Taxable", "Sell", p, p.gain), p.bought ? iso(p.bought) : ""]),
      ...y.retirement.sold.map((t) => [...row(y.on, "Retirement", "Sell", t), ""]),
      ...y.bought.map((t) => [...row(y.on, "Taxable", "Buy", t), ""]),
      ...y.retirement.bought.map((t) => [...row(y.on, "Retirement", "Buy", t), ""]),
    ]),
  ];
}
