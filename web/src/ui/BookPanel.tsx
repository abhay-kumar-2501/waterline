import { useMemo, useState } from "react";
import type { Book, HouseholdRow, Status } from "../api";
import { money, plural, short, tag, year } from "../format";

type Filter = "all" | "harvest" | "cash" | "waiting";
const FILTERS: [Filter, string, (h: HouseholdRow) => boolean][] = [
  ["all", "All", () => true],
  ["harvest", "Losses", (h) => h.ready > 0],
  ["cash", "Idle cash", (h) => h.cash_drag > 0],
  ["waiting", "Waiting", (h) => h.locked + h.unverified > 0],
];

export function BookPanel({ book, status, onSelect, onImport }: {
  book: Book | null; status: Status | null; onSelect(id: string): void; onImport(): void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const rows = useMemo(() => {
    const keep = FILTERS.find(([f]) => f === filter)![2];
    return [...(book?.households ?? [])].filter(keep).sort((a, b) => b.tax_saved + b.cash_drag - a.tax_saved - a.cash_drag);
  }, [book, filter]);
  const sum = (k: "loss" | "tax_saved" | "cash_drag") => (book?.households ?? []).reduce((t, h) => t + h[k], 0);

  if (book && !book.households.length) {
    return (
      <aside className="panel">
        <div className="start">
          <h2>No households yet</h2>
          <p>Import a positions or lot export from your custodian. Names and account numbers are removed in this browser before anything is saved.</p>
          <button className="primary" onClick={onImport}>Import a file</button>
        </div>
      </aside>
    );
  }
  return (
    <aside className="panel" aria-label="Households">
      <dl className="figures">
        <div>
          <dt>Tax saved{status?.scan ? ` in ${year(status.scan.as_of)}` : ""} if all ready losses are taken</dt>
          <dd>{short(sum("tax_saved"))}</dd>
          <dd className="sub">from {short(sum("loss"))} of losses</dd>
        </div>
        <div>
          <dt>Yield given up on idle cash</dt>
          <dd>{short(sum("cash_drag"))}</dd>
          <dd className="sub">a year, before tax</dd>
        </div>
      </dl>
      <div className="segmented" role="group" aria-label="Show households with">
        {FILTERS.map(([f, label, keep]) => (
          <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {label} <small>{book?.households.filter(keep).length ?? ""}</small>
          </button>
        ))}
      </div>
      <div className="scroll">
        <table className="list">
          <thead>
            <tr><th>Household</th><th className="n">Tax saved</th><th className="n">Idle cash</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.id} onClick={() => onSelect(h.id)}>
                <td><button className="link id" onClick={(e) => (e.stopPropagation(), onSelect(h.id))}>{tag(h.id)}</button></td>
                <td className="n">{h.tax_saved >= 1 ? money(h.tax_saved) : <Nil />}</td>
                <td className="n">{h.cash_drag >= 1 ? money(h.cash_drag) : <Nil />}</td>
                <td className="state">{describe(h)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="empty">{status?.scan ? "No household matches this filter." : "The first scan has not finished."}</p>}
      </div>
    </aside>
  );
}

const Nil = () => <span className="nil" aria-label="None">–</span>;

function describe(h: HouseholdRow): string {
  const parts = [];
  if (h.ready) parts.push(`${h.ready} ready`);
  if (h.locked) parts.push(`${h.locked} locked`);
  if (h.unverified) parts.push(`${h.unverified} unverified`);
  return parts.join(", ") || (h.cash_drag ? "Cash only" : plural(h.accounts, "account"));
}
