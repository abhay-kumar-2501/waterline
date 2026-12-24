import { CashChart } from "../charts/CashChart.tsx";
import { choose, start, useChoices, type Choices } from "../choices.ts";
import { billRate, idleCash, stateTaxToSwitch, WORTH_MOVING, yearAhead, type Quarter } from "../engine/cash.ts";
import { CASH_SINCE } from "../data/family.ts";
import { DATES, DAYS, TODAY } from "../engine/market.ts";
import { taxReturn } from "../engine/tax.ts";
import { dollars, dollarsAndCents, longDate, monthYear, percent } from "../format.ts";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Page, Say, Section, Split } from "../ui/Page.tsx";
import { Reset } from "../ui/Reset.tsx";
import { Table } from "../ui/Table.tsx";

const NOW = DAYS.length - 1;
/** What bills bought at any quarter's end since the family's cash started waiting have paid at least, in tenths of a percent. */
const LEAST = Math.floor(1000 * Math.min(...DAYS.map((_, i) => billRate(i)).slice(DATES.indexOf(CASH_SINCE)))) / 1000;

export default function IdleCash() {
  const { cash, year } = useChoices();
  const { amount, since, rate } = cash;
  const set = (part: Partial<Choices["cash"]>) => choose({ cash: { ...cash, ...part } });
  const past = idleCash(amount, since, rate);
  const missed = past.bills - past.account;
  const next = yearAhead(amount, rate);
  const tax = taxReturn({ ...year, interest: year.interest + Math.max(0, next) }).total - taxReturn(year).total;

  return (
    <Page
      id="idle-cash"
      title={missed > 0 ? `Cash left lying around has cost them ${dollars(missed)}` : "This account has paid more than the government"}
      lede={
        <p>
          Money you have not invested earns whatever your brokerage, the firm that holds your investments, decides to pay, and some of the
          largest pay almost nothing. The US government pays more to anyone who lends to it for three months at a time. Such a loan is called a
          Treasury bill. It is about as safe as money in the bank, and one bought at the end of any quarter since {CASH_SINCE.slice(0, 4)} has
          paid more than {percent(LEAST, 1)} a year.
        </p>
      }
    >
      <Section title="What the last few years were worth">
        <Split>
          <div>
            <Say>
              They have had <Num label="Uninvested cash" value={amount} onChange={(v) => set({ amount: v })} min={5_000_00} max={1_000_000_00} step={1_000_00} bigStep={25_000_00} unit={100} format={dollars} /> waiting
              since <Num label="Uninvested since" value={since} onChange={(v) => set({ since: v })} min={0} max={NOW - 1} step={1} bigStep={4} typed={false} format={(v) => monthYear(DAYS[v])} />, in an account that pays{" "}
              <Num label="Yearly interest the account pays, in percent" value={rate} onChange={(v) => set({ rate: v })} min={0} max={600} step={1} bigStep={25} unit={100} format={(v) => percent(v / 10_000, 2)} /> a year.
            </Say>
            <p className="mt-5 text-body-phone sm:text-body">
              The account paid them {dollarsAndCents(past.account)}. Treasury bills, renewed every three months, would have paid{" "}
              {dollarsAndCents(past.bills)}, before tax. The rates come from funds that hold such bills and report their prices to the government.
            </p>
            <p className="mt-3">
              <Reset to={{ cash: start.cash }} />
            </p>
          </div>
          <Figure
            title="Three-month Treasury bills, yearly rate"
            note={`Height is the interest rate and width is time, so ${missed > 0 ? `the blue area is the interest they missed. ${paid(rate)}` : "the gold area is the interest the account paid. The blue line is what bills paid."} Drag the marker to move the start.`}
            table={<Quarters rows={past.quarters} />}
          >
            <CashChart quarters={past.quarters} since={since} onSince={(v) => set({ since: v })} />
          </Figure>
        </Split>
      </Section>

      <Section
        title={next >= WORTH_MOVING ? `Every day it waits costs ${dollarsAndCents(Math.round(next / 365))}` : `${next > 0 ? "Little" : "Nothing"} to gain by moving it`}
        text={next >= WORTH_MOVING ? <Worth next={next} kept={next - tax} /> : <Stay rate={rate} next={next} state={next < 0 ? stateTaxToSwitch(amount, rate, year) : 0} />}
      />
    </Page>
  );
}

