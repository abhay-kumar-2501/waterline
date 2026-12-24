import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { AS_OF, CLOSING, COLUMNS, LETTERHEAD, ROWS } from "../data/statement.ts";
import { codeFor } from "../privacy/code.ts";
import { isKept, kindOf } from "../privacy/statement-file.ts";

/** One piece of the file: what was sent, and what is kept of it. Null means nothing is. */
interface Piece {
  sent: string;
  kept: string | null;
}
interface Line {
  /** A line of text across the page, or the cells of a table row. */
  text?: Piece;
  cells?: Piece[];
  heading?: boolean;
}

const HIGH = 34;
/** Rows to draw, enough to meet every kind there is. */
const DRAWN = [0, 1, 4, 16, 24, 27, 30, 31, 32, 37];

const removed = (sent: string): Piece => ({ sent, kept: null });
const same = (sent: string): Piece => ({ sent, kept: sent });

function keep(column: string, sent: string, key: Uint8Array): Piece {
  if (!sent) return same("");
  if (column === "Account Number") return { sent, kept: codeFor(sent, key) };
  if (column === "Account Name") return { sent, kept: kindOf(sent) === "retirement" ? "retirement" : "ordinary" };
  if (column === "Symbol" && sent.startsWith("Cash")) return { sent, kept: "Cash" };
  return isKept(column) ? same(sent) : removed(sent);
}

const linesFor = (key: Uint8Array): Line[] => [
  ...LETTERHEAD.map((sent) => ({ text: removed(sent) })),
  { text: { sent: AS_OF, kept: AS_OF.replace("Holdings as of ", "") } },
  { heading: true, cells: COLUMNS.map(same) },
  ...DRAWN.map((i) => ({ cells: ROWS[i].map((sent, c) => keep(COLUMNS[c], sent, key)) })),
  { text: removed(CLOSING) },
];
const LINES = LETTERHEAD.length + 2 + DRAWN.length + 1;
export const SHOWN = DRAWN.length;
/** With the line here only the last sentence is as it was sent. */
export const AT_REST = LINES - 1;

/** The screens a column is drawn on, and its share of the width there. */
const LAYOUT: Record<string, { on?: "sm" | "md" | "ends"; wide: string; right?: boolean }> = {
  "Account Number": { on: "sm", wide: "sm:w-[26%] md:w-[14.5%] lg:w-[13%]" },
  "Account Name": { wide: "w-[29%] sm:w-[25%] md:w-[15.5%] lg:w-[21%]" },
  Symbol: { wide: "w-[18%] sm:w-[11.5%] md:w-[6.5%] lg:w-[7%]" },
  Description: { on: "md", wide: "md:w-[12.5%] lg:w-[14%]" },
  Quantity: { on: "ends", wide: "w-[21%] md:w-[7.5%] lg:w-[6%]", right: true },
  "Cost Basis": { on: "md", wide: "md:w-[9.5%] lg:w-[9%]", right: true },
  "Date Acquired": { on: "md", wide: "md:w-[10.7%] lg:w-[9%]", right: true },
  "Market Value": { on: "sm", wide: "sm:w-[18.5%] md:w-[11.1%] lg:w-[9%]", right: true },
  Notes: { wide: "w-[32%] sm:w-[19%] md:w-[12.2%] lg:w-[12%]" },
};
/** From the middle size up, from the large one up, or on all but the middle one. */
const CELL = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", ends: "sm:hidden md:table-cell" };
const COLUMN = { sm: "hidden sm:table-column", md: "hidden md:table-column", ends: "sm:hidden md:table-column" };

interface StatementProps {
  /** How many lines from the top are cleaned. */
  at: number;
  onChange: (at: number) => void;
  secret: Uint8Array;
}

