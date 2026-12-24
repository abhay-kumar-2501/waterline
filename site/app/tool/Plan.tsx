import { useMemo, useState } from "react";
import { MoveChart, UNTAXED } from "../charts/MoveChart.tsx";
import { TaxYears } from "../charts/TaxYears.tsx";
import { JOBS } from "../data/names.ts";
import { color, tone } from "../design.ts";
import { iso } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { nameOf } from "../engine/market.ts";
import { allAtOnce, investedIn, isDone, type Plan as Solved, type PlanInput, type PlanYear } from "../engine/plan.ts";
import { premiumsAfter } from "../engine/reasons.ts";
import { usePlan } from "../engine/usePlan.ts";
import { dollars, inText, longDate, list, percent } from "../format.ts";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Terms } from "../ui/Page.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";
import { Trades } from "../ui/Trades.tsx";
import { holdingsOf, planInput, planYears } from "./client.ts";
import { Field, Fields, Filing, Money } from "./Fields.tsx";
import { useDesk } from "./store.ts";
import { Take } from "./Take.tsx";
import { Bench, Part, Work } from "./Tool.tsx";

const JOB_NAMES: Readonly<Record<string, string>> = { SPY: "US stocks", SPDW: "Overseas stocks", SPEM: "Emerging markets", IUSB: "US bonds" };
const PARTS = Object.keys(JOBS).filter((j) => j !== "IUSB");

/** A round number above an amount, for the top of a scale. */
const roundUp = (cents: number) => {
  const step = 10 ** Math.floor(Math.log10(Math.max(cents, 1_000_00))) / 2;
  return Math.ceil(cents / step) * step;
};

