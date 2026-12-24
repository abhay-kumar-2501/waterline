import { useEffect, useState } from "react";
import { api, type LookThrough } from "../api";
import { day, money, pct, short } from "../format";

/** `funds` is how many filings have loaded; the figures are redone as each one arrives. */
export function ExposureTab({ id, funds }: { id: string; funds: number }) {
  const [x, setX] = useState<LookThrough | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.lookThrough(id).then(setX, (e: Error) => setError(e.message)), [id, funds]);
  if (error) return <p className="alert" role="alert">{error}</p>;
  if (!x) return <p className="empty">Adding up fund holdings…</p>;
  const max = Math.max(...x.top.map((t) => t.share), 0.01);
  const dates = x.filings.map((f) => f.report_date).sort();
  const hidden = x.opaque.reduce((s, o) => s + o.value, 0);
  const swaps = x.swaps.filter((s) => s.overlap !== null);
  return (
    <>
      <p className="lede">
        Largest issuers, counting shares held directly and inside funds.
        {dates.length > 0 && ` Fund holdings are from SEC N-PORT filings dated ${dates[0] === dates.at(-1) ? day(dates[0]) : `${day(dates[0])} to ${day(dates.at(-1)!)}`}.`}
      </p>
      {x.opaque.length > 0 && (
        <p className="fine">
          {short(hidden)} in {x.opaque.map((o) => o.symbol).join(", ")} is not broken down because no N-PORT filing has loaded.
        </p>
      )}
      <table className="bars">
        <thead><tr><th>Issuer</th><th>Share of invested assets</th><th className="n">Value</th></tr></thead>
        <tbody>
          {x.top.map((t) => (
            <tr key={t.name} title={Object.entries(t.via).map(([k, v]) => `${k === "direct" ? "Direct" : k}: ${money(v)}`).join("\n")}>
              <td>{t.name}</td>
              <td><span className="bar"><i style={{ width: `${(t.share / max) * 100}%` }} /></span><span className="bar-n">{pct(t.share)}</span></td>
              <td className="n">{money(t.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {swaps.length > 0 && (
        <section className="block">
          <h3>How alike are the suggested swaps?</h3>
          <ul className="plain">
            {swaps.map((s) => (
              <li key={s.from + s.to}>
                <b>{s.from}</b> to <b>{s.to}</b>: {pct(s.overlap!, 0)} of holdings overlap by weight.
                {s.overlap! > 0.9 && " They track different indexes, but overlap this high deserves a compliance review."}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
