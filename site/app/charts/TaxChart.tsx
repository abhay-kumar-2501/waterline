import { scaleLinear } from "@visx/scale";
import { useId } from "react";
import { color, tone } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { LAW, SURTAX } from "../engine/law.ts";
import { slices, type Slice, type Source } from "../engine/slices.ts";
import type { Return } from "../engine/tax.ts";
import { dollars, rate } from "../format.ts";
import { Facts, Tip } from "../ui/Tip.tsx";
import { textWidth } from "../ui/textWidth.ts";
import { usePick } from "../ui/usePick.ts";
import { useWidth } from "../ui/useSize.ts";
import { ScaleBar } from "./ScaleBar.tsx";

type Kind = "wages" | "payouts" | "profit";
const KINDS: Kind[] = ["wages", "payouts", "profit"];
const KIND: Record<Source, Kind> = { wages: "wages", interest: "payouts", dividends: "payouts", gains: "profit" };
const NAME: Record<Kind, string> = { wages: "Wages", payouts: "Dividends", profit: "Profit from sales" };
const FILL: Record<Kind, string> = { wages: tone[3], payouts: "#efd08c", profit: color.sand };

/** Income from left to right in cents, tax rate from bottom to top in thousandths, so that area is tax. */
export interface Block {
  kind: Kind;
  from: number;
  to: number;
  rate: number;
  /** The extra tax on investment income, drawn on top. */
  extra: number;
}
const wide = (s: { from: number; to: number }) => s.to - s.from;
const full = (b?: { rate: number; extra: number }) => (b ? b.rate + b.extra : 0);
const ofKind = (all: readonly Slice[], kind: Kind) => all.filter((s) => KIND[s.source] === kind);

/**
 * A tax year as blocks, before and after some losses. Each kind of income keeps its place, so that only what is
 * cancelled changes. Dividends and interest meet several rates in narrow steps, and are drawn as one block at their average.
 */
export function blocks(before: Return, after: Return): [Block[], Block[]] {
  const [was, is] = [before, after].map((r) => slices(r).slices);
  const starts = {} as Record<Kind, number>;
  let at = 0;
  for (const kind of KINDS) {
    starts[kind] = at;
    at += sum(ofKind(was, kind), wide);
  }
  const drawn = (all: readonly Slice[]) =>
    KINDS.flatMap((kind): Block[] => {
      const parts = ofKind(all, kind);
      if (kind === "payouts") {
        const [from, to] = [starts.payouts, starts.profit];
        return to > from ? [{ kind, from, to, rate: sum(parts, (s) => wide(s) * (s.rate + s.surtax)) / (to - from), extra: 0 }] : [];
      }
      const out: Block[] = [];
      let from = starts[kind];
      for (const s of parts) {
        const last = out.at(-1);
        const to = from + wide(s);
        if (last && last.rate === s.rate && last.extra === s.surtax) last.to = to;
        else out.push({ kind, from, to, rate: s.rate, extra: s.surtax });
        from = to;
      }
      return out;
    });
  return [drawn(was), drawn(is)];
}
const at = (all: readonly Block[], x: number) => all.find((b) => x >= b.from && x < b.to);

