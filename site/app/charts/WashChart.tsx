import { useRef, type PointerEvent } from "react";
import { color } from "../design.ts";
import { day, inWashWindow, moveTo, WASH_DAYS, type Day } from "../engine/dates.ts";
import type { Purchase, SoldLot } from "../engine/lots.ts";
import { nameOf } from "../engine/market.ts";
import { dollars, longDate, shares, shortMonthDay } from "../format.ts";
import { textWidth } from "../ui/textWidth.ts";
import { useWidth } from "../ui/useSize.ts";
import { Marker } from "./Marker.tsx";
import { ScaleBar } from "./ScaleBar.tsx";

const FROM = day("2026-08-25");
const TO = day("2027-01-31");
/** When a sale is possible: from the day of the prices to the end of the tax year. */
const FIRST = day("2026-09-30");
const LAST = day("2026-12-31");
export const SALES = [FIRST, LAST] as const;
const MONTHS = ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01"].map(day);

interface WashChartProps {
  on: Day;
  onChange: (on: Day) => void;
  sold: readonly SoldLot[];
  purchases: readonly Purchase[];
  accounts: readonly { name: string; tickers: readonly string[] }[];
}

/** The 61 days around a sale, with every purchase that could spoil it. Drag the sale to move the window. */
export function WashChart({ on, onChange, sold, purchases, accounts }: WashChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const dragging = useRef(false);
  const narrow = width < 700;
  const left = narrow ? 0 : 210;
  const x = (d: Day) => left + ((d - FROM) / (TO - FROM)) * (width - left);
  const row = narrow ? 98 : 74;
  const top = 54;
  const bottom = top + accounts.length * row;
  const blocked = new Map<string, number>();
  for (const s of sold) for (const m of s.matches) blocked.set(m.purchase.id, (blocked.get(m.purchase.id) ?? 0) + m.loss);

  const slide = (px: number) => onChange(moveTo(FROM + ((px - left) / (width - left)) * (TO - FROM), on, SALES));
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (dragging.current) slide(e.clientX - e.currentTarget.getBoundingClientRect().left);
  };
  /** How far to move words that are centered on a day, so that they touch neither each other nor the line of the sale. */
  const apart = (days: readonly Day[], words: (i: number) => string, size: number) => {
    const moved = days.map(() => 0);
    const order = days.map((_, i) => i).sort((a, b) => days[a] - days[b]);
    for (const side of [-1, 1]) {
      let edge = x(on);
      for (const i of side < 0 ? order.filter((i) => days[i] < on).reverse() : order.filter((i) => days[i] >= on)) {
        const half = textWidth(words(i), size) / 2;
        const at = x(days[i]);
        const free = edge + side * (6 + half);
        const center = side < 0 ? Math.max(half, Math.min(at, free)) : Math.min(width - half, Math.max(at, free));
        moved[i] = center - at;
        edge = center + side * half;
      }
    }
    return moved;
  };
  return (
    <div ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={bottom + 34}
          className="block cursor-ew-resize touch-pan-y select-none"
          role="group"
          aria-label={purchases.map((p) => `${nameOf(p.ticker)} bought ${longDate(p.day)}${blocked.has(p.id) ? `, which blocks ${dollars(blocked.get(p.id)!)}` : ""}`).join("; ")}
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            move(e);
          }}
          onPointerMove={move}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        >
          <rect x={x(on - WASH_DAYS)} width={x(on + WASH_DAYS + 1) - x(on - WASH_DAYS)} y={top - 14} height={bottom - top + 14} fill={color.blush} />
          {accounts.map((a, i) => {
            const y = top + i * row + (narrow ? 50 : 20);
            const shown = purchases.filter((p) => a.tickers.includes(p.ticker));
            const days = shown.map((p) => p.day);
            const hits = shown.map((p) => blocked.get(p.id) ?? 0);
            const dates = apart(days, (i) => shortMonthDay(days[i]), 13);
            const hitting = shown.filter((_, i) => hits[i]);
            const amounts = apart(hitting.map((p) => p.day), (i) => dollars(blocked.get(hitting[i].id)!), 14);
            return (
              <g key={a.name}>
                <text x={narrow && x(on) < width / 2 ? width : 0} y={narrow ? y - 38 : y + 5} textAnchor={narrow && x(on) < width / 2 ? "end" : "start"} fontSize={15} fill={color.ink}>
                  {a.name}
                </text>
                <line x1={left} x2={width} y1={y} y2={y} stroke={color.slate} strokeOpacity={0.35} />
                {shown.map((p, i) => (
                  <g key={p.id} transform={`translate(${x(p.day)} ${y})`}>
                    <circle r={hits[i] ? 7 : 5} fill={hits[i] ? color.deep : color.paper} stroke={hits[i] ? color.deep : color.slate} strokeWidth={1.5} />
                    <text x={dates[i]} y={25} textAnchor="middle" fontSize={13} fill={color.slate}>
                      {shortMonthDay(p.day)}
                    </text>
                    {hits[i] > 0 && (
                      <text x={amounts[hitting.indexOf(p)]} y={-13} textAnchor="middle" fontSize={14} fontWeight={600} fill={color.ink}>
                        {dollars(hits[i])}
                      </text>
                    )}
                    <title>{`${shares(p.shares)} shares of ${nameOf(p.ticker)} bought ${longDate(p.day)}${inWashWindow(on, p.day) ? ", inside the window" : ""}`}</title>
                  </g>
                ))}
              </g>
            );
          })}
          <ScaleBar stops={[FROM, ...MONTHS, TO].map(x)} labels={["", "September", "October", "November", "December", "January"].map((m) => (narrow ? m.slice(0, 3) : m))} y={bottom} />
          <Marker
            x={x(on)}
            to={bottom}
            width={width}
            text={`Sell ${shortMonthDay(on)}`}
            label="Date of the sale"
            value={on}
            min={FIRST}
            max={LAST}
            valueText={longDate(on)}
            onDrag={slide}
            onStep={(by) => onChange(moveTo(on + by, on, SALES))}
            bigStep={7}
          />
        </svg>
      )}
    </div>
  );
}
