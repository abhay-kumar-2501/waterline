import { countBy } from "es-toolkit";
import { Fragment, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { Fleet, type Bar } from "../charts/Fleet.tsx";
import { FILING } from "../choices.ts";
import { FAMILIES, households, type Household } from "../data/families.ts";
import { SWAPS } from "../data/swaps.ts";
import { color } from "../design.ts";
import { sum } from "../engine/exact.ts";
import type { Day } from "../engine/dates.ts";
import { nameOf, TODAY } from "../engine/market.ts";
import { LOSS_LIMIT } from "../engine/law.ts";
import { BILLS_EACH, enough, savedBy, scan, whyNothing, type Finding, type Sale } from "../engine/scan.ts";
import { capital, count, dollars, inWords, list, longDate, percent, plural, shortDate, shortMonthDay, uncapital } from "../format.ts";
import { bringUp } from "../ui/bringUp.ts";
import { Choice } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Page, Prose, Say, Section, Split } from "../ui/Page.tsx";
import { SortTable, type SortColumn } from "../ui/SortTable.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";
import { Facts } from "../ui/Tip.tsx";

type Counting = "gain" | "saved" | "kept";
const COUNTING: { value: Counting; name: string }[] = [
  { value: "gain", name: "tax losses and idle cash" },
  { value: "saved", name: "tax losses only" },
  { value: "kept", name: "idle cash only" },
];
const FILLS = { saved: color.sand, kept: color.dune };
const LEAST = { min: 0, max: 25_000_00, step: 500_00 };
const FEW = 12;

const all = households();
const seconds = (ms: number) => (Math.max(1, ms) / 1000).toFixed(3);
/** Two amounts added after rounding each to whole dollars, so that a row adds up to what it shows. */
const together = (a: number, b: number) => dollars(100 * (Math.round(a / 100) + Math.round(b / 100)));
const button = "font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush";

export default function EveryFamily() {
  const [{ findings, purchases, milliseconds }, setResult] = useState(() => scan(all));
  const [again, setAgain] = useState(false);
  const saved = sum(findings, (f) => f.saved);
  const kept = sum(findings, (f) => f.kept);
  const agree = sum(findings, (f) => f.agree);
  return (
    <Page
      id="every-family"
      title={`${FAMILIES} families, checked in ${seconds(milliseconds)} seconds`}
      lede={
        <>
          <p>
            An advisor looks after many families, and ten minutes on each of these would take three working days. Your browser has just gone
            through all {count(purchases)} of their purchases. It knows the prices of {longDate(TODAY)}, each family's own tax return, and
            the wash-sale rule, under which a loss does not count if the same thing is bought within 30 days before or after the sale. The
            families are invented, the prices are real.
          </p>
          <p>
            It found {dollars(saved)} of tax they need not pay this year, though some or all of it may only be postponed. And their idle cash
            could earn them {dollars(kept)} in the next year, after tax.
          </p>
        </>
      }
    >
      <CallList findings={findings} />
      <SameLoss findings={findings} />
      <Winners findings={findings} />
      <Section
        title="Every tax is worked out twice"
        text={
          <>
            <p>
              Waterline has two separate ways to work out a tax bill. One follows the official worksheets line by line. The other stacks up
              the year's income, cuts it wherever a rate changes and adds the pieces. Every family got {inWords(BILLS_EACH)} bills: for the
              year as it stands, after the sales, and with the extra interest.{" "}
              {agree === BILLS_EACH * FAMILIES ? `All ${count(agree)}` : `${count(agree)} of ${count(BILLS_EACH * FAMILIES)}`} came out the
              same both ways, to the cent.{" "}
              <button
                type="button"
                className={button}
                onClick={() => {
                  setResult(scan(all));
                  setAgain(true);
                }}
              >
                Run it again
              </button>
              {again && <span aria-live="polite">, and it takes {seconds(milliseconds)} seconds.</span>}
            </p>
            <p>
              A third program, written separately and from the text of the law itself, has checked 600,000 invented cases and 2,121 versions of
              the plan on Big moves. <span className="whitespace-nowrap">Tax-Calculator</span>, a free program that researchers use to study
              federal taxes, has checked 240,000 of those cases too. No bill differed by a cent.
            </p>
            <p>
              A real return can still differ by a few dollars, because below $100,000 of taxable income people read their tax from a printed
              table that goes up in steps of $50. And no program can settle whether the IRS would find a replacement different enough.
            </p>
          </>
        }
      />
    </Page>
  );
}