export function TaxChart({ before, after }: { before: Return; after: Return }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const stripes = useId();
  const [was, is] = blocks(before, after);
  const height = width < 500 ? 260 : 330;
  const base = height - 34;
  const most = Math.max(was.at(-1)?.to ?? 0, 100_000_00);
  const x = scaleLinear({ domain: [0, most], range: [0, width] });
  const y = scaleLinear({ domain: [0, Math.max(...was.map(full), 240)], range: [base, 52] });
  const { picked, props } = usePick(was.length, (px) => {
    const i = was.findIndex((b) => x.invert(px) < b.to);
    return i < 0 ? null : i;
  });

  // Cut both drawings at every edge, so the difference between them is exact.
  const edges = [...new Set([...was, ...is].flatMap((b) => [b.from, b.to]))].sort((a, b) => a - b);
  const removed = edges.slice(0, -1).flatMap((from, i) => {
    const b = at(was, from);
    const now = full(at(is, from));
    return b && full(b) - now > 0.01 ? [{ from, to: edges[i + 1], low: now, high: full(b), kind: b.kind }] : [];
  });
  const box = (from: number, to: number, low: number, high: number) => ({ x: x(from), width: Math.max(0, x(to) - x(from)), y: y(high), height: Math.max(0, y(low) - y(high)) });

  const step = [25_000_00, 50_000_00, 100_000_00, 200_000_00, 250_000_00, 500_000_00, 1_000_000_00].find((s) => x(s) > 84) ?? 2_000_000_00;
  const stops = Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step);
  // Income without tax has no height, so its name stands on the ground.
  const untaxed = was.filter((b) => !full(b) && x(b.to) - x(b.from) > 24).map((b) => ({ text: b.kind === "profit" ? "Profit taxed at 0%" : "Untaxed", x: x((b.from + b.to) / 2), y: base }));
  const names = nameplates(
    [
      ...untaxed,
      ...KINDS.flatMap((kind) => {
        const parts = was.filter((b) => b.kind === kind && full(b) > 0);
        if (!parts.length || x(parts.at(-1)!.to) - x(parts[0].from) < 6) return [];
        const widest = parts.reduce((a, b) => (wide(b) > wide(a) ? b : a));
        return [{ text: NAME[kind], x: x((widest.from + widest.to) / 2), y: y(full(widest)) }];
      }),
    ],
    width,
    (left, right) => Math.min(...was.filter((b) => x(b.to) > left && x(b.from) < right).map((b) => y(full(b)))),
  );
  const isStriped = (at: number, height: number) => removed.some((r) => at >= r.from && at < r.to && height > r.low && height <= r.high);
  const hover = picked === null ? null : was[picked];

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <div {...props} role="img" aria-label={`The blocks shrink from ${dollars(area(was))} to ${dollars(area(is))} of tax. Use the arrow keys to read each part.`} className="outline-offset-4">
          <svg width={width} height={height} className="block">
            <defs>
              {KINDS.map((kind) => (
                <pattern key={kind} id={`${stripes}${kind}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="7" height="7" fill={color.paper} />
                  <rect width="2.4" height="7" fill={kind === "wages" ? tone[1] : color.dune} />
                </pattern>
              ))}
            </defs>
            {is.map((b) => (
              <rect key={b.from} {...box(b.from, b.to, 0, full(b))} fill={FILL[b.kind]} />
            ))}
            {removed.map((r) => (
              <rect key={r.from} {...box(r.from, r.to, r.low, r.high)} fill={`url(#${stripes}${r.kind})`} />
            ))}
            {was.map((b) => {
              const middle = (b.from + b.to) / 2;
              const room = x(b.to) - x(b.from) > 40;
              return (
                full(b) > 0 && (
                  <g key={b.from}>
                    <path d={`M${x(b.from)} ${base}V${y(full(b))}H${x(b.to)}V${base}`} fill="none" stroke={color.paper} strokeWidth={1.5} />
                    {b.extra > 0 && <path d={`M${x(b.from)} ${y(b.rate)}H${x(b.to)}`} stroke={color.paper} strokeWidth={2} />}
                    {b.kind !== "payouts" && room && <Rate x={x(middle)} y={y(b.rate)} text={rate(b.rate)} plate={isStriped(middle, b.rate)} />}
                    {b.extra > 0 && room && y(b.rate) - y(full(b)) > 26 && <Rate x={x(middle)} y={y(full(b))} text={`+ ${rate(b.extra)}`} plate={isStriped(middle, full(b))} />}
                  </g>
                )
              );
            })}
            {names.map((n) => (
              <g key={`${n.text}${n.x}`}>
                {n.level < n.y && <path d={`M${n.x} ${n.y - 5}V${n.level - 5}`} stroke={color.slate} />}
                <text x={n.at} y={n.level - 10} textAnchor={n.anchor} fontSize={14} fontWeight={600} fill={color.ink}>
                  {n.text}
                </text>
              </g>
            ))}
            {hover && <rect {...box(hover.from, hover.to, 0, Math.max(6, full(hover)))} fill="none" stroke={color.ink} strokeWidth={2} />}
            <ScaleBar stops={[...stops, most].map((s) => x(s))} labels={stops.map((s) => (s ? dollars(s) : "$0 of income"))} y={base} />
          </svg>
        </div>
      )}
      {hover && (
        <Tip x={x((hover.from + hover.to) / 2)} y={y(full(hover))}>
          <Facts {...explain(hover, before)} />
        </Tip>
      )}
    </div>
  );
}

