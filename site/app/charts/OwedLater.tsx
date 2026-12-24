import { scaleLinear } from "@visx/scale";
import { color } from "../design.ts";
import { dollars } from "../format.ts";
import { Facts, Tip } from "../ui/Tip.tsx";
import { textWidth } from "../ui/textWidth.ts";
import { usePick } from "../ui/usePick.ts";
import { useWidth } from "../ui/useSize.ts";

export interface When {
  /** Finishes the sentence that the title begins, and comes before the amount. */
  name: string;
  /** Tax owed then, in cents. */
  owed: number;
  lines: readonly string[];
}

const TOP = 34;
const ROW = 70;
const owes = (t: When) => (t.owed ? dollars(t.owed) : "nothing");

/** The tax saved this year against the tax owed later, for each time the new shares could be sold. */
export function OwedLater({ saved, times }: { saved: number; times: readonly When[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = TOP + times.length * ROW - 14;
  const x = scaleLinear({ domain: [0, Math.max(saved, ...times.map((t) => t.owed), 1)], range: [0, width - 2] });
  const { picked, props } = usePick(times.length, (_, y) => (y < TOP - 8 || y >= height ? null : Math.min(times.length - 1, Math.max(0, Math.floor((y - TOP) / ROW)))));
  const hover = picked === null ? null : times[picked];
  const line = x(saved);
  const said = `Saved this year: ${dollars(saved)}`;
  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg width={width} height={height} className="block outline-offset-4" role="img" aria-label={`${said}. Due if they sell the new shares ${times.map((t) => `${t.name}: ${owes(t)}`).join("; ")}.`} {...props}>
          {times.map((t, i) => {
            const top = TOP + i * ROW;
            const owed = x(t.owed);
            return (
              <g key={t.name}>
                <text y={top + 14} fontSize={15} fill={color.ink}>
                  {`…${t.name}: `}
                  <tspan fontWeight={600}>{owes(t)}</tspan>
                </text>
                <rect x={0} y={top + 24} width={line} height={20} fill={color.sand} />
                {t.owed > 0 && <rect x={0} y={top + 24} width={Math.max(2, owed)} height={20} fill={color.deep} />}
                {t.owed > 0 && owed < line - 3 && <rect x={owed} y={top + 24} width={2} height={20} fill={color.paper} />}
                {picked === i && <rect x={1} y={top + 23} width={Math.max(owed, line) - 1} height={22} fill="none" stroke={color.ink} strokeWidth={2} />}
              </g>
            );
          })}
          <path d={`M${line} 22${times.map((_, i) => `M${line} ${TOP + i * ROW + 20}v28`).join("")}`} stroke={color.ink} strokeWidth={2} />
          <text x={Math.max(textWidth(said, 14), line)} y={14} textAnchor="end" fontSize={14} fontWeight={600} fill={color.ink}>
            {said}
          </text>
        </svg>
      )}
      {hover && picked !== null && (
        <Tip x={Math.max(x(hover.owed), line) / 2} y={TOP + picked * ROW + 22}>
          <Facts name={hover.owed ? `They owe ${dollars(hover.owed)}` : "They owe nothing"} lines={hover.lines} />
        </Tip>
      )}
    </div>
  );
}
