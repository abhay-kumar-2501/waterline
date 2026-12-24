import { groupBy } from "es-toolkit";
import { useMemo, useState, type ReactNode } from "react";
import { MoveChart, UNTAXED } from "../charts/MoveChart.tsx";
import { MOST, TaxYears } from "../charts/TaxYears.tsx";
import { choose, start, useChoices, type Choices } from "../choices.ts";
import { GOAL, planFor, RESERVE, worthToday } from "../data/family.ts";
import { color, tone } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { FIRST, LAST } from "../engine/library.ts";
import type { Lot } from "../engine/lots.ts";
import { nameOf } from "../engine/market.ts";
import { allAtOnce, holdingsNow, jobOf, type Plan, type PlanInput, type PlanYear } from "../engine/plan.ts";
import { doneBy, heaviest, inShares, medicare, reasons, whyWait } from "../engine/reasons.ts";
import { usePlan } from "../engine/usePlan.ts";
import { dollars, inText, inWords, list, longDate, percent, shares } from "../format.ts";
import { Choice } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Page, Prose, Say, Section, Split, Steady, Terms } from "../ui/Page.tsx";
import { Reset } from "../ui/Reset.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";

export default function BigMoves() {
  const { move, year } = useChoices();
  const wanted = useMemo(() => planFor(move, year), [move, year]);
  const { plan, input, busy, error } = usePlan(wanted);
  const [date, setDate] = useState(0);
  const picked = Math.min(date, plan.years.length - 1);
  const atOnce = useMemo(() => allAtOnce(input), [input]);
  const set = (part: Partial<Choices["move"]>) => choose({ move: { ...move, ...part } });
  const waiting = `transition-opacity ${busy ? "opacity-50" : ""}`;
  const why = reasons(input, plan, picked);

  return (
    <Page
      id="big-moves"
      title={headline(input, plan, atOnce)}
      lede={
        <p>
          Too much of this family's money rides on a few companies that have done very well. They would rather have half of it spread over 500
          large US companies, through the S&P 500 fund, a fifth in companies abroad and the rest in bonds, which are loans to governments and
          companies. Every sale at a profit is taxed, though, so it matters what they sell first, and when.
        </p>
      }
    >
      <Section title="The same money, moved a step at a time">
        <Split>
          <div>
            <Say>
              They want to be done by <Num label="Finish in" value={move.finish} onChange={(finish) => set({ finish })} min={FIRST} max={LAST} step={1} bigStep={1} format={String} typed={false} /> and to pay at
              most <Num label="Most tax in any one year" value={move.limit} onChange={(limit) => set({ limit })} min={0} max={MOST} step={1_000_00} bigStep={10_000_00} unit={100} format={dollars} /> of tax on it in any
              year. Their wages of <Num label="Wages in a year" value={year.wages} onChange={(wages) => choose({ year: { ...year, wages } })} min={0} max={900_000_00} step={1_000_00} bigStep={25_000_00} unit={100} format={dollars} /> stop
              at the end of <Num label="Last year with wages" value={move.lastWages} onChange={(lastWages) => set({ lastWages })} min={FIRST} max={LAST} step={1} bigStep={1} format={String} typed={false} />, and
              after that a pension pays <Num label="Pension in a year" value={move.pension} onChange={(pension) => set({ pension })} min={0} max={300_000_00} step={1_000_00} bigStep={10_000_00} unit={100} format={dollars} /> a
              year.
            </Say>
            <Prose>
              <Steady longest={[whyWait({ ...wanted, lastWages: FIRST })]}>{whyWait(wanted)}</Steady>
            </Prose>
            <p className="mt-4 text-small text-slate" role="status">
              {error ? `${error} The charts show the plan for the opening choices.` : busy ? "Working out the best order of sales." : hint(input.finish, plan)}
            </p>
            <Reset to={{ move: start.move, year: start.year, held: start.held }} />
          </div>
          <div className={waiting}>
            <Figure
              title={`The tax on each year's sales, ${dollars(plan.total)} in all`}
              note="The dashed outline is the tax for making the whole move this year, and gold is what the plan adds to each year instead. Drag the limit up or down, or move the day their wages stop, and the plan changes with it."
            >
              <TaxYears from={input.from} plan={plan} atOnce={atOnce} limit={move.limit} onLimit={(limit) => set({ limit })} lastWages={move.lastWages} onLastWages={(lastWages) => set({ lastWages })} />
            </Figure>
          </div>
        </Split>
        <div className={`mt-14 ${waiting}`}>
          <Figure
            title={`From ${longDate(plan.years[picked].on)}, ${percent(plan.years[picked].placed)} of the money is in the right place`}
            note={
              <>
                Height is dollars, at today's prices. The <Swatch fill={tone[0]} name="slate" /> bands at the bottom are the money already where
                they want it, and together they grow with every step. Above the black line is what still has to move:{" "}
                <Swatch fill={color.sand} name="worth more" /> than they paid, <Swatch fill={color.water} name="worth less" /> than they paid, or{" "}
                <Swatch fill={UNTAXED} name="not taxed" />, which is cash and what they hold in retirement accounts. Point at a band or tap it to
                see what it is, and drag the marker to pick a date.
              </>
            }
            table={<Holdings input={input} years={plan.years} />}
          >
            <MoveChart input={input} plan={plan} picked={picked} onPick={setDate} />
          </Figure>
        </div>
      </Section>

      <Section title="What happens on each date, and why">
        <Split>
          <Say>
            This is <Choice label="Trading day" value={String(picked)} onChange={(v) => setDate(Number(v))} options={plan.years.map((y, i) => ({ value: String(i), name: longDate(y.on), detail: `${percent(y.placed)} in place` }))} />,{" "}
            {plan.years.length > 1 ? `the ${ORDER[picked]} of ${inWords(plan.years.length)} dates` : "the only date"}. {inShares(input, plan, picked)}
          </Say>
          <Prose className="!mt-0">{typeof why === "string" ? <p>{why}</p> : <Terms items={why} />}</Prose>
        </Split>
        <Trades year={plan.years[picked]} />
      </Section>

      <Section
        title="Could another plan get there sooner?"
        text={
          <>
            <p>
              Hardly, with the same limit on the same dates. A program called a solver weighs every purchase, every account and every date
              together, and looks for the plan that leaves the least money in the wrong place for the shortest time. Then it proves how much
              any other plan could gain: at most, {dollars(plan.within)} of their {dollars(sum(Object.values(holdingsNow(input)), (v) => v))} would be in place a year sooner.
            </p>
            <p>
              The more a price swings, the sooner the solver wants that holding gone, and one that swings twice as much counts double. Bonds are
              bought before other funds, because they steady the rest. Prices will move, so an advisor would solve it again before each date.
            </p>
          </>
        }
      />
      <Section title="What the plan counts on, and what it leaves out" text={<LeftOut input={input} plan={plan} />} />
    </Page>
  );
}

