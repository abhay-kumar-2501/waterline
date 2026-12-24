import { useCallback, useEffect, useState } from "react";
import { api, type CashDetail, type Finding, type HarvestDetail, type Household, type Profile } from "../api";
import { day, KIND, money, num, pct, plural, price, short, tag, year } from "../format";
import { ExposureTab } from "./ExposureTab";
import { TransitionTab } from "./TransitionTab";

const TABS = ["Actions", "Transition", "Exposure", "Tax profile"] as const;

export function HouseholdPanel({ id, revision, funds, onBack, onChanged }: {
  id: string; revision: string; funds: number; onBack(): void; onChanged(): Promise<void>;
}) {
  const [hh, setHh] = useState<Household | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Actions");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.household(id).then(setHh, (e: Error) => setError(e.message)), [id]);
  useEffect(() => void load(), [load, revision]);

  return (
    <aside className="panel" aria-label={`Household ${id}`}>
      <div className="panel-head">
        <button className="link" onClick={onBack}>All households</button>
        <h2>{tag(id)}</h2>
        {hh && <Note hh={hh} />}
      </div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <div className="scroll pad" role="tabpanel">
        {error && <p className="alert" role="alert">{error}</p>}
        {hh && tab === "Actions" && <Actions hh={hh} />}
        {hh && tab === "Transition" && <TransitionTab hh={hh} />}
        {hh && tab === "Exposure" && <ExposureTab id={id} funds={funds} />}
        {hh && tab === "Tax profile" && <ProfileForm hh={hh} onSaved={() => Promise.all([load(), onChanged()])} onRemoved={() => (onBack(), void onChanged())} />}
      </div>
    </aside>
  );
}

function Note({ hh }: { hh: Household }) {
  const [text, setText] = useState(hh.note);
  const [saved, setSaved] = useState(hh.note);
  const [message, setMessage] = useState<string | null>(null);
  const save = async () => {
    if (text === saved) return;
    try {
      await api.saveNote(hh.id, text);
      setSaved(text);
      setMessage("Saved");
    } catch (e) {
      setMessage((e as Error).message);
    }
  };
  return (
    <div className="note-field">
      <input
        value={text} maxLength={280} placeholder="Add a note without names, such as “retires 2029”"
        aria-label="Note" onChange={(e) => (setText(e.target.value), setMessage(null))}
        onBlur={save} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      {message && <small role="status">{message}</small>}
    </div>
  );
}

function Actions({ hh }: { hh: Household }) {
  const kinds = new Map(hh.accounts.map((a) => [a.id, KIND[a.kind]]));
  const order = { ready: 0, unverified: 1, locked: 2 };
  const harvests = hh.findings.filter((f) => f.kind === "harvest").sort((a, b) => order[a.status] - order[b.status] || b.value - a.value);
  const cash = hh.findings.filter((f) => f.kind === "cash");
  const t = hh.totals;
  return (
    <>
      {t.ready > 0 && (
        <p className="lede">
          Taking every ready loss realizes <b>{money(t.loss)}</b> and saves <b>{money(t.tax_saved)}</b> in {year(hh.trade_date)} tax
          {t.carried > 0 ? `, with ${money(t.carried)} carried forward.` : "."}
        </p>
      )}
      {!hh.findings.length && <p className="empty">Nothing to do today. No loss is large enough to harvest and cash is near its reserve.</p>}
      {harvests.map((f) => <Harvest key={f.account_id + f.symbol} f={f} detail={f.detail as HarvestDetail} kinds={kinds} gaps={hh.gaps} />)}
      {cash.map((f) => <Cash key={f.account_id} f={f} d={f.detail as CashDetail} kind={kinds.get(f.account_id)!} />)}
      {hh.restricted.length > 0 && (
        <section className="block">
          <h3>Do not buy yet</h3>
          <ul className="plain">
            {hh.restricted.map((r) => (
              <li key={r.group}>
                <b>{r.symbol}</b> or anything substantially identical until {day(r.until)}. It was sold {r.assumed ? "with no gain or loss on record" : "at a loss"} on {day(r.sold)}.
              </li>
            ))}
          </ul>
        </section>
      )}
      {hh.findings.some((f) => f.kind === "harvest") && (
        <p className="fine">Only imported accounts are checked. Ask about spouse and held-away accounts before selling at a loss.</p>
      )}
      <Positions hh={hh} kinds={kinds} />
    </>
  );
}

const BADGE = { ready: "Ready", locked: "Locked", unverified: "Unverified" };

function Harvest({ f, detail: d, kinds, gaps }: {
  f: Finding; detail: HarvestDetail; kinds: Map<string, string>; gaps: Household["gaps"];
}) {
  return (
    <article className={`card ${f.status}`}>
      <header>
        <h3>{f.status === "locked" ? `Wait to sell ${f.symbol}` : `Sell ${num(d.qty)} ${f.symbol}`}</h3>
        <span className={`badge ${f.status}`}>{BADGE[f.status]}</span>
      </header>
      <p className="where">{kinds.get(f.account_id)} {tag(f.account_id)}, {plural(d.lots.length, "lot")} at {price(d.price)}</p>
      <dl className="pairs">
        <div><dt>Loss</dt><dd>{money(d.loss)}</dd></div>
        <div><dt>Tax saved in {year(d.trade_date)}</dt><dd>{money(f.value)}</dd></div>
        {d.carried > 1 && <div><dt>Carried forward</dt><dd>{money(d.carried)}</dd></div>}
      </dl>
      {f.status === "locked" && (
        <p>
          Clear on <b>{day(d.clears!)}</b>. {d.blockers.map((b) => `${num(b.qty)} ${b.symbol} bought ${day(b.date)} in ${b.in_ira ? "a retirement account" : tag(b.account)}`).join("; ")}.
          {d.blockers.some((b) => b.in_ira) && " Selling now would lose that part of the deduction for good, because the replacement is in a retirement account."}
        </p>
      )}
      {f.status === "unverified" && (
        <ul className="plain">
          {d.reasons.map((r) => <li key={r}>{r}</li>)}
          {gaps.length > 0 && <li>Import activity from {day(gaps[0].need_from)} to {day(gaps[0].need_to)} for {gaps.map((g) => tag(g.account)).join(", ")}.</li>}
        </ul>
      )}
      {f.status === "ready" && (
        <p>
          {d.swap ? <>Buy <b>{d.swap}</b> to stay invested. </> : "No clean swap is available, so hold cash. "}
          If you sell on {day(d.trade_date)}, do not buy {f.symbol} in any account before {day(d.no_buy_until)}.
          {d.drip_accounts.length > 0 && ` Turn off dividend reinvestment in ${d.drip_accounts.map(tag).join(", ")} first.`}
        </p>
      )}
    </article>
  );
}