export default function Plan() {
  const { client, work, set, setYear } = useDesk();
  const { goal, move, year, reserve, cash } = work;
  const wanted = useMemo(() => planInput(client, work), [client, goal, move, year, reserve, cash.amount]);
  const { plan, input = wanted, busy, error } = usePlan(wanted);
  const [date, setDate] = useState(0);
  const atOnce = useMemo(() => Math.max(0, allAtOnce(input)), [input]);
  const [first, last] = planYears(client);
  const setMove = (part: Partial<typeof move>) => set({ move: { ...move, ...part } });
  const setPart = (job: string, part: number) => {
    const next = { ...goal, [job]: part };
    set({ goal: { ...next, IUSB: 1000 - sum(PARTS, (j) => next[j]) } });
  };
  const most = Math.max(5_000_00, roundUp(atOnce));
  const waiting = `space-y-12 transition-opacity ${busy ? "opacity-50" : ""}`;
  const nothing = investedIn(wanted) <= 0;

  return (
    <Bench place="tool-plan" answer={nothing ? "There is nothing to plan yet" : plan ? answer(input, plan, atOnce) : error ? "No plan was found" : "Working out the plan"}>
      <Work
        fields={
          <>
            <Fields title="Goal">
              {PARTS.map((job) => (
                <Field key={job} name={JOB_NAMES[job]}>
                  <Num label={`${JOB_NAMES[job]}, in percent of everything`} value={goal[job]} onChange={(v) => setPart(job, v)} min={0} max={goal[job] + goal.IUSB} step={10} bigStep={50} unit={10} format={(v) => percent(v / 1000)} />
                </Field>
              ))}
              <Field name="US bonds, the rest">{percent(goal.IUSB / 1000)}</Field>
              <Money name="Keep in cash" value={Math.min(reserve, cash.amount)} onChange={(reserve) => set({ reserve })} max={cash.amount} />
            </Fields>
            <Fields title="Limits">
              <Money name="Most tax in any one year" value={move.limit} onChange={(limit) => setMove({ limit })} max={most} />
              <Field name="Finish in">
                <Num label="Finish in" value={move.finish} onChange={(finish) => setMove({ finish })} min={first} max={last} step={1} bigStep={1} format={String} typed={false} />
              </Field>
            </Fields>
            <Fields title="Income">
              <Filing year={year} setYear={setYear} />
              <Money name="Wages and pensions" value={year.wages} onChange={(wages) => setYear({ wages })} max={900_000_00} />
              <Field name="Last year with them">
                <Num label="Last year with these wages" value={move.lastWages} onChange={(lastWages) => setMove({ lastWages })} min={first} max={last} step={1} bigStep={1} format={String} typed={false} />
              </Field>
              <Money name="Pension after that" value={move.pension} onChange={(pension) => setMove({ pension })} max={300_000_00} />
              <Money name="Profit already taken this year" value={year.long} onChange={(long) => setYear({ long })} min={-400_000_00} max={400_000_00} />
            </Fields>
            <p className="mt-4 text-small text-slate" role="status">
              {busy ? "Solving. A large portfolio can take a few seconds." : (error ?? "")}
            </p>
          </>
        }
      >
        {plan && (
          <div className={waiting}>
            <Figure title={`Tax added by the sales, ${dollars(plan.total)} in all`} note="The dashed outline is the tax if everything moved this year. Drag the limit up or down, or move the year in which the wages stop.">
              <TaxYears from={input.from} plan={plan} atOnce={atOnce} limit={move.limit} most={Math.max(most, move.limit)} onLimit={(limit) => setMove({ limit })} lastWages={move.lastWages} onLastWages={(lastWages) => setMove({ lastWages })} />
            </Figure>
            <Years input={input} plan={plan} />
          </div>
        )}
      </Work>
      {plan && (
        <div className={waiting}>
          <div className="mt-14">
            <Figure
              title="Where the money is after each date"
              note={
                <>
                  <Swatch fill={tone[0]} name="In the right place," /> <Swatch fill={color.sand} name="worth more than it cost," /> <Swatch fill={color.water} name="worth less," /> <Swatch fill={UNTAXED} name="not taxed." /> Point at a band or tap it to see
                  what it is.
                </>
              }
            >
              <MoveChart input={input} plan={plan} picked={Math.min(date, plan.years.length - 1)} onPick={setDate} />
            </Figure>
          </div>
          <Part title="Every trade">
            <Take name="plan" rows={orders(plan)} />
            {plan.years.map((y) => (
              <section key={y.year} className="mt-9 first-of-type:mt-6">
                <h3 className="font-semibold">
                  {longDate(y.on)} <span className="font-normal text-slate">{moves(y) ? `${dollars(y.added)} of tax, ${percent(y.placed, 1)} in place afterwards` : isDone(y) ? "nothing left to do" : "nothing can move within the limit"}</span>
                </h3>
                <div className="-mt-6">
                  <Trades year={y} />
                </div>
              </section>
            ))}
          </Part>
          <Part title="What the plan counts on">
            <div className="max-w-[860px] text-small">
              <Terms items={counts(input, plan, client.retirement.length > 0, twins(input, holdingsOf(client).map((h) => h.ticker)))} />
            </div>
          </Part>
        </div>
      )}
    </Bench>
  );
}

const moves = (y: PlanYear) => y.sold.length + y.bought.length + y.retirement.sold.length + y.retirement.bought.length > 0;

function answer(input: PlanInput, plan: Solved, atOnce: number): string {
  const done = plan.years.find(isDone);
  const end = plan.years.at(-1)!;
  if (!done) return `${percent(Math.min(0.99, end.placed))} of the money is in place by ${end.year}, within ${dollars(input.limit)} of tax a year`;
  const tax = plan.total > 0 ? `for ${dollars(plan.total)} of tax` : plan.total < 0 ? `and ${dollars(-plan.total)} less tax to pay` : "without any tax";
  return `Everything is in place by ${longDate(done.on)}, ${tax}${done !== plan.years[0] && atOnce > plan.total ? ` instead of ${dollars(atOnce)} at once` : ""}`;
}

