import { Fragment, useMemo, useState } from "react";
import { MoveChart, UNTAXED } from "../charts/MoveChart.tsx";
import { TaxYears } from "../charts/TaxYears.tsx";
import { JOBS } from "../data/names.ts";
import { color, tone } from "../design.ts";
import { iso } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { nameOf } from "../engine/market.ts";
import { allAtOnce, investedIn, isDone, type LotSale, type Plan as Solved, type PlanInput, type PlanYear } from "../engine/plan.ts";
import { premiumsAfter } from "../engine/reasons.ts";
import { stages, type Kind } from "../engine/stages.ts";
import { usePlan } from "../engine/usePlan.ts";
import { capital, count, dollars, inText, list, longDate, percent, rate } from "../format.ts";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Terms } from "../ui/Page.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";
import { Trades } from "../ui/Trades.tsx";
import { holdingsOf, planInput, planYears, worthIn, type Client } from "./client.ts";
import { Field, Fields, Filing, Money, MOST, roundNumbers } from "./Fields.tsx";
import { priceDays } from "./reading.ts";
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
  const { client, work } = useDesk();
  const { goal, move, year, reserve, cash } = work;
  const input = useMemo(() => planInput(client, work), [client, goal, move, year, reserve, cash.amount]);
  if (investedIn({ ...input, reserve: 0 }) > 0) return <Planned wanted={input} />;
  return (
    <Bench place="tool-plan" answer="There is nothing to plan">
      <p className="mt-4 max-w-measure text-body-phone sm:text-body">A plan needs investments with a value, or cash to invest.</p>
    </Bench>
  );
}

function Planned({ wanted }: { wanted: PlanInput }) {
  const { client, work, set, setYear } = useDesk();
  const { goal, move, year, reserve, cash } = work;
  const { plan, input = wanted, busy, error } = usePlan(wanted);
  const [date, setDate] = useState(0);
  const atOnce = useMemo(() => Math.max(0, allAtOnce(input)), [input]);
  const [first, last] = planYears(client);
  const setMove = (part: Partial<typeof move>) => set({ move: { ...move, ...part } });
  const setPart = (job: string, part: number) => {
    const next = { ...goal, [job]: part };
    set({ goal: { ...next, IUSB: 1000 - sum(PARTS, (j) => next[j]) } });
  };
  // Nothing in a retirement account is taxed, so with only those there is no tax to limit.
  const taxed = wanted.lots.length > 0;
  const most = Math.max(2_000_00, roundUp(Math.max(atOnce, move.limit)));
  // A plan for the choices before these is still worth seeing, but never as the answer to these.
  const old = busy || error !== undefined;
  const waiting = `transition-opacity ${old ? "opacity-50" : ""}`;
  const status = busy
    ? plan ? "Working out a new plan. Until it is there, you see the one before." : "The solver weighs every purchase, account and date together."
    : error ? `${reason(error)}${plan ? " What you see is the plan from before." : ""}` : "";
  // Next to the chart it would push the chart away from under the pointer.
  const said = (
    <p className={`min-h-[22px] text-small text-slate sm:max-lg:col-span-2 ${plan ? "mt-4" : ""}`} role="status">
      {status}
    </p>
  );

  return (
    <Bench place="tool-plan" answer={error ? noPlan(error) : plan ? <span className={waiting}>{answer(input, plan, atOnce)}</span> : "Working out the plan"}>
      <Work
        fields={
          <>
            <Fields title="Goal">
              {PARTS.map((job) => (
                <Field key={job} name={JOB_NAMES[job]}>
                  <Num label={`${JOB_NAMES[job]}, in percent of everything`} value={goal[job]} onChange={(v) => setPart(job, v)} min={0} max={goal[job] + goal.IUSB} step={10} bigStep={50} unit={10} format={rate} />
                </Field>
              ))}
              <Field name="US bonds, the rest">{rate(goal.IUSB)}</Field>
              <Money name="Keep in cash" value={Math.min(reserve, cash.amount)} onChange={(reserve) => set({ reserve })} max={cash.amount} />
            </Fields>
            <Fields title="Limits">
              {taxed && <Money name="Most tax in any one year" value={move.limit} onChange={(limit) => setMove({ limit })} max={most} />}
              <Field name="Finish in">
                <Num label="Finish in" value={move.finish} onChange={(finish) => setMove({ finish })} min={first} max={last} step={1} bigStep={1} format={String} typed={false} />
              </Field>
            </Fields>
            {taxed && (
              <Fields title="Income" note={roundNumbers(client, year)}>
                <Filing year={year} setYear={setYear} />
                <Money name="Wages and pensions" value={year.wages} onChange={(wages) => setYear({ wages })} max={MOST.income} />
                <Field name="Wages stop after">
                  <Num label="Last year with these wages" value={move.lastWages} onChange={(lastWages) => setMove({ lastWages })} min={first} max={last} step={1} bigStep={1} format={String} typed={false} />
                </Field>
                <Money name="Pension after that" value={move.pension} onChange={(pension) => setMove({ pension })} max={MOST.income} />
                <Money name="Long-term profit taken so far" value={year.long} onChange={(long) => setYear({ long })} min={-MOST.profit} max={MOST.profit} />
              </Fields>
            )}
            {plan && said}
          </>
        }
      >
        {!plan && said}
        {plan && (
          <div className={`space-y-12 ${waiting}`}>
            {taxed && (
              <Figure
                title={isLess(plan.total) ? `The sales take ${dollars(-plan.total)} off the tax in all` : `Tax added by the sales, ${dollars(plan.total)} in all`}
                note={`${atOnce > 0 ? "The dashed outline is the tax if everything moved this year. " : ""}Drag the limit up or down${move.lastWages <= plan.years.at(-1)!.year ? ", or move the year in which the wages stop" : ""}.`}
              >
                <TaxYears from={input.from} plan={plan} atOnce={atOnce} limit={move.limit} most={most} onLimit={(limit) => setMove({ limit })} lastWages={move.lastWages} onLastWages={(lastWages) => setMove({ lastWages })} />
              </Figure>
            )}
            <Years input={input} plan={plan} />
          </div>
        )}
      </Work>
      {plan && (
        <div className={waiting}>
          <div className="mt-14">
            <Figure title="Where the money is after each date" note={<Key input={input} plan={plan} />}>
              <MoveChart input={input} plan={plan} picked={Math.min(date, plan.years.length - 1)} onPick={setDate} />
            </Figure>
          </div>
          {plan.years.some(moves) && (
            <Part title="Every trade">
              {/* Nobody should take away trades that belong to other choices. */}
              <div className={old ? "invisible" : ""}>
                <Take name="plan" rows={orders(plan)} />
              </div>
              {plan.years.map((y) => (
                <section key={y.year} className="mt-9 first-of-type:mt-6">
                  <h3 className="font-semibold">
                    {longDate(y.on)} <span className="font-normal text-slate">{after(input, y)}</span>
                  </h3>
                  <div className="-mt-6">
                    <Trades year={y} />
                  </div>
                </section>
              ))}
            </Part>
          )}
          <Part title="What the plan counts on">
            <div className="max-w-[860px] text-small">
              <Terms items={counts(input, plan, client)} />
            </div>
          </Part>
        </div>
      )}
    </Bench>
  );
}

