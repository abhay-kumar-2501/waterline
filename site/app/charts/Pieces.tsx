import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";
import { groupBy } from "es-toolkit";
import { useEffect, useMemo, useState } from "react";
import { haze, tone } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { companyName, companyOf, fundOf, lookThrough, type Exposure } from "../engine/funds.ts";
import { nameOf } from "../engine/market.ts";
import { count, dollars, mid, percent } from "../format.ts";
import { Facts, Tip } from "../ui/Tip.tsx";
import { textWidth } from "../ui/textWidth.ts";
import { useWidth } from "../ui/useSize.ts";


export interface Piece {
  id: string;
  holding: string;
  amount: number;
  company?: number;
  /** How many smaller companies this piece stands for. */
  rest?: number;
}

export interface Shade {
  name: string;
  fill: string;
  ink: string;
  has: (p: Piece) => boolean;
}
/** A portfolio taken apart: every company in it, and the pieces to draw. */
export interface Opened {
  wealth: number;
  owned: Exposure[];
  /** Companies large enough to get their own pieces. */
  named: Exposure[];
  pieces: Piece[];
  /** Dark for shares bought directly, paler the further inside something else they are. */
  shades: Shade[];
  /** The largest piece of each company, which carries its name once the pieces are together. */
  lead: ReadonlySet<string>;
}

export function openUp(holdings: readonly { ticker: string; value: number }[], cash: number): Opened {
  const owned = lookThrough(holdings);
  const named = owned.slice(0, 40);
  const pieces: Piece[] = [
    ...holdings.flatMap(({ ticker, value }): Piece[] => {
      const direct = companyOf(ticker);
      if (direct !== undefined) return [{ id: ticker, holding: ticker, company: direct, amount: value }];
      const fund = fundOf(ticker);
      if (!fund) return [{ id: ticker, holding: ticker, amount: value }];
      const inside = named.flatMap((e) => e.through.filter((t) => t.holding === ticker).map((t) => ({ id: `${ticker}-${e.company}`, holding: ticker, company: e.company, amount: t.amount })));
      return [{ id: `${ticker}-rest`, holding: ticker, rest: fund.weights.size - inside.length, amount: value - sum(inside, (p) => p.amount) }, ...inside];
    }),
    ...(cash ? [{ id: "CASH", holding: "CASH", amount: cash }] : []),
  ];
  // The two largest funds with companies in them get a shade each.
  const largest = holdings.filter((h) => companyOf(h.ticker) === undefined && fundOf(h.ticker)).toSorted((a, b) => b.value - a.value).slice(0, 2);
  const shades: Shade[] = [
    ...(pieces.some(isDirect) ? [{ name: "bought directly", fill: tone[0], ink: "text-paper", has: isDirect }] : []),
    ...largest.map(({ ticker }, i) => ({ name: `inside the ${mid(nameOf(ticker))}`, fill: tone[i + 1], ink: i ? "text-ink" : "text-paper", has: (p: Piece) => p.holding === ticker })),
    { name: largest.length > 1 ? "other funds, bonds and cash" : "bonds, cash and the rest", fill: haze, ink: "text-ink", has: () => true },
  ];
  const lead = new Set(named.map((e) => pieces.filter((p) => p.company === e.company).reduce((a, b) => (b.amount > a.amount ? b : a)).id));
  return { wealth: sum(holdings, (h) => h.value) + cash, owned, named, pieces, shades, lead };
}
const isDirect = (p: Piece) => p.company !== undefined && companyOf(p.holding) !== undefined;

export const holdingName = (ticker: string) => (ticker === "CASH" ? "Cash" : nameOf(ticker));
export const companyKey = (company: number): string => `c${company}`;
/** What a tap picks: a company, wherever it turns up, or a piece that is not one company. */
export const keyOf = (p: Piece): string => (p.company === undefined ? p.id : companyKey(p.company));

