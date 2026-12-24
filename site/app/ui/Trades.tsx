import { groupBy, partition } from "es-toolkit";
import type { ReactNode } from "react";
import { color } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { nameOf } from "../engine/market.ts";
import type { LotSale, PlanInput, PlanYear } from "../engine/plan.ts";
import { count, dollars, inText, list, shares } from "../format.ts";
import { Table } from "./Table.tsx";

/** Purchases of the same holding, sold on the same day: one row for those at a loss and one for the others, so that the rows add up to what the text says. */
interface Row {
  id: string;
  name: ReactNode;
  which: string;
  value: number;
  /** Nothing in a retirement account is taxed, so there it does not matter. */
  gain?: number;
}

/** Everything that is sold and bought on one date of a plan. */
export function Trades({ year }: { year: PlanYear }) {
  const month = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
  const monthOf = (day: number) => month.format(day * 86_400_000);
  /** How many shares of what was bought when. Purchases that are put together are one entry, and a file does not always say when something was bought. */
  const whichOf = (sales: readonly LotSale[]) => {
    const partsOf = ({ of = [] }: PlanInput["lots"][number]) => (of.length > 1 ? of : []);
    const [grouped, alone] = partition(sales, (s) => partsOf(s.lot).length > 0);
    const each = alone.map((s) => `${shares(s.shares)}${s.lot.bought ? ` from ${monthOf(s.lot.bought)}` : ""}`);
    if (!grouped.length) return list(each);
    const days = grouped.flatMap((s) => partsOf(s.lot).map((l) => l.bought));
    const [first, last] = [Math.min(...days), Math.max(...days)];
    const when = !first ? "" : monthOf(first) === monthOf(last) ? ` in ${monthOf(first)}` : ` between ${monthOf(first)} and ${monthOf(last)}`;
    return list([...each, `${shares(sum(grouped, (s) => s.shares))} from ${count(days.length)} purchases${when}`]);
  };
  const holding = (ticker: string) => (
    <>
      <span className="font-semibold">{nameOf(ticker)}</span> <span className="text-slate">{ticker}</span>
    </>
  );
  const kinds = groupBy(year.sold, (s) => `${s.ticker} ${s.gain < 0 ? "loss" : "profit"}`);
  const sold = Object.entries(kinds).map(([id, all]): Row => ({
    id,
    name: holding(all[0].ticker),
    which: whichOf(all),
    value: sum(all, (s) => s.value),
    gain: sum(all, (s) => s.gain),
  }));
  const sales = sold.sort((a, b) => a.gain! - b.gain!);
  const inside = year.retirement.sold;
  if (inside.length) {
    const which = list(inside.map((t, i) => `${shares(t.shares)} ${i ? "" : "shares "}of ${inText(nameOf(t.ticker))}`));
    sales.push({ id: "retirement", name: <span className="font-semibold">Retirement accounts</span>, which, value: sum(inside, (t) => t.value) });
  }
  const buys: Row[] = [
    ...year.bought.map((t) => ({ id: t.ticker, name: holding(t.ticker), which: shares(t.shares), value: t.value })),
    ...year.retirement.bought.map((t) => ({
      id: `r-${t.ticker}`,
      name: (
        <>
          {holding(t.ticker)}
          <span className="block text-tiny text-slate">In the retirement accounts</span>
        </>
      ),
      which: shares(t.shares),
      value: t.value,
    })),
  ];
  if (!sales.length && !buys.length) return null;
  const [low, high] = [Math.min(0, ...sales.map((r) => r.gain ?? 0)), Math.max(0, ...sales.map((r) => r.gain ?? 0))];
  return (
    <div className={`mt-10 grid items-start gap-x-16 gap-y-10 ${sales.length ? "lg:grid-cols-[minmax(0,1fr)_340px]" : "lg:grid-cols-[340px]"}`}>
      {sales.length > 0 && (
        <Table<Row>
          rows={sales}
          keyOf={(r) => r.id}
          columns={[
            {
              head: "Sell",
              className: "sm:w-[150px] lg:w-[214px]",
              cell: (r) => (
                <>
                  {r.name}
                  <span className="block text-tiny text-slate sm:hidden">{r.which}</span>
                </>
              ),
            },
            { head: "Shares, by purchase", wide: true, cell: (r) => r.which },
            { head: "Worth", right: true, cell: (r) => dollars(r.value) },
            { head: "Profit or loss", right: true, className: "sm:whitespace-nowrap", cell: (r) => (r.gain === undefined ? <span className="text-slate">not taxed</span> : dollars(r.gain)) },
            { head: <span className="sr-only">The same as a bar</span>, wide: true, className: "w-[104px]", cell: (r) => r.gain !== undefined && <Bar gain={r.gain} low={low} high={high} /> },
          ]}
          foot={
            <tr className="align-baseline font-semibold">
              <td className="py-2.5">Total</td>
              <td className="hidden sm:table-cell" />
              <td className="py-2.5 pr-4 text-right tabular-nums">{dollars(sum(sales, (r) => r.value))}</td>
              <td className="py-2.5 text-right tabular-nums sm:pr-4">{dollars(sum(sales, (r) => r.gain ?? 0))}</td>
              <td className="hidden sm:table-cell" />
            </tr>
          }
        />
      )}
      {buys.length > 0 && (
        <Table<Row>
          rows={buys}
          keyOf={(r) => r.id}
          columns={[
            { head: "Buy", cell: (r) => r.name },
            { head: "Shares", right: true, cell: (r) => r.which },
            { head: "Worth", right: true, cell: (r) => dollars(r.value) },
          ]}
        />
      )}
    </div>
  );
}

const WIDE = 104;
/** A profit to the right of the line and a loss to the left of it, all rows to the same scale. */
function Bar({ gain, low, high }: { gain: number; low: number; high: number }) {
  const at = (v: number) => (WIDE * (v - low)) / (high - low || 1);
  return (
    <svg width={WIDE} height={14} className="block translate-y-[2px]" aria-hidden>
      <rect x={Math.min(at(0), at(gain))} y={1} width={Math.abs(at(gain) - at(0))} height={12} fill={gain < 0 ? color.water : color.sand} />
      <path d={`M${Math.min(WIDE - 0.5, Math.max(0.5, at(0)))} 0v14`} stroke={color.ink} />
    </svg>
  );
}