function CallList({ findings }: { findings: readonly Finding[] }) {
  const [by, setBy] = useState<Counting>("gain");
  const [least, setLeast] = useState(5_000_00);
  const [open, setOpen] = useState<string | null>(null);
  const [everyRow, setEveryRow] = useState(false);
  const sorted = useMemo(() => [...findings].sort((a, b) => b[by] - a[by]), [findings, by]);
  const listed = useMemo(() => sorted.filter((f) => f[by] >= Math.max(1, least)), [sorted, by, least]);
  const bars = sorted.map((f): Bar => ({ id: f.household.code, known: f.household.known, parts: [by === "kept" ? 0 : f.saved, by === "saved" ? 0 : f.kept] }));
  const byCode = new Map(findings.map((f) => [f.household.code, f]));
  const most = everyRow ? listed.length : FEW;
  const show = (code: string) => {
    const gain = byCode.get(code)![by];
    if (!gain) return;
    // A pale bar joins the list first.
    if (gain < least) setLeast(Math.floor(gain / LEAST.step) * LEAST.step);
    setOpen(code);
    requestAnimationFrame(() => {
      // It may be further down than the rows on show, depending on how the table is sorted.
      if (!document.getElementById(code)) flushSync(() => setEveryRow(true));
      bringUp(document.getElementById(code));
    });
  };
  return (
    <Section
      title="Who to call first"
      text={
        <Say>
          List every family with at least{" "}
          <Num label="Least to gain in a year" value={least} onChange={setLeast} {...LEAST} bigStep={2_500_00} unit={100} format={dollars} /> to gain, counting{" "}
          <Choice label="What to count" value={by} onChange={setBy} options={COUNTING} />.
        </Say>
      }
    >
      <div className="mt-10">
        <Figure
          title={listed.length ? `${capital(plural(listed.length, "family", "families"))} to call, with ${dollars(sum(listed, (f) => f[by]))} between them` : "Nobody to call"}
          note={
            <>
              Each bar is what one family could gain in a year:{" "}
              {by !== "kept" && <Swatch fill={FILLS.saved} name={by === "gain" ? "tax saved," : "tax saved."} />}{" "}
              {by !== "saved" && <Swatch fill={FILLS.kept} name="interest after tax." />} Drag the magenta line to make the list longer or shorter, or tap a bar to
              open that family. Pale bars are below the line, so tapping one moves the line down too.
            </>
          }
        >
          <Fleet
            bars={bars}
            fills={[FILLS.saved, FILLS.kept]}
            label={`${FAMILIES} families by what they could gain, from ${dollars(sorted[0][by])} down to nothing. The table below has the same numbers.`}
            onOpen={show}
            line={{ at: least, ...LEAST, label: "Least to gain in a year", onChange: setLeast }}
            tip={(b) => {
              const f = byCode.get(b.id)!;
              return <Facts name={nameFor(f)} lines={[`${dollars(f.saved)} of tax saved`, `${dollars(f.kept)} of interest after tax`]} />;
            }}
          />
        </Figure>
      </div>
      {listed.length > 0 && (
        <>
          <Prose beside className="mb-6 !mt-10">
            <p>
              Tap a family to see which purchases to sell. Most can go now. The others have to wait, because the family bought more of the same
              thing in the last 30 days. And for 30 days after a sale nobody in the family may buy it again, so automatic reinvesting has to be
              switched off first.
            </p>
          </Prose>
          <SortTable rows={listed} columns={COLUMNS} keyOf={(f) => f.household.code} detail={(f) => <Details f={f} />} open={open} onOpen={setOpen} most={most} />
          {listed.length > FEW && (
            <button type="button" onClick={() => setEveryRow(!everyRow)} className={`mt-5 text-small ${button}`}>
              {everyRow ? `Show only the first ${inWords(FEW)}` : `Show all ${count(listed.length)}`}
            </button>
          )}
        </>
      )}
    </Section>
  );
}

const nameFor = (f: Finding) => (f.household.known ? "The family you know" : `Family ${f.household.code}`);

