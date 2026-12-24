import { scaleLinear } from "@visx/scale";
import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { color } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { dollars } from "../format.ts";
import { holdTouch } from "../ui/holdTouch.ts";
import { Tip } from "../ui/Tip.tsx";
import { textWidth } from "../ui/textWidth.ts";
import { usePick } from "../ui/usePick.ts";
import { useWidth } from "../ui/useSize.ts";

export interface Bar {
  id: string;
  /** Amounts in cents, from the bottom up, in the same order as `fills`. */
  parts: readonly number[];
  /** The family from the other pages. */
  known: boolean;
}

interface FleetProps {
  bars: readonly Bar[];
  fills: readonly string[];
  label: string;
  tip: (bar: Bar) => ReactNode;
  onOpen?: (id: string) => void;
  /** A line across the chart that decides who counts. */
  line?: { at: number; min: number; max: number; step: number; label: string; onChange: (at: number) => void };
  /** Said over the bars that have no height. */
  nothing?: string;
}

const TOP = 30;

/** One thin bar for every family, tallest first. */
export function Fleet({ bars, fills, label, tip, onOpen, line, nothing }: FleetProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  /** Where the line was taken hold of, and whether it has been dragged since. */
  const held = useRef<{ y: number; dragged: boolean } | null>(null);
  const high = width < 600 ? 250 : 330;
  const base = high - 4;
  const total = (b: Bar) => sum(b.parts, (p) => p);
  const most = Math.max(...bars.map(total), 1);
  const y = scaleLinear({ domain: [0, most], range: [base, TOP] });
  const wide = width / bars.length;
  const gap = wide > 5 ? 1.5 : wide > 3 ? 1 : 0.4;
  const step = [100, 200, 500, 1_000, 2_000, 2_500, 5_000, 10_000, 20_000, 25_000, 50_000].find((s) => most / (s * 100) <= 4) ?? 100_000;
  const grid = Array.from({ length: Math.floor(most / (step * 100)) }, (_, i) => (i + 1) * step * 100);
  const known = bars.findIndex((b) => b.known);
  const words = known < 0 ? null : place((known + 0.5) * wide, y(total(bars[known])), width);
  /** The bar under a point. The words over one bar stand for that bar, wherever they reach. */
  const at = (px: number, py: number) =>
    px < 0 || px >= width ? null : words && px >= words.left && px <= words.right && py >= words.top && py <= words.bottom ? known : Math.floor(px / wide);
  const { picked, props } = usePick(bars.length, at);
  const open = (e: MouseEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const bar = at(e.clientX - box.left, e.clientY - box.top);
    if (bar !== null) onOpen?.(bars[bar].id);
  };
  const empty = bars.findIndex((b) => total(b) === 0);
  const zero = nothing && empty >= 0 ? bracket(nothing, empty * wide, width, base, (from) => y(total(bars[Math.max(0, Math.floor(from / wide))]))) : null;
  const hover = picked === null ? null : bars[picked];
  const under = line ? y(line.at) : 0;

  const drag = (e: PointerEvent) => {
    if (!held.current || !line) return;
    held.current.dragged ||= Math.abs(e.clientY - held.current.y) > 4;
    if (!held.current.dragged) return;
    const amount = y.invert(e.clientY - ref.current!.getBoundingClientRect().top);
    line.onChange(Math.min(line.max, Math.max(line.min, Math.round(amount / line.step) * line.step)));
  };
  const key = (e: KeyboardEvent) => {
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5, Home: -Infinity, End: Infinity }[e.key];
    if (!by || !line) return;
    e.preventDefault();
    e.stopPropagation();
    line.onChange(Math.min(line.max, Math.max(line.min, line.at + by * line.step)));
  };

  return (
    <div ref={ref} className="relative" style={{ height: high }}>
      {width > 0 && (
        <svg width={width} height={high} role={line ? "group" : "img"} aria-label={label} {...props} onClick={open} className={`block select-none outline-offset-4 ${onOpen && hover ? "cursor-pointer" : ""}`}>
          {grid.map((g) => (
            <g key={g}>
              <line x2={width} y1={y(g)} y2={y(g)} stroke={color.line} />
              {/* The line and the words over the bracket come first. */}
              {!(line && Math.abs(under - y(g) + 9) < 18) && !(zero && Math.abs(zero.line - y(g) + 5) < 16 && zero.right > width - textWidth(dollars(g), 13) - 6) && (
                <text x={width} y={y(g) - 5} textAnchor="end" fontSize={13} fill={color.slate}>
                  {dollars(g)}
                </text>
              )}
            </g>
          ))}
          {bars.map((b, i) => {
            const counts = !line || total(b) >= line.at;
            let from = 0;
            return (
              <g key={b.id} opacity={counts ? 1 : 0.38}>
                {b.parts.map((part, p) => {
                  const [low, top] = [y(from), y((from += part))];
                  return part > 0 && <rect key={p} x={i * wide} width={wide - gap} y={top} height={Math.max(0.75, low - top)} fill={fills[p]} />;
                })}
                {picked === i && <rect x={i * wide - 1} width={wide - gap + 2} y={y(total(b)) - 1} height={base - y(total(b)) + 2} fill="none" stroke={color.ink} strokeWidth={2} />}
              </g>
            );
          })}
          <line x2={width} y1={base} y2={base} stroke={color.ink} strokeWidth={2} />
          {words && <Known {...words} />}
          {zero && <Nothing {...zero} />}
          {line && (
            <g
              ref={holdTouch}
              role="slider"
              tabIndex={0}
              aria-label={line.label}
              aria-orientation="vertical"
              aria-valuemin={line.min / 100}
              aria-valuemax={line.max / 100}
              aria-valuenow={line.at / 100}
              aria-valuetext={dollars(line.at)}
              className="cursor-ns-resize"
              onKeyDown={key}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                held.current = { y: e.clientY, dragged: false };
                e.currentTarget.setPointerCapture(e.pointerId);
                e.stopPropagation();
              }}
              onPointerMove={(e) => {
                e.stopPropagation();
                drag(e);
              }}
              onPointerUp={(e) => {
                // On a phone the line covers much of the low bars, so a tap on it that drags nothing is meant for the bar.
                if (held.current && !held.current.dragged && e.pointerType !== "mouse") open(e);
                held.current = null;
              }}
              onPointerCancel={() => (held.current = null)}
            >
              <rect y={under - 7} width={width} height={14} fill="transparent" />
              <rect y={under - 16} width={width} height={32} fill="transparent" className="hidden pointer-coarse:block" />
              <line x2={width} y1={under} y2={under} stroke={color.buoy} strokeWidth={3} />
              <path d={`M${width} ${under - 9}h-7l-11 9l11 9h7z`} fill={color.buoy} />
            </g>
          )}
        </svg>
      )}
      {hover && picked !== null && (
        <Tip x={(picked + 0.5) * wide} y={y(total(hover))}>
          {tip(hover)}
        </Tip>
      )}
    </div>
  );
}

