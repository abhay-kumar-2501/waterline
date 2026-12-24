import { scaleLinear } from "@visx/scale";
import { color } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { dollars } from "../format.ts";
import { Facts, Tip } from "../ui/Tip.tsx";
import { textWidth } from "../ui/textWidth.ts";
import { usePick } from "../ui/usePick.ts";
import { useWidth } from "../ui/useSize.ts";
import { ScaleBar } from "./ScaleBar.tsx";

export interface Result {
  id: string;
  name: string;
  /** Profit, or a loss when negative, in cents. */
  amount: number;
  about: string;
}

const HIGH = 62;
const TOP = 26;

/** Profits standing on the waterline and losses hanging under it, all to one scale. */
export function AboveBelow({ results }: { results: readonly Result[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const up = results.filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount);
  const down = results.filter((r) => r.amount < 0).sort((a, b) => a.amount - b.amount);
  const [won, lost] = [up, down].map((side) => sum(side, (r) => Math.abs(r.amount)));
  const most = Math.max(won, lost, 1);
  const x = scaleLinear({ domain: [0, most], range: [0, width] });
  const line = TOP + HIGH;
  const place = (side: readonly Result[], y: number) => {
    let at = 0;
    return side.map((r) => {
      const from = x(at);
      at += Math.abs(r.amount);
      return { ...r, y, from, wide: x(at) - from };
    });
  };
  const blocks = [...place(up, TOP), ...place(down, line)];
  const { picked, props } = usePick(blocks.length, (px, py) => {
    const i = blocks.findIndex((b) => px >= b.from && px < b.from + b.wide && py >= b.y && py < b.y + HIGH);
    return i < 0 ? null : i;
  });
  const hover = picked === null ? null : blocks[picked];
  const step = [1, 2.5, 5, 10, 25, 50, 100, 250, 500, 1000].map((k) => k * 1_000_00).find((s) => x(s) > 84) ?? 2_500_000_00;
  const stops = Array.from({ length: Math.min(40, Math.floor(most / step) + 1) }, (_, i) => i * step);
  const below = line + HIGH;

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <div {...props} role="img" aria-label={`Profits of ${dollars(won)} above the line, losses of ${dollars(lost)} below it. Use the arrow keys to read each purchase.`} className="outline-offset-4">
          <svg width={width} height={below + 60} className="block">
            <text y={16} fontSize={14} fontWeight={600} fill={color.ink}>
              {won ? `${dollars(won)} up` : "Nothing is up"}
            </text>
            {blocks.map((b, i) => (
              <g key={b.id}>
                <rect x={b.from} y={b.y} width={Math.max(0.5, b.wide - 1)} height={HIGH} fill={b.amount > 0 ? color.sand : color.water} stroke={picked === i ? color.ink : "none"} strokeWidth={2} />
                {b.wide > textWidth(b.name, 13) + 16 && (
                  <text x={b.from + 8} y={b.y + HIGH / 2 + 5} fontSize={13} fill={color.ink}>
                    {b.name}
                  </text>
                )}
              </g>
            ))}
            <line x2={width} y1={line} y2={line} stroke={color.ink} strokeWidth={2} />
            <text y={below + 20} fontSize={14} fontWeight={600} fill={color.ink}>
              {lost ? `${dollars(lost)} down` : "Nothing is down"}
            </text>
            <ScaleBar stops={[...stops, most].map((s) => x(s))} labels={stops.map((s) => dollars(s))} y={below + 34} />
          </svg>
        </div>
      )}
      {hover && (
        <Tip x={hover.from + hover.wide / 2} y={hover.y + (hover.amount > 0 ? 0 : HIGH)} side={hover.amount > 0 ? "above" : "below"}>
          <Facts name={`${hover.name}, ${hover.amount > 0 ? "up" : "down"} ${dollars(Math.abs(hover.amount))}`} lines={[hover.about]} />
        </Tip>
      )}
    </div>
  );
}