export type View = "holding" | "company";
interface Node {
  piece?: Piece;
  children?: Node[];
}
interface Placed {
  piece: Piece;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Pieces are about this much wider than high, because names are. */
const WIDER = 1.5;
/** Lays every piece out so that its area is its dollars, grouped by holding or by company. */
function layout(pieces: readonly Piece[], view: View, width: number, height: number): Placed[] {
  const groups = groupBy(pieces, (p) => (view === "holding" ? p.holding : keyOf(p)));
  const size = (list: readonly Piece[]) => sum(list, (p) => p.amount);
  const branch = (list: readonly Piece[]): Node => ({ children: list.map((piece) => ({ piece })) });
  const sorted = Object.values(groups).sort((a, b) => size(b) - size(a)).map((list) => list.toSorted((a, b) => (b.rest ? 1 : 0) - (a.rest ? 1 : 0) || b.amount - a.amount));
  const tree: Node =
    view === "holding"
      ? { children: sorted.map(branch) }
      : { children: [true, false].map((named) => ({ children: sorted.filter((list) => (list[0].company !== undefined) === named).map(branch) })) };
  const root = treemap<Node>().size([width / WIDER, height]).tile(treemapSquarify.ratio(1.15))(hierarchy(tree).sum((n) => n.piece?.amount ?? 0));
  return root.leaves().map((l) => ({ piece: l.data.piece!, x: l.x0 * WIDER, y: l.y0, w: (l.x1 - l.x0) * WIDER, h: l.y1 - l.y0 }));
}

interface PiecesProps {
  of: Opened;
  view: View;
  /** The key of what is picked. */
  picked: string;
  onPick: (key: string) => void;
}

export function Pieces({ of, view, picked, onPick }: PiecesProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [over, setOver] = useState<string | null>(null);
  const [settled, setSettled] = useState(true);
  const height = width < 600 ? 620 : 560;
  const placed = useMemo(() => new Map(layout(of.pieces, view, width, height).map((p) => [p.piece.id, p])), [of, view, width, height]);

  // Names fade while the pieces move, and come back when they have arrived.
  useEffect(() => {
    setSettled(false);
    setOver(null);
    const timer = setTimeout(() => setSettled(true), 620);
    return () => clearTimeout(timer);
  }, [view]);

  // A finger leaves its label behind until it taps somewhere else.
  useEffect(() => {
    const elsewhere = (e: globalThis.PointerEvent) => ref.current?.contains(e.target as globalThis.Node) || setOver(null);
    document.addEventListener("pointerdown", elsewhere);
    return () => document.removeEventListener("pointerdown", elsewhere);
  }, [ref]);

  const hovered = over ? placed.get(over) : undefined;
  return (
    <div ref={ref} className="relative select-none overflow-x-clip" style={{ height }} onPointerLeave={(e) => e.pointerType === "mouse" && setOver(null)}>
      {width > 0 &&
        of.pieces.map((p) => {
          const { x, y, w, h } = placed.get(p.id)!;
          const shade = of.shades.find((s) => s.has(p))!;
          const chosen = keyOf(p) === picked;
          const beside = w < 72 ? 4 : 6;
          const words = fit(label(of, p, view, chosen), w - (chosen ? 8 : 2) - 2 * beside, h - (chosen ? 10 : 6));
          return (
            <div
              key={p.id}
              onPointerEnter={(e) => e.pointerType === "mouse" && setOver(p.id)}
              onClick={() => {
                setOver(p.id);
                onPick(keyOf(p));
              }}
              style={{ left: x, top: y, width: w, height: h, zIndex: chosen ? 1 : 0 }}
              className="absolute cursor-pointer overflow-hidden p-[1px] transition-[left,top,width,height] duration-700 ease-in-out motion-reduce:transition-none"
            >
              <div style={chosen ? undefined : { background: shade.fill }} className={`h-full overflow-hidden ${chosen ? "border-[3px] border-buoy bg-blush text-ink" : shade.ink}`}>
                {words && (
                  <div style={{ fontSize: words.size, lineHeight: `${words.size + 4}px`, padding: `2px ${beside}px 0` }} className={`transition-opacity duration-200 ${settled ? "" : "opacity-0"}`}>
                    {words.name.map((line) => (
                      <span key={line} className="block whitespace-nowrap font-semibold">
                        {line}
                      </span>
                    ))}
                    {words.detail.map((line) => (
                      <span key={line} className="block whitespace-nowrap">
                        {line}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      {hovered && settled && (
        <Tip x={hovered.x + hovered.w / 2} y={hovered.y + Math.min(hovered.h, 40)} side={hovered.y < 130 ? "below" : "above"}>
          <Facts {...facts(of, hovered.piece)} />
        </Tip>
      )}
    </div>
  );
}

/** Breaks text into lines no wider than the room there is. Nothing, if a word is too long for it. */
function wrap(text: string, size: number, room: number): string[] | undefined {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    if (textWidth(word, size) > room) return undefined;
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && textWidth(longer, size) <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** As much of a label as a piece has room for: its name, a size smaller if need be, and then the rest. */
function fit([name, detail = ""]: [string, string?], width: number, height: number) {
  for (const size of [15, 13]) {
    const room = Math.floor(height / (size + 4));
    const first = name ? wrap(name, size, width) : [];
    const second = detail ? wrap(detail, size, width) : [];
    if (!first || first.length > room) continue;
    const both = second && first.length + second.length <= room ? second : [];
    if (first.length + both.length) return { size, name: first, detail: both };
  }
  return undefined;
}

function label({ lead, named, wealth }: Opened, p: Piece, view: View, chosen: boolean): [string, string?] {
  if (p.rest) return view === "holding" ? [holdingName(p.holding), `${count(p.rest)} smaller companies`] : [`${count(p.rest)} smaller companies`, `in the ${mid(holdingName(p.holding))}`];
  if (p.company === undefined) return [holdingName(p.holding), dollars(p.amount)];
  if (view === "holding") return [companyName(p.company), dollars(p.amount)];
  if (lead.has(p.id)) return [companyName(p.company), percent(named.find((e) => e.company === p.company)!.total / wealth, 1)];
  return chosen ? ["", holdingName(p.holding)] : [""];
}

function facts({ owned, wealth }: Opened, p: Piece): { name: string; lines: string[] } {
  if (p.rest) return { name: `${count(p.rest)} smaller companies`, lines: [`${dollars(p.amount)} inside the ${mid(holdingName(p.holding))}`, "Too small to draw one by one"] };
  if (p.company === undefined) return { name: holdingName(p.holding), lines: [`${dollars(p.amount)}, ${percent(p.amount / wealth, 1)} of everything`] };
  const all = owned.find((e) => e.company === p.company)!;
  const where = companyOf(p.holding) !== undefined ? "bought directly" : `inside the ${mid(holdingName(p.holding))}`;
  return { name: companyName(p.company), lines: [`${dollars(p.amount)} ${where}`, ...(all.through.length > 1 ? [`${dollars(all.total)} in all`] : [])] };
}
