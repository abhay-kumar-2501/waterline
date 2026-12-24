import { CashChart } from "../charts/CashChart.tsx";
import { billRate, idleCash, simpleInterest, stateTaxToSwitch, yearAhead } from "../engine/cash.ts";
import { DAYS } from "../engine/market.ts";
import { taxReturn } from "../engine/tax.ts";
import { dollars, dollarsAndCents, longDate, monthYear, percent } from "../format.ts";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Field, Fields, Money, MOST, TaxYear } from "./Fields.tsx";
import { Table } from "../ui/Table.tsx";
import type { Client, Work as Decided } from "./client.ts";
import { useDesk } from "./store.ts";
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

  const from = client.file && amount && rate === client.rate ? `The file does not say what the account pays or since when the cash has been there, so this starts from ${percent(client.rate / 10_000, 2)}.` : undefined;
  const rows: Line[] = [
    { name: "Interest", account, bills: account + more },
    { name: "Federal tax on it", account: -taxA, bills: -taxB },
  ];

  return (
    <Bench place="tool-cash" answer={answer(amount, client, more, kept)}>
      <Work
        fields={
          <>
            <Fields title="Cash" note={from}>
              <Money name="Uninvested cash" value={amount} onChange={(amount) => setCash({ amount })} max={MOST.income} />
              {amount > 0 && (
                <>
                  <Field name="Yearly interest it earns">
                    <Num label="Yearly interest it earns, in percent" value={rate} onChange={(rate) => setCash({ rate })} min={0} max={600} step={1} bigStep={25} unit={100} format={(v) => percent(v / 10_000, 2)} />
                  </Field>
                  <Field name="Uninvested since">
                    <Num label="Uninvested since" value={since} onChange={(since) => setCash({ since })} min={0} max={NOW - 1} step={1} bigStep={4} typed={false} format={(v) => monthYear(DAYS[v])} />
                  </Field>
                </>
              )}
            </Fields>
            {amount > 0 && <TaxYear client={client} year={year} setYear={setYear} title="Tax year" />}
          </>
        }
      >
        {amount > 0 && (
          <>
            <section>
              <h2 className="text-heading font-[620] flared">The next twelve months</h2>
              <p className="mt-1.5 max-w-measure text-small text-slate">
                Three-month Treasury bills bought on {longDate(DAYS[NOW])} pay {percent(billRate(NOW), 2)} a year, and this carries that rate forward. A Treasury money
                market fund pays about the same, less its fee.
              </p>
              <div className="mt-3">
                <Table<Line>
                  rows={rows}
                  keyOf={(r) => r.name}
                  columns={[
                    { head: <span className="sr-only">Amount</span>, cell: (r) => r.name },
                    { head: "Account", right: true, cell: (r) => dollarsAndCents(r.account) },
                    { head: "Bills", right: true, cell: (r) => dollarsAndCents(r.bills) },
                    { head: "Difference", right: true, wide: true, cell: (r) => dollarsAndCents(r.bills - r.account) },
                  ]}
                  foot={
                    <tr className="font-semibold">
                      <td className="py-2.5 pr-4">Kept</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">{dollarsAndCents(account - taxA)}</td>
                      <td className="py-2.5 text-right tabular-nums sm:pr-4">{dollarsAndCents(account + more - taxB)}</td>
                      <td className="hidden py-2.5 text-right tabular-nums sm:table-cell">{dollarsAndCents(kept)}</td>
                    </tr>
                  }
                />
              </div>
              <p className="mt-4 max-w-measure text-small">
                {byState(more, state)}
                {client.retirementCash > 0 && ` Another ${dollars(client.retirementCash)} waits in retirement accounts, where the interest is not taxed.`}
              </p>
            </section>
            <Figure
              title={missed >= 0 ? `Missed since ${monthYear(DAYS[since])}: ${dollarsAndCents(missed)}` : `Ahead of bills since ${monthYear(DAYS[since])}: ${dollarsAndCents(-missed)}`}
              note={`Before tax, bills would have paid ${dollarsAndCents(past.bills)} and the account ${dollarsAndCents(past.account)}, if it always paid what it pays now. Height is the yearly rate. Drag the marker to move the start.`}
            >
              <CashChart quarters={past.quarters} since={since} onSince={(since) => setCash({ since })} />
            </Figure>
          </>
        )}
      </Work>
    </Bench>
  );
}

interface Line {
  name: string;
  account: number;
  bills: number;
}

function answer(amount: number, { cash, retirementCash }: Client, more: number, kept: number): string {
  if (!amount && cash < 0) return `The account owes ${dollars(-cash)}, so there is no cash to move`;
  if (!amount) return `There is no uninvested cash${retirementCash > 0 ? " outside the retirement accounts" : ""}`;
  if (more > 0) return `Moving the cash to Treasury bills would leave ${dollarsAndCents(kept)} more after tax in the next year`;
  return more ? "The account pays more than Treasury bills do" : "The account pays as much as Treasury bills do";
}

/** The most that any state takes of a dollar of interest: California's highest rate. */
const HIGHEST_STATE_TAX = 0.133;

/** No state may tax what bills pay, and that can decide between the two. */
function byState(more: number, state: number): string {
  if (more > 0) return "Where the state taxes interest, the bills win by more, because no state may tax what they pay.";
  if (!more) return "Where the state taxes interest, the bills come out ahead, because no state may tax what they pay.";
  return state > HIGHEST_STATE_TAX
    ? "No state may tax what the bills pay, but even the highest state tax would not close this gap."
    : `No state may tax what the bills pay. They come out ahead wherever the state takes more than ${percent(state, 1)} of the account's interest.`;
}