/** Where a bracket over the bars without any height goes. Its words sit clear of the bars beside it. */
function bracket(text: string, from: number, to: number, base: number, roof: (from: number) => number) {
  const wide = textWidth(text, 14);
  const middle = Math.min((from + to) / 2, to - wide / 2);
  const line = Math.min(base - 22, middle - wide / 2 < from ? roof(middle - wide / 2 - 4) - 8 : base);
  return { text, from, to, base, middle, line, right: middle + wide / 2 };
}
const Nothing = ({ text, from, to, base, middle, line }: ReturnType<typeof bracket>) => (
  <g>
    <path d={`M${from} ${base - 7}V${base - 14}H${to - 1}V${base - 7}`} fill="none" stroke={color.ink} />
    {line < base - 30 && <path d={`M${(from + to) / 2} ${base - 14}V${line + 5}`} stroke={color.ink} />}
    <text x={middle} y={line} textAnchor="middle" fontSize={14} fontWeight={600} fill={color.ink}>
      {text}
    </text>
  </g>
);

const KNOWN = "The family you know";
/** Where the words over a bar go: to the right of it, or to the left where there is no room. */
function place(x: number, y: number, width: number) {
  const long = textWidth(KNOWN, 14);
  const right = x + 14 + long < width;
  const left = right ? x + 13 : x - 13 - long;
  return { x, y, side: right ? 1 : -1, left, right: left + long, top: y - 36, bottom: y - 14 };
}
const Known = ({ x, y, side }: ReturnType<typeof place>) => (
  <g>
    <path d={`M${x} ${y - 3}V${y - 26}H${x + 9 * side}`} fill="none" stroke={color.ink} />
    <text x={x + 13 * side} y={y - 21} textAnchor={side > 0 ? "start" : "end"} fontSize={14} fontWeight={600} fill={color.ink} stroke={color.paper} strokeWidth={4} paintOrder="stroke">
      {KNOWN}
    </text>
  </g>
);
