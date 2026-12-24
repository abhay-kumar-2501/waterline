import { color } from "../design.ts";
import { textWidth } from "../ui/textWidth.ts";

interface ScaleBarProps {
  /** Pixel position of the start of each stretch, and of the end of the last one. */
  stops: readonly number[];
  labels: readonly string[];
  y?: number;
}

/** The black-and-white bar along the edge of a sea chart. Here each stretch is a year, a month or a step of dollars. */
export function ScaleBar({ stops, labels, y = 0 }: ScaleBarProps) {
  return (
    <g transform={`translate(0 ${y})`}>
      {stops.slice(0, -1).map((x, i) => {
        const wide = stops[i + 1] - x;
        // Room between two labels. Nothing follows the last one.
        const gap = i < stops.length - 2 ? 6 : 0;
        return (
          <g key={i}>
            <rect x={x} width={Math.max(0, wide)} height={6} fill={i % 2 ? color.paper : color.ink} />
            {wide > textWidth(labels[i], 13) + gap && (
              <text x={x + 1} y={24} fontSize={13} fill={color.slate}>
                {labels[i]}
              </text>
            )}
          </g>
        );
      })}
      <rect x={stops[0]} width={stops[stops.length - 1] - stops[0]} height={6} fill="none" stroke={color.ink} />
    </g>
  );
}
