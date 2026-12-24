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

/** For amounts that have no room to be written out. */
const short = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 3 });

type Span = readonly [from: number, to: number];
interface Labels {
  base: number;
  /** The height of the limit, and of the top of each year's bar. */
  line: number;
  bars: readonly number[];
  /** Where each year's amount and the name of the limit start and end. */
  amounts: readonly Span[];
  name: Span;
  /** The tax for doing it all at once: the top edge of its outline, and how far its words and the outline reach. */
  once?: { edge: number; to: number; box: number };
}

/** From one line of text to the next. */
const STEP = 17;
const meet = (a: Span, b: Span, gap: number) => a[0] < b[1] + gap && b[0] < a[1] + gap;
/** Whether a level line at this height would run through a text. */
const runsThrough = (height: number, text: number) => height > text - 14 && height < text + 6;

/**
 * How high each text stands, so that no line runs through it and no two of them meet. Each starts right above what it
 * names and moves up only as far as it has to. An amount can also move into its own bar, and the outline of a small tax
 * makes way for the first one.
 */
export function placeLabels({ base, line, bars, amounts, name, once }: Labels): { once: number; name: number; amounts: { y: number; inside: boolean }[]; opens: boolean } {
  const above = bars.map((bar) => Math.min(bar, Math.abs(bar - line) < 26 ? line : base) - 9);
  const fits = bars.map((bar) => base - bar >= 28 && !runsThrough(line, bar + 20) && !(once && runsThrough(once.edge, bar + 20)));
  const lowest = (heights: number[], isFree: (y: number) => boolean) => heights.sort((a, b) => b - a).find(isFree) ?? Math.min(...heights);

  const inWay = (at: number, i: number) =>
    once !== undefined && ((meet(amounts[i], [0, once.to], 6) && Math.abs(above[i] - at) < STEP) || (amounts[i][0] < once.box && runsThrough(once.edge, above[i])));
  let onceAt = 0;
  if (once) {
    const first = once.edge - 9;
    const heights = [first, line - 9, ...above.map((y) => y - STEP), Math.min(first, line - 9, ...above) - STEP].filter((y) => y <= first);
    onceAt = lowest(heights, (at) => !runsThrough(line, at) && above.every((y, i) => !meet(amounts[i], [0, once.to], 6) || Math.abs(y - at) >= STEP || (fits[i] && at <= bars[i])));
  }
  const placed = above.map((y, i) => (fits[i] && inWay(onceAt, i) ? { y: bars[i] + 20, inside: true } : { y, inside: false }));

  const beside = line - 9;
  const others = [...placed.flatMap(({ y }, i) => (meet(amounts[i], name, 6) ? [y] : [])), ...(once && meet([0, once.to], name, 8) ? [onceAt] : [])];
  const edge = once && name[0] < once.box ? once.edge : Infinity;
  const nameWith = (gap: number) => {
    const heights = [beside, edge - 9, ...others.map((y) => y - gap), Math.min(beside, edge - 9, ...others) - gap].filter((y) => y <= beside);
    return lowest(heights, (at) => !runsThrough(edge, at) && others.every((y) => Math.abs(y - at) >= STEP));
  };
  // Three lines of text on top of each other have to stand closer, to stay under the name of the marker.
  const roomy = nameWith(21);
  return { once: onceAt, name: roomy < 32 ? nameWith(STEP) : roomy, amounts: placed, opens: once !== undefined && !placed[0].inside && runsThrough(once.edge, placed[0].y) };
}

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
  const wants = (size: number) => Math.max(...plan.years.map((p) => textWidth(dollars(p.added), size)));
  const [size, inset] = wide < Math.max(textWidth("$10,000", 14), wants(14)) + 8 ? [12, 1] : [14, 6];
  const amounts = plan.years.map((p) => (wants(size) + inset + 2 > wide ? short.format(p.added / 100).replace("-", "\u2212") : dollars(p.added)));
  const once = `${dollars(atOnce)} all at once`;
  const at = placeLabels({
    base,
    line,
    bars: taxes.map((t) => Math.min(base, y(t))),
    amounts: amounts.map((text, i) => [time.starts[i] + inset, time.starts[i] + inset + textWidth(text, size)]),
    name: [nameEnds - long, nameEnds],
    once: atOnce > 0 ? { edge: y(atOnce), to: textWidth(once, 14), box: wide } : undefined,
  });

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
            <text x={nameEnds} y={at.name} textAnchor="end" fontSize={14} fontWeight={600} fill={color.buoy} stroke={color.paper} strokeWidth={4} paintOrder="stroke">
              {name}
            </text>
          </g>
          {at.opens && <rect x={inset - 4} y={y(atOnce) - 2} width={textWidth(amounts[0], size) + 8} height={4} fill={color.paper} />}
          {plan.years.map((p, i) => {
            const { y, inside } = at.amounts[i];
            return (
              <text key={p.year} x={time.starts[i] + inset} y={y} fontSize={size} fontWeight={600} fill={color.ink} stroke={inside ? "none" : color.paper} strokeWidth={4} paintOrder="stroke" className="pointer-events-none">
                {amounts[i]}
              </text>
            );
          })}
          {atOnce > 0 && (
            <text x={0} y={at.once} fontSize={14} fill={color.ink} stroke={color.paper} strokeWidth={4} paintOrder="stroke" className="pointer-events-none">
              <tspan fontWeight={640}>{dollars(atOnce)}</tspan> all at once
            </text>
          )}
          <ScaleBar stops={[...time.starts, width]} labels={time.years.map(String)} y={base} />
        </svg>
      )}
    </div>
  );
}
