import { scaleLinear } from "@visx/scale";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { color } from "../design.ts";
import type { Day } from "../engine/dates.ts";
import type { Plan } from "../engine/plan.ts";
import { dollars } from "../format.ts";
import { holdTouch } from "../ui/holdTouch.ts";
import { textWidth } from "../ui/textWidth.ts";
import { useGlide } from "../ui/useGlide.ts";
import { useWidth } from "../ui/useSize.ts";
import { Marker } from "./Marker.tsx";
import { timeScale } from "./MoveChart.tsx";
import { ScaleBar } from "./ScaleBar.tsx";

export const MOST = 100_000_00;

interface TaxYearsProps {
  from: Day;
  plan: Plan;
  /** Tax if the whole move were made this year. */
  atOnce: number;
  limit: number;
  onLimit: (limit: number) => void;
  lastWages: number;
  onLastWages: (year: number) => void;
  /** The highest limit there is room for. */
  most?: number;
}

/** Tax on each year's sales, over the same years as the chart below, against the tax for doing it all this year. */
export function TaxYears({ from, plan, atOnce, limit, onLimit, lastWages, onLastWages, most = MOST }: TaxYearsProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const held = useRef(false);
  const time = timeScale(from, plan.years.at(-1)!.year, width);
  const taxes = useGlide(plan.years.map((y) => y.added));
  const top = 72;
  const base = top + 160;
  const y = scaleLinear({ domain: [0, Math.max(atOnce, most)], range: [base, top] });
  const wide = width / time.years.length;
  const set = (v: number) => onLimit(Math.min(most, Math.max(0, Math.round(v / 1_000_00) * 1_000_00)));
  const drag = (e: PointerEvent) => held.current && set(y.invert(e.clientY - ref.current!.getBoundingClientRect().top));
  const key = (e: KeyboardEvent) => {
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10, Home: -Infinity, End: Infinity }[e.key];
    if (!by) return;
    e.preventDefault();
    set(limit + by * 1_000_00);
  };
  const first = time.years[0];
  const last = time.years.at(-1)!;
  const line = y(limit);
  // The limit is named at its right end, unless the line where the wages stop would run through the words.
  const name = `limit ${dollars(limit)}`;
  const stop = lastWages < last ? time.newYear(lastWages + 1) : 0;
  const end = width - 24;
  const long = textWidth(name, 14);
  const nameEnds = stop > end - long - 8 && stop < end + 8 ? stop - 8 : end;
  // Many years on a small screen leave less room for each amount.
  const [size, inset] = wide < textWidth("$10,000", 14) + 8 ? [12, 1] : [14, 6];
  // An amount that reaches as far as the name sends it up a line, and so does the amount for doing it all at once.
  const crowded = plan.years.some((p, i) => time.starts[i] + inset < nameEnds + 6 && time.starts[i] + inset + textWidth(dollars(p.added), size) > nameEnds - long - 6);
  const [once, onceAt] = [`${dollars(atOnce)} all at once`, y(atOnce) - 9];
  const beside = line - (crowded ? 30 : 9);
  const nameAt = atOnce > 0 && nameEnds - long < textWidth(once, 14) + 8 && Math.abs(beside - onceAt) < 18 ? onceAt - 19 : beside;

  return (
    <div ref={ref}>
      {width > 0 && (
        <svg width={width} height={base + 32} className="block select-none" role="group" aria-label={`Tax by year: ${plan.years.map((p) => `${p.year}, ${dollars(p.added)}`).join("; ")}.${atOnce > 0 ? ` Everything at once: ${dollars(atOnce)}.` : ""}`}>
          {atOnce > 0 && <rect x={1} width={wide - 3} y={y(atOnce)} height={base - y(atOnce)} fill="none" stroke={color.ink} strokeWidth={1.5} strokeDasharray="5 4" />}
          {plan.years.map((p, i) => (
            <rect key={p.year} x={time.starts[i] + 1} width={wide - 3} y={y(taxes[i])} height={Math.max(0, base - y(taxes[i]))} fill={color.sand} />
          ))}
          {/* It comes before the limit, which is the one to take hold of where the two lines cross. */}
          {lastWages <= last && (
            <Marker
              x={time.newYear(lastWages + 1)}
              to={base}
              width={width}
              text="Wages stop"
              label="Last year with wages"
              value={lastWages}
              min={first}
              max={last}
              valueText={`End of ${lastWages}`}
              onDrag={(px) => onLastWages(Math.min(last, Math.max(first, first + Math.round(px / wide) - 1)))}
              onStep={(by) => onLastWages(Math.min(last, Math.max(first, lastWages + by)))}
            />
          )}
          <g
            ref={holdTouch}
            role="slider"
            tabIndex={0}
            aria-label="Most tax in any one year"
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={most / 100}
            aria-valuenow={limit / 100}
            aria-valuetext={dollars(limit)}
            className="cursor-ns-resize"
            onKeyDown={key}
            onPointerDown={(e) => {
              held.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={drag}
            onPointerUp={() => (held.current = false)}
            onPointerCancel={() => (held.current = false)}
          >
            <rect y={line - 14} width={width} height={28} fill="transparent" />
            <line x2={width} y1={line} y2={line} stroke={color.buoy} strokeWidth={2} />
            <path d={`M${width - 17} ${line}l12 -9h5v18h-5z`} fill={color.buoy} />
            <text x={nameEnds} y={nameAt} textAnchor="end" fontSize={14} fontWeight={600} fill={color.buoy} stroke={color.paper} strokeWidth={4} paintOrder="stroke">
              {name}
            </text>
          </g>
          {plan.years.map((p, i) => {
            const bar = y(taxes[i]);
            const above = Math.min(bar, Math.abs(bar - line) < 26 ? line : base) - 9;
            // The first year's amount moves into its bar when the one for doing it all at once is in the way.
            const inside = i === 0 && atOnce > 0 && Math.abs(above - onceAt) < 19;
            if (inside && base - bar < 28) return null;
            return (
              <text key={p.year} x={time.starts[i] + inset} y={inside ? bar + 20 : above} fontSize={size} fontWeight={600} fill={color.ink} stroke={inside ? "none" : color.paper} strokeWidth={4} paintOrder="stroke" className="pointer-events-none">
                {dollars(p.added)}
              </text>
            );
          })}
          {atOnce > 0 && (
            <text x={0} y={onceAt} fontSize={14} fill={color.ink} stroke={color.paper} strokeWidth={4} paintOrder="stroke" className="pointer-events-none">
              <tspan fontWeight={640}>{dollars(atOnce)}</tspan> all at once
            </text>
          )}
          <ScaleBar stops={[...time.starts, width]} labels={time.years.map(String)} y={base} />
        </svg>
      )}
    </div>
  );
}
