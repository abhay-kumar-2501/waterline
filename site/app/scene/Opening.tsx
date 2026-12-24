import { Slider } from "radix-ui";
import { Component, lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ABOUT } from "../data/about.ts";
import { color } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { DATES, DAYS, nameOf } from "../engine/market.ts";
import { dollars, longDate, percent, plural, shares } from "../format.ts";
import { ScaleBar } from "../charts/ScaleBar.tsx";
import { Choice } from "../ui/Choice.tsx";
import { columns, frame, Tied, useArrival } from "../ui/Page.tsx";
import { Facts, Tip } from "../ui/Tip.tsx";
import { usePrefersStill } from "../ui/useMedia.ts";
import { textWidth } from "../ui/textWidth.ts";
import { useWidth } from "../ui/useSize.ts";
import { arrange, heightOf, REACH, SHORT, spread, type Bar } from "./layout.ts";
import { css, outline, reachOf, rows, shades } from "./waves.ts";

const Sea = lazy(() => import("./Sea.tsx"));
const LAST = DATES.length - 1;

/** The example's purchases above and below their price on the day they were made, from 2019 until today. */
export function Opening() {
  const heading = useArrival<HTMLHeadingElement>("Waterline");
  const [box, width] = useWidth<HTMLDivElement>();
  const [date, setDate] = useState(LAST);
  const [whole, setWhole] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setDate((d) => Math.min(LAST, d + 1)), 420);
    return () => clearInterval(timer);
  }, [playing]);
  useEffect(() => {
    if (date === LAST) setPlaying(false);
  }, [date]);

  // Sizes in pixels. On wide screens the text stands in the sky above the losses.
  const wide = width >= 1240;
  const side = Math.max(width < 600 ? 20 : 32, (width - 1240) / 2 + 32);
  const height = wide ? 640 : width >= 900 ? 480 : width >= 600 ? 430 : 372;
  const surface = Math.round(height * (wide ? 0.69 : 0.66));
  const gauge = width < 600 ? 44 : 78;
  const room = Math.max(0, width - 2 * side - gauge);
  const reach = whole ? REACH.whole : REACH.each;
  const perPixel = Math.max(reach.up / (surface - 34), reach.down / (height - surface - 50));
  const { bars, groups } = arrange(room, date, whole);
  const bar = bars.find((b) => b.id === picked && b.gain !== null);
  const up = sum(whole ? groups : bars, (b) => Math.max(0, b.gain ?? 0));
  const down = sum(whole ? groups : bars, (b) => Math.max(0, -(b.gain ?? 0)));
  const hidden = sum(arrange(room, date, false).bars, (b) => Math.max(0, -(b.gain ?? 0))) - down;

  const are = date === LAST ? "are" : "were";
  const moved = [up > 0 && `the winners ${are} up ${dollars(up)}`, down > 0 && `the losers ${are} down ${dollars(down)}`].filter((m) => typeof m === "string");

  const words = (
    <>
      <h1 ref={heading} tabIndex={-1} className={`text-balance text-display-phone font-[620] tabular-nums flared outline-none sm:text-[46px] sm:leading-[50px] ${wide ? "-mr-10" : ""}`}>
        This portfolio {up || down ? `${are === "are" ? "is" : "was"} ${up < down ? "down" : "up"} ${dollars(Math.abs(up - down))}` : "had only just begun"}.{" "}
        {down ? `Even its losses ${are} worth money.` : "It had no losses yet."}
      </h1>
      <p className="mt-5 max-w-measure text-body-phone sm:text-body">
        Waterline finds the money that investments lose without anyone noticing. Each block is one example purchase at real prices: a
        company, or a fund, which is a basket of many. Gold is worth more than it cost. Blue is worth less, but selling it can cancel tax.
        For your own,{" "}
        <a href="#tool" className="font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush">
          open the tool
        </a>
        .
      </p>
    </>
  );

  const point = (e: PointerEvent<HTMLElement>) => {
    const at = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - at.left, e.clientY - at.top];
    const near = bars.filter((b) => b.gain !== null).sort((a, b) => Math.abs(a.x + a.width / 2 - x) - Math.abs(b.x + b.width / 2 - x))[0];
    // The sky above a block belongs to nobody.
    const top = surface - Math.max(0, near?.gain ?? 0) / perPixel;
    setPicked(near && y > top - 30 ? near.id : null);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const bought = bars.filter((b) => b.gain !== null);
    const at = bought.findIndex((b) => b.id === picked);
    setPicked(bought[at < 0 ? (step > 0 ? 0 : bought.length - 1) : Math.min(bought.length - 1, Math.max(0, at + step))]?.id ?? null);
  };

  return (
    <div>
      {!wide && <div className={`${frame} pb-2 pt-10`}>{words}</div>}
      <div ref={box} className="relative overflow-hidden" style={{ height }}>
        {width > 0 && (
          <>
            <Scene bars={bars} width={width} left={side} surface={surface} perPixel={perPixel} />
            {wide && (
              <div className="absolute top-12 z-10" style={{ left: side, width: 500 }}>
                {words}
              </div>
            )}
            <div
              role="listbox"
              aria-label="Every purchase. Use the left and right arrow keys."
              aria-activedescendant={bar ? `bar-${bar.id}` : undefined}
              tabIndex={0}
              className="absolute cursor-default -outline-offset-4"
              style={{ left: side, width: room, top: 0, bottom: 0 }}
              onPointerMove={point}
              onPointerDown={point}
              onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
              onKeyDown={key}
              onBlur={() => setPicked(null)}
            >
              {bars.map((b) => b.gain !== null && <div key={b.id} id={`bar-${b.id}`} role="option" aria-selected={b.id === picked} aria-label={describe(b, whole).join(" ")} />)}
            </div>
            <Names groups={groups} left={side} room={room} picked={bar?.ticker} />
            <Gauge x={side + room + (width < 600 ? 8 : 20)} surface={surface} perPixel={perPixel} step={whole ? 50_000_00 : 25_000_00} reach={reach} brief={width < 600} />
            {bar && <Marked bar={bar} whole={whole} left={side + (whole ? groups.find((g) => g.ticker === bar.ticker)!.x : bar.x)} surface={surface} perPixel={perPixel} />}
          </>
        )}
      </div>

      <div className={`${frame} pt-5`}>
        <Dial date={date} onChange={(d) => (setPlaying(false), setDate(d))} />
        <div className={`mt-6 ${columns} gap-y-4 text-body-phone sm:text-body`}>
          <p>
            <Tied>
              Point at a block, or tap it, to see what it is. Anything in magenta is yours to change: drag the marker back in time, or{" "}
              <button type="button" onClick={() => (date === LAST && setDate(0), setPlaying(!playing))} className="font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush">
                {playing ? "pause here" : "play the seven years"}
              </button>
              .
            </Tied>
          </p>
          <p className="max-w-measure">
            <Tied>
              On {longDate(DAYS[date])}, counted{" "}
              <Choice
                label="What each block stands for"
                value={whole ? "whole" : "each"}
                onChange={(v) => setWhole(v === "whole")}
                options={[
                  { value: "each", name: "Purchase by purchase", inside: "purchase by purchase" },
                  { value: "whole", name: "Company by company", inside: "company by company" },
                ]}
              />
              , {moved.length ? moved.join(" and ") : "nothing had gained or lost yet"}.
              {whole && hidden > 0 && ` That hides ${dollars(hidden)} of losses behind profits on the same company, and most brokerage statements show it that way.`}
            </Tied>
          </p>
        </div>
      </div>
    </div>
  );
}

