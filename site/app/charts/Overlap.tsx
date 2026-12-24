import { scaleLinear } from "@visx/scale";
import { color, tone } from "../design.ts";
import { companyName, compare, WHOLE, type Fund } from "../engine/funds.ts";
import { percent } from "../format.ts";
import { textWidth } from "../ui/textWidth.ts";
import { useWidth } from "../ui/useSize.ts";

const SAME = tone[0];
const ONLY = tone[3];

/** Two funds as two strips of equal length, slid until the money they share lines up. */
export function Overlap({ a, b, same }: { a: Fund; b: Fund; same: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const s = same / WHOLE;
  const x = scaleLinear({ domain: [0, 2 - s], range: [0, width] });
  const strip = (from: number, y: number) => (
    <g transform={`translate(0 ${y})`}>
      <rect x={x(from)} width={x(1)} height={46} fill={ONLY} />
      <rect x={x(1 - s)} width={x(s)} height={46} fill={SAME} />
    </g>
  );
  return (
    <div ref={ref}>
      {width > 0 && (
        <svg width={width} height={146} className="block" role="img" aria-label={`${percent(s, 1)} of the money in ${a.name} and ${b.name} is in the same companies.`}>
          <text y={14} fontSize={15} fontWeight={600} fill={color.ink}>
            {a.name}
          </text>
          {strip(0, 24)}
          {strip(1 - s, 73)}
          <text x={width} y={138} textAnchor="end" fontSize={15} fontWeight={600} fill={color.ink}>
            {b.name}
          </text>
          {x(s) > 60 && (
            <text x={x(1 - s / 2)} y={53} textAnchor="middle" fontSize={17} fontWeight={640} fill={color.paper}>
              {percent(s, 1)}
              {x(s) > 260 && " in the same companies"}
            </text>
          )}
        </svg>
      )}
    </div>
  );
}

const ROWS = 12;

/** The largest companies in either fund, back to back. The dark part of a bar is what both funds have. */
export function BackToBack({ a, b }: { a: Fund; b: Fund }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const rows = compare(a, b)
    .companies.sort((p, q) => Math.max(q.a, q.b) - Math.max(p.a, p.b))
    .slice(0, ROWS);
  const middle = width < 600 ? 132 : 210;
  const value = 48;
  const most = Math.max(...rows.flatMap((r) => [r.a, r.b]));
  const bar = scaleLinear({ domain: [0, most], range: [0, (width - middle) / 2 - value] });
  const row = 32;
  const left = (width - middle) / 2;
  const right = left + middle;
  const show = (w: number) => (w ? percent(w / WHOLE, 1) : "none");
  const head = (f: Fund) => (textWidth(f.name, 14) < width / 2 - 8 ? f.name : f.ticker);
  return (
    <div ref={ref}>
      {width > 0 && (
        <svg width={width} height={ROWS * row + 30} className="block" role="img" aria-label={rows.map((r) => `${companyName(r.company)}: ${show(r.a)} and ${show(r.b)}`).join("; ")}>
          <g fontSize={14} fontWeight={600} fill={color.ink}>
            <text y={14}>{head(a)}</text>
            <text x={width} y={14} textAnchor="end">
              {head(b)}
            </text>
          </g>
          {rows.map((r, i) => {
            const name = companyName(r.company);
            const most = width < 600 ? 17 : 28;
            return (
              <g key={r.company} transform={`translate(0 ${28 + i * row})`} fontSize={14}>
                <rect x={left - bar(r.a)} width={bar(r.a)} height={20} fill={ONLY} />
                <rect x={left - bar(r.same)} width={bar(r.same)} height={20} fill={SAME} />
                <rect x={right} width={bar(r.b)} height={20} fill={ONLY} />
                <rect x={right} width={bar(r.same)} height={20} fill={SAME} />
                <text x={left - bar(r.a) - 7} y={15} textAnchor="end" fill={r.a ? color.ink : color.slate}>
                  {show(r.a)}
                </text>
                <text x={right + bar(r.b) + 7} y={15} fill={r.b ? color.ink : color.slate}>
                  {show(r.b)}
                </text>
                <text x={width / 2} y={15} textAnchor="middle" fill={color.ink}>
                  {name.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