/** What there is to see of the account's own interest, which can be less than a line is wide. */
function paid(rate: number): string {
  if (!rate) return "The account paid nothing.";
  return `The gold below it is what the account paid${rate < 25 ? `, and at ${percent(rate / 10_000, 2)} it is almost too thin to see` : ""}.`;
}

/** What moving the cash would bring, how it is usually done, and why it so often is not. */
const Worth = ({ next, kept }: { next: number; kept: number }) => (
  <>
    <p>
      A Treasury bill bought on {longDate(TODAY)}, where the chart ends, pays {percent(billRate(NOW), 2)} a year. At that rate, moving the
      money would earn {dollars(next)} more over the next year, {kept < next ? `and after federal tax they would keep ${dollars(kept)} of it` : "and none of it would be taxed"}.
      Most states tax the interest on savings, but none may tax this, so a family in California keeps as much of it as one in Texas.
    </p>
    <p>
      Nobody has to buy the bills one by one. The usual answer is a Treasury money market fund, which buys them for everyone in it. It sits
      in the same account, takes a minute to buy, pays what the bills pay, less a small yearly fee, and gives the money back within a day.
      California, New York and Connecticut leave its interest untaxed only if at least half of the fund is lent to the government, so people
      there should look for one that holds nothing else.
    </p>
    <p>
      Leaving the cash alone is easy because nothing looks wrong: the balance never falls. Regulators have noticed. In January 2025 the
      advisory arms of Wells Fargo and Merrill Lynch agreed to pay $60 million to settle charges that they lacked proper rules for putting
      clients first when choosing where idle cash sits. At times it earned almost four percentage points less than the alternatives. Neither
      firm admitted or denied the findings.
    </p>
  </>
);

/** The most that any state takes of a dollar of interest: California's highest rate. */
const HIGHEST_STATE_TAX = 0.133;

/** `state` is the part of the account's interest that a state would have to take before the bills come out ahead. */
const Stay = ({ rate, next, state }: { rate: number; next: number; state: number }) => (
  <p>
    A Treasury bill bought on {longDate(TODAY)}, where the chart ends, pays {percent(billRate(NOW), 2)} a year, and this account pays{" "}
    {percent(rate / 10_000, 2)}.{" "}
    {next >= 0
      ? `Moving the money would earn only ${dollars(next)} more in a year. It is worth more in a state that taxes the interest on savings, because none may tax what Treasury bills pay.`
      : state > HIGHEST_STATE_TAX
        ? "So for now the money is best left where it is, even in the state with the highest tax."
        : `So for now it is best left where it is, unless their state taxes interest. None may tax what Treasury bills pay, so wherever the state takes more than ${percent(state, 1)} of the account's interest, the bills still leave more.`}{" "}
    Both rates move, and the account can lower its own on any day, so it is worth comparing the two again every few months.
  </p>
);

const Quarters = ({ rows }: { rows: readonly Quarter[] }) => (
  <Table<Quarter>
    scrolls="Interest, three months at a time"
    rows={rows}
    keyOf={(q) => String(q.from)}
    columns={[
      { head: "Three months to", cell: (q) => longDate(q.to) },
      { head: "Bill rate", right: true, cell: (q) => percent(q.billRate, 2) },
      { head: "Bills paid", right: true, cell: (q) => dollarsAndCents(q.bills) },
      { head: "Account paid", right: true, cell: (q) => dollarsAndCents(q.account) },
    ]}
    foot={
      <tr className="align-baseline">
        <td className="sticky left-0 bg-paper py-2.5 pr-4">From {longDate(TODAY)}</td>
        <td className="py-2.5 pr-4 text-right tabular-nums">{percent(billRate(NOW), 2)}</td>
        <td />
        <td />
      </tr>
    }
  />
);