function describe(b: Bar, whole: boolean): string[] {
  const paid = sum(b.lots, (l) => l.cost);
  const how = whole && b.lots.length > 1 ? `Bought in ${plural(b.lots.length, "purchase")}` : `${shares(b.lots[0].shares)} shares bought ${longDate(b.lots[0].bought)}`;
  const about = ABOUT[b.ticker];
  const moved = b.gain! ? [`${b.gain! < 0 ? "Down" : "Up"} ${dollars(Math.abs(b.gain!))}, or ${percent(Math.abs(b.gain!) / paid)}.`] : [];
  return [nameOf(b.ticker), ...(about ? [`${about}.`] : []), `${how}.`, `Paid ${dollars(paid)}, worth ${dollars(paid + b.gain!)}.`, ...moved];
}

/** Outlines a block and describes it, down in the water where nothing else is written. */
function Marked({ bar, whole, left, surface, perPixel }: { bar: Bar; whole: boolean; left: number; surface: number; perPixel: number }) {
  const sunk = bar.gain! < 0;
  const high = Math.max(3, Math.abs(bar.gain!) / perPixel);
  const wide = whole ? bar.lots.length * bar.width : bar.width;
  const [name, ...lines] = describe(bar, whole);
  return (
    <>
      <div className="pointer-events-none absolute border-2 border-ink" style={{ left: left - 2, width: wide + 4, top: sunk ? surface - 1 : surface - high - 2, height: high + 3 }} />
      <Tip x={sunk ? left + wide + 12 : left + wide / 2} y={sunk ? surface + 12 : surface} side={sunk ? "right" : "below"}>
        <Facts name={name} lines={lines} />
      </Tip>
    </>
  );
}

