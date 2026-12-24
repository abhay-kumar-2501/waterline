import { useEffect, useState } from "react";
import { api, type Household, type Model, type Plan, type PlanYear } from "../api";
import { day, money, num, pct, plural, short, tag, year } from "../format";

const PRIORITY: [string, string][] = [["tax", "Save tax"], ["balanced", "Balanced"], ["speed", "Get there sooner"]];

export function TransitionTab({ hh }: { hh: Household }) {
  const [models, setModels] = useState<Model[]>([]);
  const [model, setModel] = useState("global-60-40");
  const [years, setYears] = useState(4);
  const [budgets, setBudgets] = useState<string[]>(Array(6).fill("50,000"));
  const [growth, setGrowth] = useState("5");
  const [priority, setPriority] = useState("balanced");
  const [shortTerm, setShortTerm] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.models().then(setModels, (e: Error) => setError(e.message)), []);

  const solve = async (e: React.FormEvent) => {
    e.preventDefault();
    const amounts = budgets.slice(0, years).map((b) => Number(b.replace(/[$,\s]/g, "")));
    if (amounts.some((a) => Number.isNaN(a) || a < 0)) return setError("Enter each budget as a positive dollar amount.");
    setBusy(true);
    setError(null);
    try {
      setPlan(await api.plan({
        household: hh.id, model, budgets: amounts, growth: Number(growth) / 100, priority, allow_short_term_gains: shortTerm,
      }));
    } catch (err) {
      setPlan(null);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const first = year(hh.trade_date);
  const chosen = models.find((m) => m.id === model);
  return (
    <>
      <form className="form" onSubmit={solve}>
        <div className="grid2">
          <label>Move to
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label>Over
            <select value={years} onChange={(e) => setYears(+e.target.value)}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{plural(n, "tax year")}</option>)}
            </select>
          </label>
        </div>
        {chosen && <p className="fine">{Object.entries(chosen.weights).map(([s, w]) => `${s === "CASH" ? "Cash" : s} ${pct(w, 0)}`).join(", ")}</p>}
        <fieldset>
          <legend>Most net gain to realize each year</legend>
          <div className="years">
            {budgets.slice(0, years).map((b, i) => (
              <label key={i}>{first + i}
                <span className="unit" data-unit="$">
                  <input inputMode="numeric" value={b} onChange={(e) => setBudgets(budgets.map((x, k) => (k === i ? e.target.value : x)))} />
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid2">
          <label>Priority
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              {PRIORITY.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </label>
          <label>Assumed growth a year
            <span className="unit" data-unit="%"><input inputMode="decimal" value={growth} onChange={(e) => setGrowth(e.target.value)} /></span>
          </label>
        </div>
        <label className="check"><input type="checkbox" checked={shortTerm} onChange={(e) => setShortTerm(e.target.checked)} /> Allow short-term gains</label>
        <div className="row"><button className="primary" disabled={busy}>{busy ? "Solving…" : "Build plan"}</button></div>
      </form>
      {error && <p className="alert" role="alert">{error}</p>}
      {plan && <PlanView plan={plan} stale={busy} />}
    </>
  );
}

function PlanView({ plan, stale }: { plan: Plan; stale: boolean }) {
  const end = plan.years.at(-1)!;
  const [open, setOpen] = useState(0);
  return (
    <section className="plan" style={{ opacity: stale ? 0.5 : 1 }}>
      {!plan.ok && <p className="alert" role="alert">This plan failed its own checks. Do not trade it.</p>}
      <p className="lede">
        Moves the taxable accounts from <b>{pct(plan.start.drift, 0)}</b> to <b>{pct(end.drift, 0)}</b> away from target
        for <b>{money(plan.total_tax)}</b> of tax. Selling everything today would cost {money(plan.sell_now.tax)}.
      </p>
      {plan.warnings.length > 0 && (
        <ul className="plain">{plan.warnings.map((w) => <li key={w}>{w.replace(/\bA-[0-9A-F]{12}\b/g, tag)}</li>)}</ul>
      )}
      <Columns title="Net gain realized, against the budget" years={plan.years} value={(y) => y.taxable_gain} limit={(y) => y.budget} format={short} />
      <Columns title="Distance from target" years={plan.years} value={(y) => y.drift} format={(n) => pct(n, 0)} start={plan.start.drift} />
      {plan.start.tracking_error !== null && (
        <p className="fine">Expected tracking error falls from {pct(plan.start.tracking_error)} to {pct(end.tracking_error!)} a year, from two years of daily returns.</p>
      )}
      <div className="trades">
        {plan.years.map((y, i) => (
          <details key={y.year} open={open === i} onToggle={(e) => e.currentTarget.open && setOpen(i)}>
            <summary>
              <b>{day(y.date)}</b>
              <span>{plural(y.sells.length, "sale")}, {plural(y.buys.length, "purchase")}</span>
              <span className="n">{money(y.tax)} tax</span>
            </summary>
            <Trades y={y} />
          </details>
        ))}
      </div>
      <h3>Checked after solving</h3>
      <ul className="checks">
        {plan.checks.map((c) => (
          <li key={c.name} className={c.ok ? "ok" : "bad"}>{c.name}{c.ok ? "" : `: failed (${c.problems.slice(0, 3).join("; ")})`}</li>
        ))}
      </ul>
      <p className="fine">
        Assumes every security grows at the same rate, tax is paid from outside these accounts, and dividends and deposits are ignored.
        Solved by {plan.solver.stages.join(", then ")} in {plan.solver.seconds}s.
      </p>
    </section>
  );
}

/** Small column chart. Every value is printed, so it doubles as its own table. */
function Columns({ title, years, value, limit, format, start }: {
  title: string; years: PlanYear[]; value(y: PlanYear): number; limit?(y: PlanYear): number; format(n: number): string; start?: number;
}) {
  const bars = [
    ...(start === undefined ? [] : [{ label: "Now", v: start, cap: undefined as number | undefined }]),
    ...years.map((y) => ({ label: String(y.year), v: value(y), cap: limit?.(y) })),
  ];
  const max = Math.max(...bars.map((b) => Math.max(b.v, b.cap ?? 0)), 1e-9);
  return (
    <figure className="columns">
      <figcaption>{title}</figcaption>
      <div>
        {bars.map((b) => (
          <div key={b.label} className="col" title={b.cap === undefined ? undefined : `${b.label}: ${format(b.v)} of a ${format(b.cap)} budget`}>
            <span className="plot">
              {b.cap !== undefined && <u style={{ bottom: `${(b.cap / max) * 100}%` }} />}
              <i style={{ height: `${(Math.max(b.v, 0) / max) * 100}%` }} />
            </span>
            <b>{format(b.v)}</b>
            <small>{b.label}</small>
          </div>
        ))}
      </div>
      {limit && <small className="key">The line marks each year’s budget.</small>}
    </figure>
  );
}

function Trades({ y }: { y: PlanYear }) {
  if (!y.sells.length && !y.buys.length) return <p className="empty">No trades this year.</p>;
  return (
    <table>
      <thead><tr><th>Trade</th><th>Account</th><th className="n">Value</th><th className="n">Gain or loss</th></tr></thead>
      <tbody>
        {y.sells.map((s) => (
          <tr key={`s${s.account}${s.symbol}`}>
            <td>Sell {num(s.qty)} {s.symbol}</td><td>{tag(s.account)}</td><td className="n">{money(s.value)}</td><td className="n">{money(s.st_gain! + s.lt_gain!)}</td>
          </tr>
        ))}
        {y.buys.map((b) => (
          <tr key={`b${b.account}${b.symbol}`}>
            <td>Buy {num(b.qty)} {b.symbol}</td><td>{tag(b.account)}</td><td className="n">{money(b.value)}</td><td />
          </tr>
        ))}
      </tbody>
    </table>
  );
}