const ORDER = ["first", "second", "third", "fourth", "fifth", "sixth"];

function headline(input: PlanInput, plan: Plan, atOnce: number): string {
  const done = doneBy(plan);
  const end = plan.years.at(-1)!;
  if (!done) return `${input.limit ? `With at most ${dollars(input.limit)} of tax a year` : "Without paying any tax"}, ${percent(Math.min(0.99, end.placed))} of the money is where they want it by ${end.year}`;
  if (done === plan.years[0]) return `A limit of ${dollars(input.limit)} leaves room for the whole move this year, for ${dollars(plan.total)} of tax`;
  return `Moving everything at once costs ${dollars(atOnce)} in tax. Taking until ${done.year} costs ${dollars(plan.total)}.`;
}

/** What another limit would do, and why a later finish can do nothing. */
function hint(finish: number, plan: Plan): string {
  const done = doneBy(plan);
  return done && done.year < finish
    ? `Everything is in place by ${done.year} already, so more time alone changes nothing. A lower limit would make use of it, and usually costs less tax in all.`
    : "A higher limit gets them there sooner, but usually costs more tax in all.";
}

/** Purchases of the same holding, sold on the same day: one row for those at a loss and one for the others, so that the rows add up to what the text says. */
interface Row {
  id: string;
  name: ReactNode;
  which: string;
  value: number;
  /** Nothing in a retirement account is taxed, so there it does not matter. */
  gain?: number;
}

