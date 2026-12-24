/** Rebuilds table rows from a text PDF. Runs entirely in the browser. */
import { isHeader, UnreadableFile } from "./extract";

export interface Cell {
  x0: number;
  x1: number;
  text: string;
}
interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>;
}

export function toLines(items: TextItem[]): Cell[][] {
  const lines: { y: number; items: TextItem[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const y = it.transform[5];
    const line = lines.find((l) => Math.abs(l.y - y) < 2.5);
    if (line) line.items.push(it);
    else lines.push({ y, items: [it] });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map(({ items: row }) => {
      const cells: Cell[] = [];
      for (const it of row.sort((a, b) => a.transform[4] - b.transform[4])) {
        const x0 = it.transform[4];
        const last = cells.at(-1);
        // Words of one cell sit within about half a character height.
        if (last && x0 - last.x1 < Math.max(it.height, 6) * 0.55) {
          last.text += (x0 - last.x1 > 0.8 && !last.text.endsWith(" ") ? " " : "") + it.str;
          last.x1 = x0 + it.width;
        } else cells.push({ x0, x1: x0 + it.width, text: it.str });
      }
      return cells.map((c) => ({ ...c, text: c.text.trim() }));
    });
}

/** Aligns each row under the latest header so columns match the CSV path. */
export function toRows(lines: Cell[][]): string[][] {
  let header: Cell[] | null = null;
  return lines.map((cells) => {
    const texts = cells.map((c) => c.text);
    if (isHeader(texts)) {
      header = cells;
      return texts;
    }
    if (!header || cells.length < 3) return texts;
    const row: string[] = header.map(() => "");
    for (const c of cells) {
      // Numbers align right and text aligns left, so compare whichever edge is closest.
      const gap = (h: Cell) => Math.min(Math.abs(h.x0 - c.x0), Math.abs(h.x1 - c.x1), Math.abs(h.x0 + h.x1 - c.x0 - c.x1) / 2);
      const i = header.reduce((best, h, k) => (gap(h) < gap(header![best]) ? k : best), 0);
      row[i] = row[i] ? `${row[i]} ${c.text}` : c.text;
    }
    return row;
  });
}

export async function readPdf(doc: PdfDocument): Promise<string[][]> {
  const lines: Cell[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    lines.push(...toLines(items.filter((i): i is TextItem => typeof (i as TextItem).str === "string")));
  }
  if (!lines.length) throw new UnreadableFile("This PDF has no text layer; it is probably a scan. Export a CSV from the custodian instead.");
  return toRows(lines);
}
