/** Reads files inside the browser and hands back only what may stay. The text itself is gone when this returns. */
import { uniqBy } from "es-toolkit";
import { parseCsv } from "./csv.ts";
import { readStatement, Unreadable, type Statement } from "./statement-file.ts";

/** Fetches the PDF reader ahead of time, so that a file can be read with the network switched off. */
export const prepare = () => import("./pdf.ts").then((pdf) => pdf.prepare());

async function rowsOf(file: File): Promise<string[][]> {
  if (/\.xlsx?$/i.test(file.name)) throw new Unreadable("That is an Excel file. Open it, choose Save As, pick CSV, and drop the new file here.");
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    const { readPdf } = await import("./pdf.ts");
    return readPdf(new Uint8Array(await file.arrayBuffer()));
  }
  return parseCsv(await file.text());
}

export async function readFiles(files: readonly File[]): Promise<Statement> {
  const read = await Promise.all(files.map(async (file) => ({ name: file.name, rows: await rowsOf(file) })));
  // A second copy of the same file adds nothing.
  return readStatement(uniqBy(read, (file) => JSON.stringify(file.rows)));
}
export const readText = (text: string): Statement => readStatement([{ rows: parseCsv(text) }]);