/** Either the planner looked and found nothing, or the solver never ran, and then no other choice would help. */
const ran = (error: string) => error === "No plan was found.";
const noPlan = (error: string) => (ran(error) ? "No plan was found for these choices" : "No plan could be worked out");
const reason = (error: string) => (ran(error) ? "Another limit or another last year may help." : "The solver could not run in this browser.");

/** What the colors in the picture stand for, as far as this client has them. */
function Key({ input, plan }: { input: PlanInput; plan: Solved }) {
  const { bands } = useMemo(() => stages(input, plan), [input, plan]);
  const has = (...kinds: Kind[]) => bands.some((b) => kinds.includes(b.kind) && b.values.some((v) => v > 0));
  const parts = [
    has("goal") && { fill: tone[0], name: "in the right place" },
    has("profit") && { fill: color.sand, name: "worth more than it cost" },
    has("loss") && { fill: color.water, name: "worth less" },
    has("untaxed") && { fill: UNTAXED, name: "not taxed" },
  ].filter((p) => p !== false);
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={p.name}>
          <Swatch fill={p.fill} name={`${i ? p.name : capital(p.name)}${i < parts.length - 1 ? "," : "."}`} />{" "}
        </Fragment>
      ))}
      Point at a band or tap it to see what it is.
    </>
  );
}

const moves = (y: PlanYear) => y.sold.length + y.bought.length + y.retirement.sold.length + y.retirement.bought.length > 0;

/** Money in the wrong place after a date, in cents. */
const misplaced = (input: PlanInput, y: PlanYear) => Math.round((1 - y.placed) * investedIn(input));
/** The planner places no sale under $2,500, and whole shares never add up to a goal exactly. In a small portfolio what is left over is a larger part of it. */
const isSettled = (input: PlanInput, y: PlanYear) => isDone(y) || misplaced(input, y) < Math.min(2_500_00, investedIn(input) / 20);

/** Whether the tax goes down by something that shows in whole dollars. */
const isLess = (added: number) => added <= -50;

/** What one date does, in a line. */
function after(input: PlanInput, y: PlanYear): string {
  if (!moves(y)) return isSettled(input, y) ? "nothing left to do" : "no trades";
  return `${isLess(y.added) ? `${dollars(-y.added)} less tax` : `${dollars(y.added)} of tax`}, ${percent(y.placed, 1)} in place afterwards`;
}

