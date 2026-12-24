import { CashChart } from "../charts/CashChart.tsx";
import { billRate, idleCash, simpleInterest, stateTaxToSwitch, yearAhead } from "../engine/cash.ts";
import { DAYS } from "../engine/market.ts";
import { taxReturn } from "../engine/tax.ts";
import { dollars, dollarsAndCents, longDate, monthYear, percent } from "../format.ts";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Field, Fields, Money, TaxYear } from "./Fields.tsx";
import { useDesk } from "./store.ts";
import type { Work as Decided } from "./client.ts";
import { Bench, Work } from "./Tool.tsx";

const NOW = DAYS.length - 1;

export default function Cash() {
  const { client, work, set, setYear } = useDesk();
  const { year } = work;
  const { amount, since, rate } = work.cash;
  const setCash = (part: Partial<Decided["cash"]>) => set({ cash: { ...work.cash, ...part } });
  const past = idleCash(amount, since, rate);
  const missed = past.bills - past.account;
  const more = yearAhead(amount, rate);
  const account = simpleInterest(amount, rate, 365);
  const taxOn = (interest: number) => taxReturn({ ...year, interest: year.interest + interest }).total - taxReturn(year).total;
  const [taxA, taxB] = [taxOn(account), taxOn(account + more)];
  const kept = more - (taxB - taxA);
  const state = more < 0 && account > 0 ? stateTaxToSwitch(amount, rate, year) : 0;

  return (
    <Bench
      place="tool-cash"
      answer={!amount ? "There is no uninvested cash" : more > 0 ? `Moving the cash would leave ${dollars(kept)} more after tax in the next year` : "The account pays more than Treasury bills do"}
    >
      <Work
        fields={
          <>
            <Fields title="Cash">
              <Money name="Uninvested cash" value={amount} onChange={(amount) => setCash({ amount })} max={1_000_000_00} />
              <Field name="Yearly interest it earns">
                <Num label="Yearly interest it earns, in percent" value={rate} onChange={(rate) => setCash({ rate })} min={0} max={600} step={1} bigStep={25} unit={100} format={(v) => percent(v / 10_000, 2)} />
              </Field>
              <Field name="Uninvested since">
                <Num label="Uninvested since" value={since} onChange={(since) => setCash({ since })} min={0} max={NOW - 1} step={1} bigStep={4} typed={false} format={(v) => monthYear(DAYS[v])} />
              </Field>
            </Fields>
            <TaxYear client={client} year={year} setYear={setYear} title="Tax year" />
          </>
        }
      >
        <section>
          <h2 className="text-heading font-[620] flared">The next twelve months</h2>
          <p className="mt-1.5 max-w-measure text-small text-slate">
            Three-month Treasury bills bought on {longDate(DAYS[NOW])} pay {percent(billRate(NOW), 2)} a year, and this carries that rate forward. A Treasury money market
            fund pays about the same, less its fee.
          </p>
          <table className="mt-3 w-full text-small tabular-nums">
            <thead>
              <tr className="border-b border-ink text-tiny text-slate">
                <th scope="col" className="py-2 text-left font-normal">
                  <span className="sr-only">Amount</span>
                </th>
                {["Account", "Bills", "Difference"].map((name) => (
                  <th key={name} scope="col" className="py-2 pl-4 text-right font-normal">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Interest", account, account + more],
                  ["Federal tax on it", -taxA, -taxB],
                  ["Kept", account - taxA, account + more - taxB],
                ] as const
              ).map(([name, a, b], i) => (
                <tr key={name} className={`border-b border-line ${i === 2 ? "font-semibold" : ""}`}>
                  <th scope="row" className={`py-2.5 text-left ${i === 2 ? "" : "font-normal"}`}>
                    {name}
                  </th>
                  <td className="py-2.5 pl-4 text-right">{dollarsAndCents(a)}</td>
                  <td className="py-2.5 pl-4 text-right">{dollarsAndCents(b)}</td>
                  <td className="py-2.5 pl-4 text-right">{dollarsAndCents(b - a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 max-w-measure text-small">
            {state > 0
              ? `No state may tax what the bills pay. They come out ahead wherever the state takes more than ${percent(state, 1)} of the account's interest.`
              : "Where the state taxes interest, the bills win by more, because no state may tax what they pay."}
          </p>
        </section>
        <Figure
          title={missed >= 0 ? `Missed since ${monthYear(DAYS[since])}: ${dollarsAndCents(missed)}` : `Ahead of bills since ${monthYear(DAYS[since])}: ${dollarsAndCents(-missed)}`}
          note={`Bills would have paid ${dollarsAndCents(past.bills)} and the account ${dollarsAndCents(past.account)}, before tax, at the rates entered here. Drag the marker to move the start.`}
        >
          <CashChart quarters={past.quarters} since={since} onSince={(since) => setCash({ since })} />
        </Figure>
      </Work>
    </Bench>
  );
}
