import { scaleLinear } from "@visx/scale";
import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { start } from "../choices.ts";
import { planFor } from "../data/example.ts";
import { color, haze, onTone, tone } from "../design.ts";
import { day, yearOf, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { nameOf } from "../engine/market.ts";
import { BONDS, investedIn, type Plan, type PlanInput } from "../engine/plan.ts";
import { stages, type Band } from "../engine/stages.ts";
import { openingPlan } from "../engine/story.ts";
import { dollars, monthDay, percent, rate, shortMonthDay } from "../format.ts";
import { Facts, Tip } from "../ui/Tip.tsx";
import { useGlide } from "../ui/useGlide.ts";
import { textWidth } from "../ui/textWidth.ts";
import { useWidth } from "../ui/useSize.ts";
import { Marker } from "./Marker.tsx";
import { ScaleBar } from "./ScaleBar.tsx";

/** Both charts on the page share this scale: from the start of the first year to the end of the last. */
export const timeScale = (from: Day, finish: number, width: number) => {
  const first = yearOf(from);
  const newYear = (y: number) => day(`${y}-01-01`);
  const x = scaleLinear({ domain: [newYear(first), newYear(finish + 1)], range: [0, width] });
  const years = Array.from({ length: finish - first + 1 }, (_, i) => first + i);
  return { x, years, starts: years.map((y) => x(newYear(y))), end: width, newYear: (y: number) => x(newYear(y)) };
};

export const UNTAXED = "#cbd6de";
const TONES = { reserve: haze, cash: "#e9eef2", untaxed: UNTAXED, loss: color.water, profit: color.sand };
const fillOf = (b: Band, goal: string[]) => (b.kind === "goal" ? tone[goal.indexOf(b.ticker)] : TONES[b.kind]);
const title = (b: Band) =>
  b.kind === "cash" ? "Cash to invest" : b.kind === "reserve" ? "Cash kept for surprises" : b.kind === "untaxed" ? `${nameOf(b.ticker)}, in a retirement account` : b.kind === "goal" && b.ticker === BONDS ? "US bond funds" : nameOf(b.ticker);

/** Holdings that last longest in the opening plan go furthest from the line. The order never changes after that. */
const LASTING = new Map(stages(planFor(start.move), openingPlan).bands.map((b) => [b.id, sum(b.values.slice(1), (v) => v)]));
const moving = (b: Band) => b.kind === "loss" || b.kind === "profit";

interface MoveChartProps {
  input: PlanInput;
  plan: Plan;
  /** Which of the plan's dates the reader is looking at. */
  picked: number;
  onPick: (date: number) => void;
}

/** Every dollar in all the accounts, from today to the end of the plan. Money moves on a few dates, from the top part to the bottom. */
export function MoveChart({ input, plan, picked, onPick }: MoveChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [over, setOver] = useState<{ stage: number; band: number } | null>(null);
  const { bands, placed } = useMemo(() => {
    const all = stages(input, plan);
    return { ...all, bands: all.bands.toSorted((a, b) => (a.kind === b.kind && moving(a) ? (LASTING.get(a.id) ?? 0) - (LASTING.get(b.id) ?? 0) : 0)) };
  }, [input, plan]);
  const count = placed.length;
  const flat = useGlide(bands.flatMap((b) => b.values));
  const values = bands.map((_, i) => flat.slice(i * count, (i + 1) * count));

  const narrow = width < 600;
  const top = 48;
  const base = top + (narrow ? 330 : 420);
  const total = sum(bands, (b) => b.values[0]);
  const y = scaleLinear({ domain: [0, total], range: [base, top] });
  const time = timeScale(input.from, plan.years.at(-1)!.year, width);
  const dates = plan.years.map((p) => time.x(p.on));
  const edges = [0, ...dates, width];

  // The money that stays is stacked from the bottom and the money that moves from the top, so neither jumps about.
  const low = values.map((_, i) => Array.from({ length: count }, (_, s) => sum(values.slice(0, i), (v) => v[s])));
  const settled = bands.filter((b) => b.kind === "goal" || b.kind === "reserve").length;
  const line = Array.from({ length: count }, (_, s) => sum(values.slice(0, settled), (v) => v[s]));
  const goal = Object.keys(input.goal);

  const under = (e: PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const [px, py] = [e.clientX - box.left, e.clientY - box.top];
    const stage = Math.min(Math.max(0, edges.findLastIndex((x) => px >= x)), count - 1);
    const at = y.invert(py);
    const band = bands.findIndex((_, i) => at >= low[i][stage] && at < low[i][stage] + values[i][stage]);
    return band < 0 ? null : { stage, band };
  };
  const nearest = (px: number) => dates.reduce((best, x, i) => (Math.abs(x - px) < Math.abs(dates[best] - px) ? i : best), 0);
  /** Moving the marker puts away what a tap brought up. */
  const go = (date: number) => {
    setOver(null);
    onPick(date);
  };
  /** A click also picks the date. A finger only asks what a band is, and a second tap puts the answer away. */
  const press = (e: PointerEvent) => {
    const hit = under(e);
    if (e.pointerType === "mouse") onPick(nearest(e.clientX - ref.current!.getBoundingClientRect().left));
    setOver(e.pointerType !== "mouse" && hit && hit.stage === over?.stage && hit.band === over.band ? null : hit);
  };
  /** Left and right go through the dates, up and down through the bands there are on that date. */
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") return setOver(null);
    const [across, up] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [];
    if (across === undefined || up === undefined) return;
    e.preventDefault();
    const stage = Math.min(count - 1, Math.max(0, (over?.stage ?? 0) + (over ? across : 0)));
    const there = bands.flatMap((b, i) => (b.values[stage] > 0 ? [i] : []));
    const now = over ? there.findLastIndex((i) => i <= over.band) : -1;
    setOver({ stage, band: there[Math.min(there.length - 1, Math.max(0, now + (over ? up : 1)))] });
  };
  const hover = over && { ...over, b: bands[over.band] };

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg width={width} height={base + 32} className="block select-none" role="group" aria-label={`From ${percent(placed[0])} of the money in the right place today to ${percent(placed.at(-1)!)} by ${plan.years.at(-1)!.year}.`}>
          <g
            role="img"
            tabIndex={0}
            aria-label="Every holding on each date. Use the arrow keys to read them."
            className="outline-offset-2"
            onPointerMove={(e) => e.pointerType === "mouse" && setOver(under(e))}
            onPointerDown={press}
            onPointerLeave={(e) => e.pointerType === "mouse" && setOver(null)}
            onKeyDown={key}
            onBlur={() => setOver(null)}
          >
            {bands.map((b, i) => (
              <path key={b.id} d={ribbon(edges, low[i].map(y), low[i].map((v, s) => y(v + values[i][s])))} fill={fillOf(b, goal)} stroke={color.paper} strokeWidth={b.kind === "loss" ? 0.75 : 1.5} />
            ))}
          </g>
          <path d={edge(edges, line.map(y))} fill="none" stroke={color.ink} strokeWidth={2.5} />
          {hover && <path d={ribbon(edges, low[hover.band].map(y), low[hover.band].map((v, s) => y(v + values[hover.band][s])))} fill="none" stroke={color.ink} strokeWidth={2} className="pointer-events-none" />}
          <g className="pointer-events-none">
            {bands.map((b, i) => {
              // The baseline for text between two points, if the band is high enough all the way and the marker is not there.
              const spot = (from: number, to: number) => {
                const under = edges.slice(0, -1).flatMap((x, s) => (x < to && edges[s + 1] > from ? [s] : []));
                const [ceiling, floor] = [Math.max(...under.map((s) => y(low[i][s] + values[i][s]))), Math.min(...under.map((s) => y(low[i][s])))];
                return floor - ceiling >= 17 && (dates[picked] < from - 6 || dates[picked] > to + 6) ? (ceiling + floor) / 2 + 5 : undefined;
              };
              const [name, part] = [title(b), percent(b.values.at(-1)! / investedIn(input))];
              const start = textWidth(name, 14) < dates[0] - 14 ? spot(10, dates[0] - 14) : undefined;
              const end = b.kind === "goal" ? [`${name}, `, ""].map((before) => ({ before, at: spot(width - 14 - textWidth(before + part, 14), width) })).find((e) => e.at) : undefined;
              // With the marker in its way, the name goes to the left of it.
              const left = dates[picked] - 10 - textWidth(name, 14);
              const beside = b.kind === "goal" && !end?.before && dates[picked] > width - 20 - textWidth(`${name}, ${part}`, 14) && (!start || left > dates[0]) ? spot(left, dates[picked] - 10) : undefined;
              return (
                <g key={b.id} fontSize={14} fill={b.kind === "goal" ? onTone[goal.indexOf(b.ticker)] : color.ink}>
                  {start && (
                    <text x={10} y={start}>
                      {name}
                    </text>
                  )}
                  {beside && (
                    <text x={dates[picked] - 10} y={beside} textAnchor="end">
                      {name}
                    </text>
                  )}
                  {end && (
                    <text x={width - 10} y={end.at} textAnchor="end">
                      {end.before}
                      <tspan fontWeight={640}>{part}</tspan>
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          {placed.map((p, s) => {
            const room = edges[s + 1] - edges[s];
            const part = percent(Math.floor(p * 1000 + 0.5) / 1000);
            const size = room < 57 ? 13 : 16;
            // The marker's flag needs its share of the room on the side where it stands.
            const [before, behind] = [!s ? 0 : picked === s - 1 ? 11 : 2, textWidth(part, size) + (picked === s ? 11 : 2)];
            return before + behind <= room ? (
              <text key={s} x={edges[s] + (s ? Math.max(before, Math.min(14, room - behind)) : 0)} y={38} fontSize={size} fontWeight={640} fill={color.ink}>
                {part}
                {room > 180 && <tspan fontWeight={400}>{s ? " in place" : " in place today"}</tspan>}
              </text>
            ) : null;
          })}
          <ScaleBar stops={[...time.starts, width]} labels={time.years.map(String)} y={base} />
          <Marker
            x={dates[picked]}
            to={base}
            width={width}
            text={shortMonthDay(plan.years[picked].on)}
            label="Trading day to look at"
            value={picked}
            min={0}
            max={dates.length - 1}
            valueText={monthDay(plan.years[picked].on)}
            onDrag={(px) => go(nearest(px))}
            onStep={(by) => go(Math.min(dates.length - 1, Math.max(0, picked + by)))}
          />
        </svg>
      )}
      {hover && (
        <Tip x={(edges[hover.stage] + edges[hover.stage + 1]) / 2} y={y(low[hover.band][hover.stage] + values[hover.band][hover.stage])}>
          <Facts name={title(hover.b)} lines={facts(hover.b, hover.stage, input, plan)} />
        </Tip>
      )}
    </div>
  );
}

function facts(b: Band, stage: number, input: PlanInput, plan: Plan): string[] {
  const change = stage ? b.values[stage] - b.values[stage - 1] : 0;
  const why = { loss: "Worth less than it cost", profit: "Worth more than it cost", untaxed: "Selling here is not taxed", goal: `${rate(input.goal[b.ticker])} of the money belongs here`, cash: "Waiting to be invested", reserve: "Never invested" }[b.kind];
  return [
    `${dollars(b.values[stage])} ${stage ? `from ${monthDay(plan.years[stage - 1].on)}` : "today"}`,
    ...(Math.abs(change) >= 100_00 ? [`${dollars(Math.abs(change))} ${change > 0 ? (b.kind === "cash" ? "added" : "bought") : b.kind === "cash" ? "invested" : "sold"} on that date`] : []),
    why,
  ];
}

/** Holds its level between dates and bends to the next one around each date, from left to right or back again. */
function track(edges: readonly number[], levels: readonly number[], back = false): string {
  const parts = levels.slice(1).map((after, i) => {
    const before = levels[i];
    const x = edges[i + 1];
    const half = Math.min(20, 0.36 * Math.min(x - edges[i], edges[i + 2] - x));
    return back ? `H${x + half}C${x} ${after} ${x} ${before} ${x - half} ${before}` : `H${x - half}C${x} ${before} ${x} ${after} ${x + half} ${after}`;
  });
  return `${(back ? parts.reverse() : parts).join("")}H${back ? edges[0] : edges.at(-1)}`;
}
const edge = (edges: readonly number[], levels: readonly number[]) => `M${edges[0]} ${levels[0]}${track(edges, levels)}`;
const ribbon = (edges: readonly number[], low: readonly number[], high: readonly number[]) => `${edge(edges, high)}V${low.at(-1)}${track(edges, low, true)}Z`;
