import { useMemo, useRef, useState } from "react";
import { api, type Status } from "../api";
import { day, KIND, plural, tag } from "../format";
import { parseCsv } from "../privacy/csv";
import { extract, type AccountKind, type Extraction } from "../privacy/extract";
import { buildPayload, type AccountChoice, type Payload } from "../privacy/payload";
import { findPii, namesIn } from "../privacy/redact";
import { isMasked, openVault, randomHousehold, type Hasher } from "../privacy/vault";

interface Draft {
  raw: string;
  missing: boolean; // the file had no account number, so ask for one
  household: string;
  kind: AccountKind | "";
}
interface Loaded {
  rows: string[][];
  x: Extraction;
  hasher: Hasher;
  households: string[];
  fresh: string; // id offered as "new household"
}
const today = () => new Date().toLocaleDateString("en-CA");

export function ImportView({ guard, onDone }: { guard: Status["guard"]; onDone(household: string): void }) {
  const [file, setFile] = useState<Loaded | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [asOf, setAsOf] = useState(today());
  const [period, setPeriod] = useState<[string, string]>(["", ""]);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setPayload(null);
    setMessage(null);
    if (input.current) input.current.value = "";
  };

  const read = async (f: File) => {
    reset();
    setBusy(true);
    try {
      const rows = /\.pdf$/i.test(f.name) || f.type === "application/pdf" ? await pdfRows(f) : parseCsv(await f.text());
      const x = extract(rows);
      const [hasher, known] = await Promise.all([openVault(), api.accounts()]);
      const fresh = randomHousehold();
      setDrafts(await Promise.all(x.accounts.map(async (a) => {
        const id = a.key && !isMasked(a.key) ? await hasher.account(a.key, "") : "";
        const match = known.find((k) => k.id === id);
        return {
          raw: a.key, missing: !a.key,
          household: match?.household ?? (a.household ? await hasher.household(a.household) : fresh),
          kind: a.kind ?? (match?.kind as AccountKind | undefined) ?? "",
        };
      })));
      setAsOf(x.asOf ?? today());
      setPeriod(x.period ?? ["", ""]);
      setFile({ rows, x, hasher, fresh, households: [...new Set(known.map((k) => k.household))] });
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (i: number, change: Partial<Draft>) => {
    setPayload(null);
    setDrafts(drafts.map((d, k) => (k === i ? { ...d, ...change } : d)));
  };
  const needsPeriod = file?.x.kind === "activity";
  const complete = drafts.length > 0 && drafts.every((d) => d.kind && d.raw.trim()) && (!needsPeriod || (period[0] && period[1]));

  const review = async () => {
    setMessage(null);
    try {
      setPayload(await buildPayload(file!.x, drafts as AccountChoice[], file!.hasher, asOf, needsPeriod ? period : null));
    } catch (e) {
      setMessage((e as Error).message);
    }
  };
  const send = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await api.ingest(payload!);
      const household = payload!.accounts[0].household;
      reset();
      onDone(household);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="import">
      <div className="import-head">
        <h2>Import a custodian file</h2>
        <p>The file is read in this browser. Only the table on the right is saved, after Presidio checks it on this computer.</p>
      </div>
      {!file && (
        <label
          className={`drop${over ? " over" : ""}`}
          onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)}
          onDrop={(e) => (e.preventDefault(), setOver(false), e.dataTransfer.files[0] && void read(e.dataTransfer.files[0]))}
        >
          <input ref={input} type="file" accept=".csv,.tsv,.txt,.pdf" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
          <b>{busy ? "Reading the file…" : "Drop a CSV or PDF here, or choose one"}</b>
          <span>Positions, tax lots or activity. Import 30 days of activity as well, or wash sales cannot be ruled out.</span>
        </label>
      )}
      {message && <p className="alert" role="alert">{message}</p>}
      {guard === "failed" && <p className="alert">Presidio did not start on this computer, so nothing can be saved.</p>}
      {file && (
        <div className="split">
          <Source rows={file.rows} x={file.x} />
          <section aria-label="What will be saved">
            <h3>Saved to the local database</h3>
            <table className="map">
              <thead><tr><th>Account</th><th>Household</th><th>Tax treatment</th></tr></thead>
              <tbody>
                {drafts.map((d, i) => (
                  <tr key={i}>
                    <td>
                      {d.missing ? (
                        <input
                          aria-label="Account number, hashed before saving" placeholder="Account number (hashed)" value={d.raw}
                          onChange={(e) => edit(i, { raw: e.target.value })}
                        />
                      ) : <span className="redacted">account {i + 1}</span>}
                    </td>
                    <td>
                      <select aria-label="Household" value={d.household} onChange={(e) => edit(i, { household: e.target.value })}>
                        {[...new Set([d.household, file.fresh, ...file.households])].map((h) => (
                          <option key={h} value={h}>{file.households.includes(h) ? tag(h) : `New, ${tag(h)}`}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select aria-label="Tax treatment" value={d.kind} onChange={(e) => edit(i, { kind: e.target.value as AccountKind })}>
                        <option value="" disabled>Choose…</option>
                        {Object.entries(KIND).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {drafts.some((d) => d.raw && isMasked(d.raw)) && (
              <p className="fine">The file shows only part of an account number, so choose the right household yourself. Two clients can share the same last digits.</p>
            )}
            <div className="row">
              {needsPeriod ? (
                <>
                  <label>Export covers from <input type="date" value={period[0]} max={period[1] || undefined} onChange={(e) => (setPayload(null), setPeriod([e.target.value, period[1]]))} /></label>
                  <label>to <input type="date" value={period[1]} min={period[0] || undefined} onChange={(e) => (setPayload(null), setPeriod([period[0], e.target.value]))} /></label>
                </>
              ) : <label>Positions as of <input type="date" value={asOf} onChange={(e) => (setPayload(null), setAsOf(e.target.value))} /></label>}
            </div>
            {needsPeriod && <p className="fine">Use the dates you chose at the custodian. Days without trades count as checked, so a wrong date could hide a wash sale.</p>}
            {payload && <Preview p={payload} />}
            {file.x.skipped.size > 0 && (
              <p className="fine">Left out: {[...file.x.skipped].map(([why, n]) => `${n} ${why}`).join("; ")}.</p>
            )}
            <div className="row">
              {payload
                ? <button className="primary" disabled={busy || guard !== "ready"} onClick={send}>{busy ? "Saving…" : guard === "loading" ? "Presidio is starting…" : "Save to database"}</button>
                : <button className="primary" disabled={!complete} onClick={review}>Show what will be saved</button>}
              <button className="link" onClick={reset}>Choose another file</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

async function pdfRows(f: File): Promise<string[][]> {
  // Loaded on demand: most imports are CSV and pdf.js is large.
  const [pdfjs, worker, { readPdf }] = await Promise.all([
    import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url"), import("../privacy/pdf"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
  try {
    return await readPdf(doc);
  } finally {
    await doc.cleanup();
  }
}

/** The original text with identifiers covered. Shown on screen only. */
function Source({ rows, x }: { rows: string[][]; x: Extraction }) {
  const lines = useMemo(() => rows.filter((r) => r.some(Boolean)).slice(0, 200), [rows]);
  const known = useMemo(() => namesIn(x.identityCells), [x]);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of rows) for (const cell of r) {
      if (x.identityCells.has(cell)) c.set("identity fields", (c.get("identity fields") ?? 0) + 1);
      else for (const s of findPii(cell, known)) c.set(s.entity.toLowerCase(), (c.get(s.entity.toLowerCase()) ?? 0) + 1);
    }
    return c;
  }, [rows, x, known]);
  return (
    <section aria-label="What was in the file">
      <h3>In the file, never sent</h3>
      <p className="fine">
        {counts.size ? `Covered: ${[...counts].map(([k, n]) => `${k} (${n})`).join(", ")}.` : "No identifiers were recognized."}
        {x.droppedColumns.length > 0 && ` Ignored columns: ${x.droppedColumns.join(", ")}.`}
        {" "}Text that is not covered here stays in the browser too.
      </p>
      <div className="source" tabIndex={0}>
        {lines.map((r, i) => (
          <p key={i}>{r.filter(Boolean).map((cell, k) => <span key={k}><Masked text={cell} known={known} whole={x.identityCells.has(cell)} /></span>)}</p>
        ))}
        {rows.length > 200 && <p>{plural(rows.length - 200, "more line")}</p>}
      </div>
    </section>
  );
}

function Masked({ text, known, whole }: { text: string; known: RegExp | null; whole: boolean }) {
  if (whole) return <span className="redacted">identity</span>;
  const parts = [];
  let at = 0;
  for (const s of findPii(text, known)) {
    parts.push(text.slice(at, s.start), <span key={s.start} className="redacted">{s.entity.toLowerCase()}</span>);
    at = s.end;
  }
  return <>{parts}{text.slice(at)}</>;
}

function Preview({ p }: { p: Payload }) {
  const rows = p.kind === "positions" ? p.lots : p.activity;
  return (
    <>
      <p className="lede">
        {plural(p.accounts.length, "account")} and {plural(rows.length, p.kind === "positions" ? "lot" : "trade")}
        {p.kind === "activity" ? `, covering ${day(p.covers_from!)} to ${day(p.covers_to!)}` : ""}. This is everything that will be saved.
      </p>
      <div className="source sent" tabIndex={0}>
        {p.accounts.map((a) => <p key={a.id}>{a.id}  {a.household}  {a.kind}{a.cash !== undefined ? `  cash ${a.cash}` : ""}</p>)}
        {p.kind === "positions"
          ? p.lots.map((l, i) => <p key={i}>{tag(l.account)}  {l.symbol}  {l.qty}  basis {l.basis ?? "none"}  {l.acquired ?? "no date"}  price {l.price ?? "none"}</p>)
          : p.activity.map((t, i) => <p key={i}>{tag(t.account)}  {t.date}  {t.side}  {t.symbol}  {t.qty}  gain {t.realized ?? "none"}{t.reinvest ? "  reinvested" : ""}</p>)}
      </div>
    </>
  );
}