function Trades({ year }: { year: PlanYear }) {
  const month = (l: Lot) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" }).format(l.bought * 86_400_000);
  const holding = (ticker: string) => (
    <>
      <span className="font-semibold">{nameOf(ticker)}</span> <span className="text-slate">{ticker}</span>
    </>
  );
  const kinds = groupBy(year.sold, (s) => `${s.ticker} ${s.gain < 0 ? "loss" : "profit"}`);
  const sold = Object.entries(kinds).map(([id, all]): Row => ({
    id,
    name: holding(all[0].ticker),
    which: list(all.map((s) => `${shares(s.shares)} from ${month(s.lot)}`)),
    value: sum(all, (s) => s.value),
    gain: sum(all, (s) => s.gain),
  }));
  const sales = sold.sort((a, b) => a.gain! - b.gain!);
  const inside = year.retirement.sold;
  if (inside.length) {
    const which = list(inside.map((t, i) => `${shares(t.shares)} ${i ? "" : "shares "}of ${inText(nameOf(t.ticker))}`));
    sales.push({ id: "retirement", name: <span className="font-semibold">Retirement accounts</span>, which, value: sum(inside, (t) => t.value) });
  }
  const buys: Row[] = [
    ...year.bought.map((t) => ({ id: t.ticker, name: holding(t.ticker), which: shares(t.shares), value: t.value })),
    ...year.retirement.bought.map((t) => ({
      id: `r-${t.ticker}`,
      name: (
        <>
          {holding(t.ticker)}
          <span className="block text-tiny text-slate">In the retirement accounts</span>
        </>
      ),
      which: shares(t.shares),
      value: t.value,
    })),
  ];
  if (!sales.length && !buys.length) return null;
  const [low, high] = [Math.min(0, ...sales.map((r) => r.gain ?? 0)), Math.max(0, ...sales.map((r) => r.gain ?? 0))];
  return (
    <div className="mt-10 grid items-start gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Table<Row>
        rows={sales}
        keyOf={(r) => r.id}
        columns={[
          {
            head: "Sell",
            className: "sm:w-[150px] lg:w-[214px]",
            cell: (r) => (
              <>
                {r.name}
                <span className="block text-tiny text-slate sm:hidden">{r.which}</span>
              </>
            ),
          },
          { head: "Shares, by purchase", wide: true, cell: (r) => r.which },
          { head: "Worth", right: true, cell: (r) => dollars(r.value) },
          { head: "Profit or loss", right: true, className: "sm:whitespace-nowrap", cell: (r) => (r.gain === undefined ? <span className="text-slate">not taxed</span> : dollars(r.gain)) },
          { head: <span className="sr-only">The same as a bar</span>, wide: true, className: "w-[104px]", cell: (r) => r.gain !== undefined && <Bar gain={r.gain} low={low} high={high} /> },
        ]}
        foot={
          <tr className="align-baseline font-semibold">
            <td className="py-2.5">Total</td>
            <td className="hidden sm:table-cell" />
            <td className="py-2.5 pr-4 text-right tabular-nums">{dollars(sum(sales, (r) => r.value))}</td>
            <td className="py-2.5 text-right tabular-nums sm:pr-4">{dollars(sum(sales, (r) => r.gain ?? 0))}</td>
            <td className="hidden sm:table-cell" />
          </tr>
        }
      />
      <Table<Row>
        rows={buys}
        keyOf={(r) => r.id}
        columns={[
          { head: "Buy", cell: (r) => r.name },
          { head: "Shares", right: true, cell: (r) => r.which },
          { head: "Worth", right: true, cell: (r) => dollars(r.value) },
        ]}
      />
    </div>
  );
}

