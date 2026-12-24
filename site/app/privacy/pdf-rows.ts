/** A PDF holds words and positions, not tables. This lines the words up under their headings again. */
import { isHeadingRow, Unreadable } from "./statement-file.ts";

export interface Piece {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
/** The part of a PDF document this needs, whichever build of the reader opened it. */
interface Pages {
  numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: readonly object[] }> }>;
}
export async function piecesOf(doc: Pages): Promise<Piece[][]> {
  const pages: Piece[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const items = (await (await doc.getPage(n)).getTextContent()).items as { str?: string; transform: number[]; width: number; height: number }[];
    pages.push(items.flatMap((i) => (i.str === undefined ? [] : [{ text: i.str, x: i.transform[4], y: i.transform[5], width: i.width, height: i.height }])));
  }
  return pages;
}

interface Cell {
  from: number;
  to: number;
  text: string;
}

function linesOf(pieces: readonly Piece[]): Cell[][] {
  const lines: { y: number; pieces: Piece[] }[] = [];
  for (const p of pieces) {
    if (!p.text.trim()) continue;
    const line = lines.find((l) => Math.abs(l.y - p.y) < 2.5);
    if (line) line.pieces.push(p);
    else lines.push({ y: p.y, pieces: [p] });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => {
      const cells: Cell[] = [];
      for (const p of line.pieces.sort((a, b) => a.x - b.x)) {
        const last = cells.at(-1);
        const gap = last ? p.x - last.to : Infinity;
        // Words of one cell sit within about half a character height.
        if (last && gap < Math.max(p.height, 6) * 0.55) {
          last.text += (gap > 0.8 && !last.text.endsWith(" ") ? " " : "") + p.text;
          last.to = p.x + p.width;
        } else cells.push({ from: p.x, to: p.x + p.width, text: p.text });
      }
      return cells.map((c) => ({ ...c, text: c.text.trim() }));
    });
}

export function rowsFrom(pages: readonly (readonly Piece[])[]): string[][] {
  const lines = pages.flatMap(linesOf);
  if (!lines.length) throw new Unreadable("This PDF is a picture of a page, without any text in it. Download a CSV from your brokerage instead.");
  let headings: Cell[] | null = null;
  return lines.map((cells) => {
    const texts = cells.map((c) => c.text);
    if (isHeadingRow(texts)) {
      headings = cells;
      return texts;
    }
    if (!headings || cells.length < 3) return texts;
    const row = headings.map(() => "");
    for (const c of cells) {
      // Numbers line up on the right and words on the left, so whichever edge is closest decides.
      const distance = (h: Cell) => Math.min(Math.abs(h.from - c.from), Math.abs(h.to - c.to), Math.abs(h.from + h.to - c.from - c.to) / 2);
      const at = headings.reduce((best, h, i) => (distance(h) < distance(headings![best]) ? i : best), 0);
      row[at] = row[at] ? `${row[at]} ${c.text}` : c.text;
    }
    return row;
  });
}
