import { useEffect, useRef, useState, type DragEvent } from "react";
import { statementCsv } from "../data/statement.ts";
import { dollars } from "../format.ts";
import { prepare, readFiles, readText } from "../privacy/read-file.ts";
import { Unreadable, type Statement } from "../privacy/statement-file.ts";
import { total, type Client } from "./client.ts";
import { Field, Fields } from "./Fields.tsx";
import { addFile, openClient } from "./store.ts";
import { link } from "./Take.tsx";

/** Opens another client and goes to the top of the page, where the answer is. */
export function switchTo(open: () => void) {
  open();
  requestAnimationFrame(() => {
    window.scrollTo(0, 0);
    document.querySelector("h1")?.focus({ preventScroll: true });
  });
}

/** Where a brokerage file comes in, and the files that did. */
export function Opener({ files, current }: { files: readonly Client[]; current: string }) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [draft, setDraft] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const here = useRef(false);
  useEffect(() => {
    // The PDF reader and the pages that show the answer, so that all of it works with the network switched off.
    for (const load of [prepare, () => import("./Losses.tsx"), () => import("./Cash.tsx"), () => import("./Plan.tsx"), () => import("./Funds.tsx")]) void load().catch(() => {});
    here.current = true;
    return () => void (here.current = false);
  }, []);

  const take = async (work: () => Statement | Promise<Statement>) => {
    setBusy(true);
    setProblem("");
    try {
      const statement = await work();
      // Whoever has gone to another page by now stays where they are.
      if (here.current) switchTo(() => addFile(statement));
      else addFile(statement);
    } catch (e) {
      setProblem(e instanceof Unreadable ? e.message : "This file could not be read. A CSV of the holdings will work best.");
    }
    setBusy(false);
  };
  const choose = (chosen: FileList | null) => {
    if (chosen?.length) void take(() => readFiles([...chosen]));
  };
  const text = (typed: string) => {
    setDraft("");
    void take(() => readText(typed));
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    choose(e.dataTransfer.files);
  };

  return (
    <>
      <section>
        <h2 className="text-heading font-[620] flared">Open a brokerage file</h2>
        <p className="mt-1.5 text-small text-slate">
          It is read in this browser, never sent anywhere and forgotten when the tab closes. Reading it works with the Wi-Fi switched off too.
        </p>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setOver(false)}
          onDrop={drop}
          className={`mt-4 border-2 border-dashed border-buoy px-5 py-6 text-small ${over ? "bg-blush" : ""}`}
        >
          <p>
            Drop a CSV or PDF here, or{" "}
            <button type="button" className={link} onClick={() => picker.current!.click()}>
              choose one
            </button>
            .
          </p>
          <input
            ref={picker}
            type="file"
            multiple
            accept=".csv,.tsv,.txt,.pdf"
            className="sr-only"
            tabIndex={-1}
            aria-label="Brokerage files"
            onChange={(e) => {
              choose(e.target.files);
              e.target.value = "";
            }}
          />
          <textarea
            rows={2}
            aria-label="Rows copied from a spreadsheet"
            placeholder="Or paste rows, with their headings"
            className="mt-4 block w-full resize-none rounded-[3px] border border-line px-3 py-2.5 text-body-phone placeholder:text-slate sm:text-small"
            value={draft}
            onPaste={(e) => {
              e.preventDefault();
              text(e.clipboardData.getData("text/plain"));
            }}
            onChange={(e) => (e.target.value.includes("\n") ? text(e.target.value) : setDraft(e.target.value))}
          />
          {draft.trim() && (
            <button type="button" className={`mt-3 ${link}`} onClick={() => text(draft)}>
              Read it
            </button>
          )}
          <p className="mt-4">
            No file at hand? Open{" "}
            <button type="button" className={link} onClick={() => void take(() => readText(statementCsv))}>
              the example statement
            </button>
            .
          </p>
        </div>
        <div role="status" className="text-small">
          {busy && <p className="mt-4">Reading it.</p>}
          {problem && <p className="mt-4 font-semibold">{problem}</p>}
        </div>
        <p className="mt-4 text-small text-slate">
          Most brokerages have a Download or Export button beside the investments. Choose CSV there, or take a PDF statement. Bring the files of all accounts together, because
          what one account buys can block a loss in another. They are read as one.
        </p>
      </section>
      {files.length > 0 && (
        <Fields title="Files in this tab">
          {files.map((f) => (
            <Field
              key={f.id}
              name={
                f.id === current ? (
                  <>
                    <span className="font-semibold">{f.name}</span> <span className="text-slate">open now</span>
                  </>
                ) : (
                  <button type="button" className={link} onClick={() => switchTo(() => openClient(f.id))}>
                    {f.name}
                  </button>
                )
              }
            >
              {dollars(total(f))}
            </Field>
          ))}
        </Fields>
      )}
    </>
  );
}