const area = (all: readonly Block[]) => sum(all, (b) => (wide(b) * full(b)) / 1000);

function explain(b: Block, r: Return): { name: string; lines: string[] } {
  const at = (part: { rate: number; extra: number }) => `${rate(part.rate)}${part.extra ? `, plus the extra ${rate(SURTAX)}` : ""}`;
  const tax = dollars((wide(b) * full(b)) / 1000);
  if (b.kind === "payouts") {
    const by = new Map<string, number>();
    for (const s of ofKind(slices(r).slices, "payouts")) {
      const how = at({ rate: s.rate, extra: s.surtax });
      by.set(how, (by.get(how) ?? 0) + wide(s));
    }
    const what = [r.dividends && `${dollars(r.dividends)} of dividends`, r.interest && `${dollars(r.interest)} of interest`].filter(Boolean).join(" and ");
    return { name: what, lines: [...[...by].map(([how, amount]) => `${dollars(amount)} is taxed at ${how}`), `Tax: ${tax}`] };
  }
  const name = `${dollars(wide(b))} of ${NAME[b.kind].toLowerCase()}`;
  const free = LAW[r.status].standardDeduction * 100;
  if (b.kind === "wages" && b.to <= free) return { name, lines: [`Not taxed. The standard deduction frees the first ${dollars(free)}.`] };
  return { name, lines: [`Taxed at ${at(b)}${full(b) ? `: ${tax}` : ""}`] };
}

interface Name {
  text: string;
  x: number;
  y: number;
}
const LINE = 18;

/**
 * Puts each name over its block, lifted clear of taller blocks and other names. `roof` is the top of the blocks between
 * two points. Every order is tried, and the one kept has no pointer running through another name, then the least lifting.
 */
function nameplates(names: Name[], width: number, roof: (left: number, right: number) => number) {
  const sized = names.map((n) => {
    const half = textWidth(n.text, 14) / 2;
    const middle = Math.min(width - half, Math.max(half, n.x));
    const anchor: "start" | "middle" | "end" = middle === n.x ? "middle" : middle < n.x ? "end" : "start";
    return { ...n, anchor, at: { start: 0, middle: n.x, end: width }[anchor], left: middle - half, right: middle + half };
  });
  const tries = orders(sized).map((order) => {
    const placed: ((typeof sized)[number] & { level: number })[] = [];
    for (const n of order) {
      let level = Math.min(n.y, roof(n.left - 4, n.right + 4));
      const touching = () => placed.find((p) => n.left < p.right + 8 && n.right > p.left - 8 && Math.abs(level - p.level) < LINE);
      for (let other = touching(); other; other = touching()) level = other.level - LINE;
      placed.push({ ...n, level });
    }
    const crossed = placed.filter((p) => placed.some((q) => q.level > p.level && p.x > q.left - 4 && p.x < q.right + 4)).length;
    return { placed, cost: crossed * 1000 + placed.reduce((a, p) => a + p.y - p.level, 0) };
  });
  return tries.reduce((a, b) => (b.cost < a.cost ? b : a)).placed;
}

const orders = <T,>(items: readonly T[]): T[][] => (items.length < 2 ? [[...items]] : items.flatMap((x, i) => orders(items.toSpliced(i, 1)).map((rest) => [x, ...rest])));

/** A rate at the top of its block. On stripes it gets a plate, so that it can be read. */
const Rate = ({ x, y, text, plate }: { x: number; y: number; text: string; plate: boolean }) => (
  <g>
    {plate && <rect x={x - textWidth(text, 13) / 2 - 6} y={y + 5} width={textWidth(text, 13) + 12} height={20} fill={color.paper} />}
    <text x={x} y={y + 19.5} textAnchor="middle" fontSize={13} fill={color.ink}>
      {text}
    </text>
  </g>
);