const none = <span className="text-slate">none</span>;
const nothing = (
  <span className="text-slate">
    <span aria-hidden>–</span>
    <span className="sr-only">no reason to sell</span>
  </span>
);
const when = (day: Day) => (day > TODAY ? `from ${shortMonthDay(day)}` : "now");
/** When a family can sell: every purchase now, some of them later, or none before a certain day. */
const whenToSell = ({ waiting, sales, first }: Finding) => (!waiting ? "all now" : waiting < sales.length ? `${sales.length - waiting} now, ${waiting} later` : when(first));
const COLUMNS: readonly SortColumn<Finding>[] = [
  { id: "family", head: "Family", value: (f) => f.household.code, cell: (f) => (f.household.known ? "The family you know" : <span className="whitespace-nowrap">{f.household.code}</span>) },
  { id: "losses", head: "Losses", value: (f) => f.losses, cell: (f) => (f.losses ? dollars(f.losses) : none), right: true, wide: true },
  { id: "saved", head: "Tax saved", value: (f) => f.saved, cell: (f) => (f.saved ? dollars(f.saved) : none), right: true, wide: true },
  { id: "kept", head: "Interest after tax", value: (f) => f.kept, cell: (f) => (f.kept ? dollars(f.kept) : none), right: true, wide: true },
  { id: "gain", head: "To gain", value: (f) => f.gain, cell: (f) => <span className="font-semibold">{together(f.saved, f.kept)}</span>, right: true },
  { id: "ready", head: "When to sell", value: (f) => (f.saved ? f.first + f.waiting / 100 : Infinity), cell: (f) => (f.saved ? whenToSell(f) : nothing), right: true, rising: true },
];

/** What a family's year holds so far besides wages: profit, losses, and losses left from earlier years. */
function soFar({ year }: Household): { taken: string[]; left: string } {
  const { long, short, carriedLong } = year;
  return {
    taken: [
      long > 0 ? `${dollars(long)} of profit on things held for more than a year` : "",
      short ? `${dollars(Math.abs(short))} of ${short > 0 ? "profit" : "losses"} on things held for a year or less` : "",
    ].filter(Boolean),
    left: carriedLong > 0 ? `${dollars(carriedLong)} of losses left from earlier years` : "",
  };
}

function Details({ f }: { f: Finding }) {
  const { year, cash, rate } = f.household;
  const { taken, left } = soFar(f.household);
  const few = enough(f);
  const others = f.sales.length - few.sales;
  const facts = [
    `They file ${FILING.find((o) => o.value === year.status)!.name} and earn ${dollars(year.wages)} in wages and ${dollars(year.dividends + year.interest)} in dividends and interest.`,
    `This year they have taken ${taken.length ? list(taken) : "no profit"}${left && `, and they have ${left}`}.`,
    f.saved > 0 ? `Selling everything below would cut their federal tax from ${dollars(f.before.total)} to ${dollars(f.after.total)}.` : f.losses > 0 ? "Selling their losses would not lower this year's tax." : "",
    f.saved > 0 && others > 0 ? justAsWell(f, few, others) : "",
    f.interest > 0 ? `They have ${dollars(cash)} in cash at ${percent(rate / 10_000, 2)} a year. Lent to the US government in Treasury bills, it would earn ${dollars(f.interest)} more in a year, ${f.kept < f.interest ? `or ${dollars(f.kept)} after tax` : "and none of it would be taxed"}.` : "",
  ];
  return (
    <>
      <p className="max-w-measure text-small">{facts.filter(Boolean).join(" ")}</p>
      {f.sales.length > 0 && f.saved > 0 && (
        <div className="mt-3">
          <Table<Sale>
            rows={f.sales}
            keyOf={(s) => s.lot.id}
            columns={[
              {
                head: "Sell",
                cell: (s) => (
                  <>
                    <span className="font-semibold">{nameOf(s.lot.ticker)}</span>
                    <span className="block text-tiny text-slate sm:hidden">
                      {s.on > TODAY && <span className="block font-semibold text-ink">Sell {when(s.on)}</span>}
                      <span className="block">Bought {shortDate(s.lot.bought)}</span>
                      Buy instead: {uncapital(SWAPS[s.lot.ticker].name)}, {SWAPS[s.lot.ticker].ticker}
                    </span>
                  </>
                ),
              },
              { head: "Bought", wide: true, className: "whitespace-nowrap", cell: (s) => shortDate(s.lot.bought) },
              { head: "Loss", right: true, cell: (s) => dollars(s.loss) },
              ...(f.waiting ? [{ head: "When to sell", right: true, wide: true, className: "whitespace-nowrap", cell: (s: Sale) => when(s.on) }] : []),
              { head: "Buy instead, for example", wide: true, className: "sm:pl-8", cell: (s) => <Swap ticker={s.lot.ticker} /> },
            ]}
          />
        </div>
      )}
    </>
  );
}
/** Why not every sale is needed this year. */
function justAsWell(f: Finding, few: ReturnType<typeof enough>, others: number): string {
  const first = `The first ${few.sales > 1 ? inWords(few.sales) : "one"} alone would save`;
  const rest = others > 1 ? `the other ${inWords(others)}` : "the last";
  if (f.saved - few.saved >= 1_00) return `${first} ${dollars(few.saved)}, so ${rest} ${others > 1 ? "add" : "adds"} only ${dollars(f.saved - few.saved)} this year.`;
  return `${first} as much${f.after.carryShort + f.after.carryLong > 0 ? `, and ${rest} would only add losses for later years` : ""}.`;
}
const Swap = ({ ticker }: { ticker: string }) => (
  <Fragment>
    {SWAPS[ticker].name} <span className="text-slate">{SWAPS[ticker].ticker}</span>
  </Fragment>
);

