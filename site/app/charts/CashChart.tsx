import { scaleLinear } from "@visx/scale";
import { color } from "../design.ts";
import { billRate, type Quarter } from "../engine/cash.ts";
import { DATES, DAYS } from "../engine/market.ts";
import { dollars, longDate, monthYear, percent } from "../format.ts";
import { Facts, Tip } from "../ui/Tip.tsx";
import { usePick } from "../ui/usePick.ts";
import { useWidth } from "../ui/useSize.ts";
import { Marker } from "./Marker.tsx";
import { ScaleBar } from "./ScaleBar.tsx";

const LAST = DAYS.length - 1;
const RATES = DAYS.map((_, i) => billRate(i));

interface CashChartProps {
  quarters: readonly Quarter[];
  since: number;
  onSince: (since: number) => void;
}

/** Interest rates over time. Rate times time is interest, so the filled area is what the cash could have earned. */
export function CashChart({ quarters, since, onSince }: CashChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = width < 500 ? 280 : 350;
  const left = 38;
  const base = height - 32;
  const x = scaleLinear({ domain: [DAYS[0], DAYS[LAST]], range: [left, width - 6] });
  const y = scaleLinear({ domain: [0, Math.max(0.06, quarters[0]?.accountRate ?? 0)], range: [base, 34] });
  const { picked, props } = usePick(quarters.length, (px) => {
    const i = quarters.findIndex((q) => px >= x(q.from) && px < x(q.to));
    return i < 0 ? null : i;
  });
  const years = [DAYS[0], ...DAYS.filter((_, i) => DATES[i].endsWith("12-31")), DAYS[LAST]];
  const step = (from: number) => RATES.slice(from, LAST).map((r, i) => `${i ? "" : `M${x(DAYS[from])} ${y(r)}`}V${y(r)}H${x(DAYS[from + i + 1])}`).join("");
  const hover = picked === null ? null : quarters[picked];
  const missed = quarters.reduce((s, q) => s + q.bills - q.account, 0);
  const rate = quarters[0]?.accountRate ?? 0;

  const nearest = (px: number) => DAYS.reduce((best, d, i) => (i < LAST && Math.abs(x(d) - px) < Math.abs(x(DAYS[best]) - px) ? i : best), 0);
  // The amount goes in the middle of what was missed, if there is room for it.
  const middle = (x(DAYS[since]) + x(DAYS[LAST])) / 2;
  const least = Math.min(...quarters.filter((q) => x(q.to) > middle - 60 && x(q.from) < middle + 60).map((q) => q.billRate));
  const center = y((rate + least) / 2);
  const inside = x(DAYS[LAST]) - x(DAYS[since]) > 130 && y(rate) - y(least) > 60;

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg width={width} height={height} className="block select-none" role="group" aria-label={`Interest missed since ${longDate(DAYS[since])}: ${dollars(missed)}.`} {...props}>
          {[0.02, 0.04, 0.06].map((r) => (
            <g key={r}>
              <line x1={left} x2={width} y1={y(r)} y2={y(r)} stroke={color.line} />
              <text x={0} y={y(r) + 5} fontSize={13} fill={color.slate}>
                {percent(r)}
              </text>
            </g>
          ))}
          {quarters.map((q) => {
            const [low, high] = [q.accountRate, q.billRate].sort((a, b) => a - b);
            return <rect key={q.from} x={x(q.from)} width={x(q.to) - x(q.from) + 0.6} y={y(high)} height={y(low) - y(high)} fill={q.billRate > q.accountRate ? color.water : color.sand} />;
          })}
          <rect x={x(DAYS[since])} width={x(DAYS[LAST]) - x(DAYS[since])} y={y(rate) - 1} height={base - y(rate) + 1} fill={color.sand} />
          <path d={`${step(0)}V${y(RATES[LAST])}`} fill="none" stroke={color.deep} strokeWidth={2} strokeLinejoin="round" />
          <circle cx={x(DAYS[LAST])} cy={y(RATES[LAST])} r={4.5} fill={color.deep} stroke={color.paper} strokeWidth={1.5} />
          {x(DAYS[LAST]) - x(DAYS[since]) > 84 && (
            <text x={x(DAYS[LAST])} y={y(RATES[LAST]) - 11} textAnchor="end" fontSize={14} fontWeight={600} fill={color.ink}>
              {percent(RATES[LAST], 2)} now
            </text>
          )}
          {inside && missed > 0 && (
            <g textAnchor="middle" fill={color.abyss}>
              <text x={middle} y={center + 2} fontSize={26} fontWeight={640}>
                {dollars(missed)}
              </text>
              <text x={middle} y={center + 24} fontSize={14}>
                missed
              </text>
            </g>
          )}
          {hover && <rect x={x(hover.from)} width={x(hover.to) - x(hover.from)} y={y(Math.max(hover.billRate, hover.accountRate))} height={base - y(Math.max(hover.billRate, hover.accountRate))} fill="none" stroke={color.ink} strokeWidth={2} />}
          <ScaleBar stops={years.map((d) => x(d))} labels={["2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"]} y={base} />
          <Marker
            x={x(DAYS[since])}
            to={base}
            width={width}
            text={monthYear(DAYS[since])}
            label="Uninvested since"
            value={since}
            min={0}
            max={LAST - 1}
            valueText={monthYear(DAYS[since])}
            onDrag={(px) => onSince(nearest(px))}
            onStep={(by) => onSince(Math.min(LAST - 1, Math.max(0, since + by)))}
            bigStep={4}
          />
        </svg>
      )}
      {hover && (
        <Tip x={(x(hover.from) + x(hover.to)) / 2} y={y(Math.max(hover.billRate, hover.accountRate))}>
          <Facts name={`Until ${longDate(hover.to)}`} lines={[`Treasury bills at ${percent(hover.billRate, 2)}: ${dollars(hover.bills)}`, `This account at ${percent(hover.accountRate, 2)}: ${dollars(hover.account)}`]} />
        </Tip>
      )}
    </div>
  );
}