const Years = ({ input, plan }: { input: PlanInput; plan: Solved }) => (
  <section>
    <h2 className="text-heading font-[620] flared">Year by year</h2>
    <div className="mt-2">
      <Table<PlanYear>
        rows={plan.years}
        keyOf={(y) => String(y.year)}
        columns={[
          { head: "Date", cell: (y) => longDate(y.on), className: "whitespace-nowrap" },
          { head: "Profit taken", right: true, wide: true, cell: (y) => dollars(sum(y.sold, (s) => Math.max(0, s.gain))) },
          { head: "Losses used", right: true, wide: true, cell: (y) => dollars(sum(y.sold, (s) => Math.max(0, -s.gain))) },
          { head: "Tax added", right: true, cell: (y) => dollars(y.added) },
          { head: "Whole tax bill", right: true, wide: true, cell: (y) => dollars(y.tax.total) },
          { head: "Medicare, two years later", right: true, wide: true, cell: (y) => dollars(premiumsAfter(input, y.tax.income)) },
          { head: "In place", right: true, cell: (y) => percent(y.placed, 1) },
        ]}
      />
    </div>
  </section>
);

function orders(plan: Solved): string[][] {
  const row = (on: number, account: string, action: string, t: { ticker: string; shares: number; value: number }, gain?: number) => [iso(on), account, action, t.ticker, String(t.shares / 1000), (t.value / 100).toFixed(2), gain === undefined ? "" : (gain / 100).toFixed(2)];
  return [
    ["Date", "Account", "Action", "Symbol", "Shares", "Worth", "Profit or loss", "Bought"],
    ...plan.years.flatMap((y) => [
      ...y.sold.map((s) => [...row(y.on, "Taxable", "Sell", s, s.gain), s.lot.bought ? iso(s.lot.bought) : ""]),
      ...y.retirement.sold.map((t) => [...row(y.on, "Retirement", "Sell", t), ""]),
      ...y.bought.map((t) => [...row(y.on, "Taxable", "Buy", t), ""]),
      ...y.retirement.bought.map((t) => [...row(y.on, "Retirement", "Buy", t), ""]),
    ]),
  ];
}

/** Holdings that may stay, because they do the job of a fund in the goal. */
const twins = (input: PlanInput, held: readonly string[]) => held.filter((t) => t in input.alike);

function counts(input: PlanInput, plan: Solved, retirement: boolean, stay: readonly string[]): { about: string; text: string }[] {
  const funds = Object.entries(input.goal).map(([t, part]) => `${percent(part / 1000)} in ${inText(nameOf(t))}`);
  const small = sum(input.lots, (l) => l.parts ?? 0);
  return [
    { about: "The goal", text: `${list(funds)}.${stay.length ? ` ${list(stay.map((t) => t))} may stay, because ${stay.length > 1 ? "they do" : "it does"} the same job as one of these.` : ""}` },
    { about: "How good it is", text: `A solver weighs every purchase, account and date together. Any other plan within the same limits could put at most ${dollars(plan.within)} in place a year sooner.` },
    { about: "Losses", text: "Nothing is bought within 30 days of selling it at a loss. For that, automatic reinvesting has to be off in every account." },
    { about: "Prices and rules", text: "Today's prices and the federal rules for 2026, throughout. Solve it again before each date." },
    ...(retirement ? [{ about: "Retirement accounts", text: "They are planned as one account. If there are several, split the trades between them." }] : []),
    ...(small > 1 ? [{ about: "Small purchases", text: `${small} purchases worth less than $2,500 each are grouped by holding, and each group is sold in one go or kept.` }] : []),
    { about: "Medicare", text: "What people over 65 pay on top of the usual premium because of a year's income, for everyone on the return, at this year's prices." },
    { about: "Not included", text: "State tax, and the subsidy for health insurance before 65, which more income can end." },
  ];
}