const WIDE = 104;
/** A profit to the right of the line and a loss to the left of it, all rows to the same scale. */
function Bar({ gain, low, high }: { gain: number; low: number; high: number }) {
  const at = (v: number) => (WIDE * (v - low)) / (high - low || 1);
  return (
    <svg width={WIDE} height={14} className="block translate-y-[2px]" aria-hidden>
      <rect x={Math.min(at(0), at(gain))} y={1} width={Math.abs(at(gain) - at(0))} height={12} fill={gain < 0 ? color.water : color.sand} />
      <path d={`M${Math.min(WIDE - 0.5, Math.max(0.5, at(0)))} 0v14`} stroke={color.ink} />
    </svg>
  );
}

function LeftOut({ input, plan }: { input: PlanInput; plan: Plan }) {
  const left = sum(input.lots, (l) => worthToday(l) - l.cost) - sum(plan.years, (y) => sum(y.sold, (s) => s.gain));
  const heavy = heaviest(input, plan);
  const besides = [
    { about: "State tax", text: "Most states tax profit too, at rates of their own." },
    { about: "Social Security", text: "More income can make more of it taxable." },
    { about: "Health insurance", text: "Before 65, more income can end the subsidy for it, and that can cost more than the tax." },
    { about: "Medicare", text: medicare(input, plan) },
  ];
  const rest = heavy ? heavy.tax - heavy.added : 0;
  return (
    <>
      <p>
        The plan uses today's prices and dividends and this year's federal tax rules throughout. It keeps {dollars(RESERVE)} in cash for
        surprises and turns automatic reinvesting off, so that no loss is blocked. The tax is paid from income.
        {heavy &&
          ` That is hardest in ${heavy.year}, when ${rest >= 1_00 ? `${dollars(heavy.added)} for the sales and ${dollars(rest)} for everything else have` : `${dollars(heavy.added)} for the sales has`} to come out of the ${dollars(heavy.comesIn)} that ${input.pension ? "their pension and " : ""}their investments pay.`}
      </p>
      <p>
        Some of the tax is only postponed: when the plan ends, {dollars(left)} of untaxed profit still sits in what they keep. The plan also
        replaces what the two pages before it suggest. It sells the same losing purchases and puts the same cash to work, but buys what the
        family wants to own in the end, not a stand-in. So what those pages save does not come on top.
      </p>
      <p>Four things are not in the numbers, because they depend on where the couple lives and how old they are.</p>
      <Terms items={besides} />
    </>
  );
}

function Holdings({ input, years }: { input: PlanInput; years: PlanYear[] }) {
  const start = holdingsNow(input);
  const own = Object.keys(start).filter((t) => t !== "CASH").sort((a, b) => start[b] - start[a]);
  const does = (job: string) => own.filter((t) => t !== job && jobOf(input, t) === job);
  const tickers = [...Object.keys(GOAL).flatMap((t) => [t, ...does(t)]), ...own.filter((t) => !(jobOf(input, t) in GOAL)), "CASH"];
  const none = <span className="text-slate">none</span>;
  return (
    <Table<string>
      scrolls="What each holding is worth on each date"
      rows={tickers}
      keyOf={(t) => t}
      columns={[
        { head: "Holding, all accounts", cell: (t) => (t === "CASH" ? "Cash" : nameOf(t)) },
        { head: "Today", right: true, cell: (t) => (start[t] ? dollars(start[t]) : none) },
        ...years.map((y) => ({ head: longDate(y.on), right: true, cell: (t: string) => (y.holdings[t] ? dollars(y.holdings[t]) : none) })),
      ]}
    />
  );
}