const shortName = (ticker: string) => (SHORT[ticker] ?? nameOf(ticker)).replace("S&P 500", "S&P\u00a0500");

/** Names under the blocks: the largest first, then any others there is room for. They move aside for each other a little. */
function Names({ groups, left, room, picked }: { groups: { ticker: string; x: number; width: number; gain: number | null }[]; left: number; room: number; picked?: string }) {
  let placed: { ticker: string; wish: number; half: number; give: number; at: number }[] = [];
  const order = groups.filter((g) => g.gain !== null).sort((a, b) => Number(b.ticker === picked) - Number(a.ticker === picked) || Math.abs(b.gain!) - Math.abs(a.gain!));
  for (const { ticker, x, width } of order) {
    const half = Math.max(...shortName(ticker).split(" ").map((word) => textWidth(word, 13))) / 2 + 5;
    const more = [...placed, { ticker, wish: x + width / 2, half, give: width / 2 + 8, at: 0 }].sort((a, b) => a.wish - b.wish);
    const at = spread(more, -6, room + 6);
    if (more.every((p, i) => Math.abs(at[i] - p.wish) <= p.give)) placed = more.map((p, i) => ({ ...p, at: at[i] }));
  }
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-2 h-9">
      {placed.map((p) => (
        <span key={p.ticker} className={`absolute top-0 w-min -translate-x-1/2 text-center text-tiny !leading-[15px] text-abyss ${p.ticker === picked ? "font-semibold" : ""}`} style={{ left: left + p.at }}>
          {shortName(p.ticker)}
        </span>
      ))}
    </div>
  );
}

/** Depth marks, like the ones on a ship's hull. */
function Gauge({ x, surface, perPixel, step, reach, brief }: { x: number; surface: number; perPixel: number; step: number; reach: { up: number; down: number }; brief: boolean }) {
  const up = Math.floor(reach.up / step);
  const down = Math.floor(reach.down / step);
  const marks = Array.from({ length: up + down + 1 }, (_, i) => (i - down) * step);
  const y = (cents: number) => surface - cents / perPixel;
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full">
      {marks.slice(0, -1).map((m, i) => (
        <rect key={m} x={x} width={5} y={y(m + step)} height={step / perPixel} fill={i % 2 ? color.paper : color.ink} stroke={color.ink} />
      ))}
      {marks.map((m) => (
        <text key={m} x={x + 10} y={y(m) - (m ? 0 : 10)} dy="0.35em" fontSize={brief ? 11 : 13} fill={m > 0 ? color.slate : color.abyss}>
          {m === 0 ? (brief ? "paid" : "Paid") : brief ? `${m < 0 ? "\u2212" : ""}$${Math.abs(m) / 100_000}k` : dollars(m)}
        </text>
      ))}
    </svg>
  );
}