function answer(input: PlanInput, plan: Solved, atOnce: number): string {
  const done = plan.years.find((y) => isSettled(input, y));
  const end = plan.years.at(-1)!;
  if (done && !plan.years.some(moves)) return "Everything is already in place";
  if (!done) return `${percent(Math.min(0.99, end.placed))} of the money is in place by ${end.year}, ${input.limit ? `within ${dollars(input.limit)} of tax a year` : "without more tax in any year"}`;
  const tax = plan.total >= 50 ? `for ${dollars(plan.total)} of tax` : isLess(plan.total) ? `with ${dollars(-plan.total)} less tax to pay` : "without any tax";
  return `Everything${isDone(done) ? "" : ` but ${dollars(misplaced(input, done))}`} is in place by ${longDate(done.on)}, ${tax}${done !== plan.years[0] && plan.total >= 0 && atOnce > plan.total ? ` instead of ${dollars(atOnce)} at once` : ""}`;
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
          { head: "Losses taken", right: true, wide: true, cell: (y) => dollars(sum(y.sold, (s) => Math.max(0, -s.gain))) },
          { head: "Tax added", right: true, cell: (y) => dollars(y.added) },
          { head: "Whole tax bill", right: true, wide: true, cell: (y) => dollars(y.tax.total) },
          { head: "Medicare, two years later", right: true, wide: true, cell: (y) => dollars(premiumsAfter(input, y.tax.income)) },
          { head: "In place", right: true, cell: (y) => percent(y.placed, 1) },
        ]}
      />
    </div>
  </section>
);

/** When something was bought. Many small purchases are sold as one, and a file does not always say. */
const boughtOn = ({ parts = 0, bought }: LotSale["lot"] & { parts?: number }) => (parts > 1 ? `${count(parts)} small purchases` : bought ? iso(bought) : "");

function orders(plan: Solved): string[][] {
  const row = (on: number, account: string, action: string, t: { ticker: string; shares: number; value: number }, gain?: number) => [iso(on), account, action, t.ticker, String(t.shares / 1000), (t.value / 100).toFixed(2), gain === undefined ? "" : (gain / 100).toFixed(2)];
  return [
    ["Date", "Account", "Action", "Symbol", "Shares", "Worth", "Profit or loss", "Bought"],
    ...plan.years.flatMap((y) => [
      ...y.sold.map((s) => [...row(y.on, "Taxable", "Sell", s, s.gain), boughtOn(s.lot)]),
      ...y.retirement.sold.map((t) => [...row(y.on, "Retirement", "Sell", t), ""]),
      ...y.bought.map((t) => [...row(y.on, "Taxable", "Buy", t), ""]),
      ...y.retirement.bought.map((t) => [...row(y.on, "Retirement", "Buy", t), ""]),
    ]),
  ];
}

function counts(input: PlanInput, plan: Solved, client: Client): { about: string; text: string }[] {
  const funds = Object.entries(input.goal).map(([t, part]) => `${rate(part)} in ${inText(nameOf(t))}`);
  const stay = holdingsOf(client).map((h) => h.ticker).filter((t) => t in input.alike);
  const piece = [...new Set(input.lots.filter((l) => l.whole && !((l.parts ?? 0) > 1) && l.shares < 1000 && worthIn(input, l) >= 2_500_00).map((l) => inText(nameOf(l.ticker))))];
  const small = sum(input.lots, (l) => ((l.parts ?? 0) > 1 ? l.parts! : 0));
  return [
    { about: "The goal", text: `${list(funds)}.${stay.length ? ` ${list(stay)} may stay, because ${stay.length > 1 ? "they do" : "it does"} the same job as one of these.` : ""}` },
    { about: "How good it is", text: `A solver weighs every purchase, account and date together. ${plan.within <= investedIn(input) ? `Any other plan within the same limits could put at most ${dollars(plan.within)} in place a year sooner.` : "This time it could not rule out a much better plan within the same limits."}` },
    { about: "Losses", text: "Nothing is bought within 30 days of selling it at a loss. For that, automatic reinvesting has to be off in every account." },
    { about: "Prices and rules", text: `Prices from ${priceDays(client)} and the federal rules for 2026, throughout. Solve it again before each date.` },
    ...(client.retirement.length + client.retirementCash ? [{ about: "Retirement accounts", text: "They are planned as one account. If there are several, split the trades between them." }] : []),
    ...(small ? [{ about: "Small purchases", text: `${capital(count(small))} purchases worth less than $2,500 each are grouped by holding, by profit or loss and by how long they were held. Each group is sold in one go or kept.` }] : []),
    ...(piece.length ? [{ about: "Parts of a share", text: `Less than one share of ${list(piece)} is sold in one go, so the limit has to cover all of its tax in one year.` }] : []),
    ...(client.cash < 0 ? [{ about: "Debt", text: `The account owes ${dollars(-client.cash)}. The plan leaves that as it is.` }] : []),
    { about: "Medicare", text: "What people over 65 pay on top of the usual premium because of a year's income, for everyone on the return, at this year's prices." },
    { about: "Not included", text: "State tax, and the subsidy for health insurance before 65, which more income can end." },
  ];
}
