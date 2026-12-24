import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Book, type Status } from "../api";
import { clock, day } from "../format";
import { BookPanel } from "./BookPanel";
import { HouseholdPanel } from "./HouseholdPanel";
import { ImportView } from "./ImportView";
import { SceneView } from "./SceneView";

export type Listener = (prices: Record<string, number>) => void;

export function App() {
  const [view, setView] = useState<"book" | "import">("book");
  const [book, setBook] = useState<Book | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const priceListener = useRef<Listener>(() => undefined);

  const load = useCallback(async () => {
    try {
      const [b, s] = await Promise.all([api.book(), api.status()]);
      setBook(b);
      setStatus(s);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const stream = new EventSource("/api/stream");
    stream.addEventListener("prices", (e) => priceListener.current(JSON.parse(e.data)));
    stream.addEventListener("scan", () => void load());
    stream.addEventListener("status", () => void api.status().then(setStatus, () => undefined));
    return () => stream.close();
  }, [load]);

  const refresh = async () => {
    setBusy(true);
    try {
      await (status?.offline ? api.scan() : api.refresh());
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const open = (id: string | null) => {
    setSelected(id);
    setView("book");
  };

  return (
    <div className="app">
      <header>
        <h1>Waterline</h1>
        <nav aria-label="Views">
          <button aria-current={view === "book" ? "page" : undefined} onClick={() => setView("book")}>Book</button>
          <button aria-current={view === "import" ? "page" : undefined} onClick={() => setView("import")}>Import</button>
        </nav>
        {status && <Feeds status={status} />}
        <button className="quiet" onClick={refresh} disabled={busy}>
          {busy ? "Refreshing…" : status?.offline ? "Scan now" : "Refresh and scan"}
        </button>
      </header>
      {error && (
        <p className="banner alert" role="alert">
          {error} <button className="link" onClick={() => void load()}>Try again</button>
        </p>
      )}
      {status && <Notices status={status} />}
      {view === "import" ? (
        <ImportView guard={status?.guard ?? "loading"} onDone={(id) => (open(id), void load())} />
      ) : (
        <main className="workspace">
          <SceneView book={book} selected={selected} onSelect={open} priceListener={priceListener} />
          {selected ? (
            <HouseholdPanel key={selected} id={selected} revision={status?.scan?.ran_at ?? ""} funds={status?.nport.funds ?? 0} onBack={() => setSelected(null)} onChanged={load} />
          ) : (
            <BookPanel book={book} status={status} onSelect={open} onImport={() => setView("import")} />
          )}
        </main>
      )}
    </div>
  );
}

function Feeds({ status }: { status: Status }) {
  const { prices, nport, scan } = status;
  return (
    <dl className="feeds">
      <div>
        <dt>Prices</dt>
        <dd>{prices.synthetic ? "Synthetic" : prices.as_of ? clock(prices.as_of) : "None yet"}</dd>
      </div>
      <div>
        <dt>ETF holdings</dt>
        <dd title={nport.funds ? `${nport.funds} funds. The SEC publishes N-PORT about 60 days after quarter end.` : undefined}>
          {!nport.newest ? "None yet" : nport.oldest === nport.newest ? day(nport.newest) : `${day(nport.oldest!)} to ${day(nport.newest)}`}
        </dd>
      </div>
      <div>
        <dt>Last scan</dt>
        <dd>{scan ? clock(scan.ran_at) : "Never"}</dd>
      </div>
    </dl>
  );
}

function Notices({ status }: { status: Status }) {
  const notes: string[] = [];
  if (status.prices.synthetic) notes.push("Prices are a random walk for offline testing, not market data.");
  else if (status.synthetic_households) notes.push("Demo book: households and lots are invented.");
  if (status.prices.error) notes.push(`Yahoo Finance did not answer (${status.prices.error}). Showing the last saved prices.`);
  if (status.nport.error) notes.push(`SEC holdings did not load: ${status.nport.error}`);
  if (status.guard === "failed") notes.push("Presidio did not start, so imports and notes are off. Run uv sync, then restart.");
  return notes.length ? <p className="banner">{notes.join(" ")}</p> : null;
}