/** A brokerage file with a line across it: cleaned above, as it was sent below. */
export function Statement({ at, onChange, secret }: StatementProps) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const set = (next: number) => onChange(Math.min(LINES, Math.max(0, next)));
  const drag = (e: PointerEvent) => {
    if (held.current) set(Math.round((e.clientY - box.current!.getBoundingClientRect().top) / HIGH));
  };
  const key = (e: KeyboardEvent) => {
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, PageUp: at - 5, PageDown: at + 5, Home: 0, End: LINES }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    set(to);
  };
  return (
    <div className="border-y border-line pl-6 sm:border-x sm:pl-8 sm:pr-3">
      <div ref={box} className="relative">
        <table className="w-full table-fixed text-tiny">
          <caption className="sr-only">A brokerage file. The first {at} of {LINES} lines show what Waterline keeps.</caption>
          <colgroup>
            {COLUMNS.map((c) => (
              <col key={c} className={`${LAYOUT[c].on ? COLUMN[LAYOUT[c].on] : ""} ${LAYOUT[c].wide}`} />
            ))}
          </colgroup>
          <tbody>
            {linesFor(secret).map((line, i) => (
              <tr key={i} style={{ height: HIGH }} className={line.heading ? "border-y border-ink text-slate" : "border-b border-line last:border-0"}>
                {line.text ? (
                  <td colSpan={COLUMNS.length} className="truncate py-0">
                    <Cover piece={line.text} on={i < at} />
                  </td>
                ) : (
                  line.cells!.map((piece, c) => {
                    const { on, right } = LAYOUT[COLUMNS[c]];
                    const Cell = line.heading ? "th" : "td";
                    return (
                      <Cell key={c} scope={line.heading ? "col" : undefined} className={`truncate py-0 font-normal ${c > 1 ? "pl-2 sm:pl-3" : c ? "sm:pl-3" : ""} ${right ? "text-right tabular-nums" : "text-left"} ${on ? CELL[on] : ""}`}>
                        <Cover piece={piece} on={i < at} />
                      </Cell>
                    );
                  })
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Line between the cleaned file and the file as it was sent"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={LINES}
          aria-valuenow={at}
          aria-valuetext={`${at} of ${LINES} lines cleaned`}
          onKeyDown={key}
          onPointerDown={(e) => {
            held.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={drag}
          onPointerUp={() => (held.current = false)}
          onPointerCancel={() => (held.current = false)}
          style={{ top: at * HIGH - 20 }}
          className="absolute -left-6 right-0 h-10 cursor-ns-resize touch-none select-none transition-[top] duration-100 motion-reduce:transition-none sm:-left-8 sm:-right-3"
        >
          <span className="absolute inset-x-0 top-[18.5px] h-[3px] bg-buoy" />
          <svg viewBox="0 0 18 20" className="absolute left-0 top-[10px] h-5 w-[18px] fill-buoy" aria-hidden>
            <path d="M0 1h7l11 9-11 9H0z" />
          </svg>
          <span className="absolute right-0 top-[8px] flex h-6 items-center gap-1.5 bg-buoy px-2.5 text-tiny font-semibold text-paper">
            <svg viewBox="0 0 8 14" className="h-3.5 w-2" aria-hidden>
              <path d="M1 5l3-3.5L7 5M1 9l3 3.5L7 9" fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            Drag
          </span>
        </div>
      </div>
    </div>
  );
}

/** Text that a black bar slides over, or that gives way to what is kept. */
function Cover({ piece, on }: { piece: Piece; on: boolean }) {
  if (on && piece.kept !== null) return <span className={piece.kept === piece.sent ? "" : "font-semibold"}>{piece.kept}</span>;
  return (
    <span className="relative inline-block max-w-full truncate align-middle">
      <span aria-hidden={on} className={on ? "select-none" : ""}>
        {piece.sent}
      </span>
      {on && <span className="sr-only">removed</span>}
      <span aria-hidden className={`absolute inset-x-0 inset-y-px origin-left bg-ink transition-transform duration-200 motion-reduce:transition-none ${on ? "" : "scale-x-0"}`} />
    </span>
  );
}
