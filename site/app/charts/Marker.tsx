import type { KeyboardEvent, PointerEvent } from "react";
import { useRef } from "react";
import { color } from "../design.ts";
import { holdTouch } from "../ui/holdTouch.ts";
import { textWidth } from "../ui/textWidth.ts";

interface MarkerProps {
  x: number;
  /** Bottom of the line. */
  to: number;
  text: string;
  label: string;
  value: number;
  min: number;
  max: number;
  valueText: string;
  /** Called with a position in the chart's own pixels while the marker is dragged. */
  onDrag: (x: number) => void;
  /** Called with +1 or −1 from the arrow keys, with a bigger step from Page Up and Page Down, and with all the way to an end from Home and End. */
  onStep: (by: number) => void;
  bigStep?: number;
  /** Width of the chart, so that the label stays inside it. */
  width: number;
}

/** The magenta buoy: a line across a chart that the reader can take hold of. */
export function Marker({ x, to, text, label, value, min, max, valueText, onDrag, onStep, bigStep = 1, width }: MarkerProps) {
  const held = useRef(false);
  const move = (e: PointerEvent<SVGGElement>) => {
    if (held.current) onDrag(e.clientX - e.currentTarget.ownerSVGElement!.getBoundingClientRect().left);
  };
  const key = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: bigStep, PageDown: -bigStep, Home: min - value, End: max - value }[e.key];
    if (by === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    if (by) onStep(by);
  };
  const half = textWidth(text, 14) / 2;
  return (
    <g
      ref={holdTouch}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      className="cursor-ew-resize"
      transform={`translate(${x} 0)`}
      onKeyDown={key}
      onPointerDown={(e) => {
        held.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.stopPropagation();
      }}
      onPointerMove={move}
      onPointerUp={() => (held.current = false)}
      onPointerCancel={() => (held.current = false)}
    >
      <rect x={-22} width={44} height={to} fill="transparent" />
      <line y1={34} y2={to} stroke={color.buoy} strokeWidth={3} />
      <path d="M0 40L-9 28V21h18v7z" fill={color.buoy} />
      <text x={Math.min(0, width - x - half) + Math.max(0, half - x)} y={14} textAnchor="middle" fontSize={14} fontWeight={600} fill={color.buoy}>
        {text}
      </text>
    </g>
  );
}