function SameLoss({ findings }: { findings: readonly Finding[] }) {
  const [loss, setLoss] = useState(10_000_00);
  const worth = useMemo(() => findings.map((f) => ({ f, saved: savedBy(f, loss) })).sort((a, b) => b.saved - a.saved), [findings, loss]);
  const byCode = new Map(worth.map((w) => [w.f.household.code, w]));
  const zero = worth.filter((w) => w.saved === 0);
  const why = countBy(zero, (w) => whyNothing(w.f));
  const reasons = [
    why.untaxed && `${inWords(why.untaxed)} that owe no federal tax this year`,
    why.free && `${inWords(why.free)} whose profit is taxed at 0% anyway`,
    why.enough && `${inWords(why.enough)} that already have more losses than they can use`,
  ].filter((r) => typeof r === "string");
  return (
    <Section
      title="The same loss can be worth a lot, or nothing"
      text={
        <p>
          A loss cancels profit first, so it is worth most to a family whose profit is taxed most. That depends on their income, and on how
          long they had held what they sold.
        </p>
      }
    >
      <Split>
        <div>
          <Say>
            Give each of the {FAMILIES} the same loss of{" "}
            <Num label="Size of the loss" value={loss} onChange={setLoss} min={1_000_00} max={200_000_00} step={1_000_00} bigStep={10_000_00} unit={100} format={dollars} />, and one saves{" "}
            {dollars(worth[0].saved)} of tax while {zero.length ? `${inWords(zero.length)} save nothing at all` : `another saves ${dollars(worth.at(-1)!.saved)}`}.
          </Say>
          <Prose>
            {reasons.length > 0 && (
              <p>
                Among those {inWords(zero.length)} are {list(reasons)}.
              </p>
            )}
            <p>
              A family with no profit to cancel can take only {dollars(LOSS_LIMIT * 100)} of a loss off its other income in a year, and the
              rest has to wait. So a list sorted by the size of the losses would put the wrong people at the top.
            </p>
          </Prose>
        </div>
        <Figure title={`Tax saved by a loss of ${dollars(loss)}`} note="Each bar is one family again, sorted by what this loss would save them this year.">
          <Fleet
            bars={worth.map(({ f, saved }) => ({ id: f.household.code, known: f.household.known, parts: [saved] }))}
            fills={[color.sand]}
            nothing={zero.length > 9 ? `${zero.length} save nothing` : undefined}
            label={`What a loss of ${dollars(loss)} saves each of ${FAMILIES} families, from ${dollars(worth[0].saved)} to ${dollars(worth.at(-1)!.saved)}.`}
            tip={(b) => {
              const { f, saved } = byCode.get(b.id)!;
              const { taken, left } = soFar(f.household);
              return <Facts name={`${nameFor(f)}: ${dollars(saved)}`} lines={[`${dollars(f.household.year.wages)} of wages`, ...(taken.length ? taken : ["No profit taken this year"]), left].filter(Boolean)} />;
            }}
          />
        </Figure>
      </Split>
    </Section>
  );
}

function Winners({ findings }: { findings: readonly Finding[] }) {
  const free = findings.filter((f) => f.free > 0);
  return (
    <Section
      title="Some should sell what has gone up"
      text={
        <>
          <p>
            For {inWords(free.length)} of the families it can pay to do the opposite. Their income is so low this year that the federal tax on
            profit from things held for more than a year is 0%, up to a limit. Within that limit they could sell with{" "}
            {dollars(sum(free, (f) => f.free))} of profit between them, buy the same things back the same day, and never owe federal tax on that
            profit. Later only what they gain above today's price can be taxed. The <span className="whitespace-nowrap">30-day</span> rule is no
            obstacle, because it only concerns losses.
          </p>
          <p>
            The profit still counts as income, so there are four things to check first: state tax, how much of their Social Security is taxed,
            what they pay for Medicare, and a subsidy for health insurance, which can shrink or end.
          </p>
        </>
      }
    />
  );
}