/** Drag through seven years, one quarter at a time. */
function Dial({ date, onChange }: { date: number; onChange: (date: number) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const days = DAYS[LAST] - DAYS[0];
  // The slider spaces quarters evenly and keeps its thumb inside the ends. Real dates are not quite even.
  const nudge = (d: number) => ((DAYS[d] - DAYS[0]) / days - d / LAST) * width - (10 - (20 * d) / LAST);
  const years = [DAYS[0], ...DAYS.flatMap((_, i) => (DATES[i].endsWith("12-31") ? [DAYS[i]] : [])), DAYS[LAST]];
  const labels = ["2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"];
  return (
    <div ref={ref}>
      <Slider.Root className="relative flex h-11 cursor-ew-resize touch-none select-none items-start" min={0} max={LAST} step={1} value={[date]} onValueChange={([v]) => onChange(v)}>
        <Slider.Track className="absolute inset-x-0 top-4 h-7">
          {width > 0 && (
            <svg width={width} height={28} aria-hidden className="block overflow-visible">
              <ScaleBar stops={years.map((d) => ((d - DAYS[0]) / days) * width)} labels={labels} />
            </svg>
          )}
        </Slider.Track>
        <Slider.Thumb className="block h-9 w-5 outline-offset-4" aria-label="Date" aria-valuetext={longDate(DAYS[date])} style={{ transform: `translateX(${nudge(date)}px)` }}>
          <svg viewBox="0 0 20 30" className="h-[30px] w-5" aria-hidden>
            <path d="M10 15L2 3V0h16v3z" fill={color.buoy} />
            <path d="M10 14v12" stroke={color.buoy} strokeWidth="3" />
          </svg>
        </Slider.Thumb>
      </Slider.Root>
    </div>
  );
}

/** The same waves as in 3D, standing still. The front row is see-through, because the blocks stand in it. */
function Waves({ width, surface, rows, front = false }: { width: number; surface: number; rows: ReturnType<typeof seaFor>; front?: boolean }) {
  return (
    <svg className="absolute inset-0 h-full w-full">
      <g transform={`translate(0 ${surface})`}>
        {rows.toReversed().map(({ row, shade }) => (
          <path key={shade} d={`M${outline(row, width)}V${front ? 2000 : 0}H-8z`} fill={shade} fillOpacity={front ? 0.4 : 1} stroke={color.paper} strokeWidth={front ? 2.5 : 1.5} />
        ))}
      </g>
    </svg>
  );
}
const seaFor = (width: number) => rows(reachOf(width)).map((row, i) => ({ row, shade: css(shades[i]) }));

/** Flat blocks first, so there is something to see at once. The 3D version replaces them when it is ready. */
function Scene({ bars, width, left, surface, perPixel }: { bars: readonly Bar[]; width: number; left: number; surface: number; perPixel: number }) {
  const still = usePrefersStill();
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(true);
  const place = useRef<HTMLDivElement>(null);
  const water = seaFor(width);
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => setRunning(e.isIntersecting));
    watch.observe(place.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={place} aria-hidden className="absolute inset-0">
      {!ready && (
        <>
          <Waves width={width} surface={surface} rows={water.slice(1)} />
          {bars.map((b) => {
            const high = Math.abs(heightOf(b.gain, perPixel));
            return <div key={b.id} className={`absolute ${(b.gain ?? 0) < 0 ? "bg-deep/75" : "bg-sand"}`} style={{ left: left + b.x, width: b.width, height: high, top: (b.gain ?? 0) < 0 ? surface : surface - high }} />;
          })}
          <Waves width={width} surface={surface} rows={water.slice(0, 1)} front />
        </>
      )}
      <Quietly>
        <Suspense fallback={null}>
          <Sea bars={bars} left={left} surface={surface} perPixel={perPixel} still={still} running={running} onReady={setReady} />
        </Suspense>
      </Quietly>
    </div>
  );
}

/** Without WebGL the flat blocks simply stay. */
class Quietly extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