function Cash({ f, d, kind }: { f: Finding; d: CashDetail; kind: string }) {
  return (
    <article className="card cash">
      <header><h3>Move {short(d.excess)} out of sweep</h3></header>
      <p className="where">{kind} {tag(f.account_id)}</p>
      <dl className="pairs">
        <div><dt>Cash</dt><dd>{money(d.cash)}</dd></div>
        <div><dt>Kept in reserve</dt><dd>{money(d.reserve)}</dd></div>
        <div><dt>Cost a year</dt><dd>{money(f.value)}</dd></div>
      </dl>
      <p>
        Sweep pays {pct(d.sweep_yield, 2)}{d.sweep_assumed ? " (assumed; not in the file)" : ""}. A Treasury money fund would pay about {pct(d.alternative_yield, 2)}, based on the 13-week bill less 0.20%.
      </p>
    </article>
  );
}

function Positions({ hh, kinds }: { hh: Household; kinds: Map<string, string> }) {
  const rows = hh.positions
    .map((p) => ({ ...p, value: p.price === null ? null : p.price * p.qty }))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  return (
    <details className="block">
      <summary>{plural(rows.length, "position")} in {plural(hh.accounts.length, "account")}</summary>
      <table>
        <thead><tr><th>Security</th><th>Account</th><th className="n">Value</th><th className="n">Gain or loss</th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.account + p.symbol}>
              <td>{p.symbol}</td><td>{kinds.get(p.account)}</td>
              <td className="n">{p.value === null ? "No price" : money(p.value)}</td>
              <td className="n">{p.value === null || p.basis === null ? "Unknown" : money(p.value - p.basis)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

const RATES: [keyof Profile, string][] = [["st_rate", "Short-term gains"], ["lt_rate", "Long-term gains"], ["ordinary_rate", "Ordinary income"]];
const AMOUNTS: [keyof Profile, string][] = [
  ["ytd_st", "Short-term gain"], ["ytd_lt", "Long-term gain"],
  ["carry_st", "Short-term loss carried in"], ["carry_lt", "Long-term loss carried in"],
];

function ProfileForm({ hh, onSaved, onRemoved }: { hh: Household; onSaved(): Promise<unknown>; onRemoved(): void }) {
  const [v, setV] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(RATES.map(([k]) => [k, String(+(hh.profile[k] * 100).toFixed(3))])),
    ...Object.fromEntries(AMOUNTS.map(([k]) => [k, num(hh.profile[k])])),
  }));
  const [message, setMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const field = ([k, label]: [keyof Profile, string], unit: string) => (
    <label key={k}>
      {label}
      <span className="unit" data-unit={unit}>
        <input inputMode="decimal" value={v[k]} onChange={(e) => (setV({ ...v, [k]: e.target.value }), setMessage(null))} />
      </span>
    </label>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = (k: string) => Number(v[k].replace(/[$,%\s]/g, ""));
    if (Object.keys(v).some((k) => Number.isNaN(n(k)))) return setMessage("Enter numbers only.");
    try {
      await api.saveProfile(hh.id, Object.fromEntries([...RATES.map(([k]) => [k, n(k) / 100]), ...AMOUNTS.map(([k]) => [k, n(k)])]) as unknown as Profile);
      await onSaved();
      setMessage("Saved. Findings were rescanned.");
    } catch (err) {
      setMessage((err as Error).message);
    }
  };
  return (
    <form className="form" onSubmit={save}>
      <fieldset><legend>All-in marginal rates</legend>{RATES.map((r) => field(r, "%"))}</fieldset>
      <fieldset><legend>Realized so far in {year(hh.trade_date)}</legend>{AMOUNTS.map((r) => field(r, "$"))}</fieldset>
      {hh.rolled_from && (
        <p className="alert" role="status">
          These figures were entered for {hh.rolled_from}. That year has closed, so its gains and losses were netted into the carryforwards. Check them against the final return, then save.
        </p>
      )}
      <p className="fine">A harvested loss is worth nothing this year unless there are gains to offset, beyond $3,000 against ordinary income. These four figures decide that.</p>
      <div className="row"><button className="primary">Save profile</button>{message && <span role="status">{message}</span>}</div>
      <div className="row danger">
        {confirming ? (
          <>
            <span>Delete all lots, activity and settings for {tag(hh.id)}?</span>
            <button type="button" className="quiet" onClick={() => void api.remove(hh.id).then(onRemoved, (e: Error) => setMessage(e.message))}>Delete household</button>
            <button type="button" className="link" onClick={() => setConfirming(false)}>Keep it</button>
          </>
        ) : <button type="button" className="link" onClick={() => setConfirming(true)}>Delete household…</button>}
      </div>
    </form>
  );
}
