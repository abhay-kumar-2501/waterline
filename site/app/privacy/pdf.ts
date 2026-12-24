/** Rebuilds the rows of a table from the text of a PDF, with the version of the PDF library that also runs in browsers from 2024 on. */
import { getDocument, GlobalWorkerOptions, PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { piecesOf, rowsFrom } from "./pdf-rows.ts";
import { Unreadable } from "./statement-file.ts";

GlobalWorkerOptions.workerSrc = new URL(worker, document.baseURI).href;
let running: PDFWorker | undefined;
export const prepare = () => void (running ??= new PDFWorker());

export async function readPdf(data: Uint8Array): Promise<string[][]> {
  prepare();
  try {
    const doc = await getDocument({ data, worker: running }).promise;
    return rowsFrom(await piecesOf(doc));
  } catch (e) {
    if (e instanceof Unreadable) throw e;
    throw new Unreadable(e instanceof Error && e.name === "PasswordException" ? "This PDF is locked with a password. Save an unlocked copy, or download a CSV instead." : "This PDF could not be read. A CSV of the same holdings will work better.");
  }
}
