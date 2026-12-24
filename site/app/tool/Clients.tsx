import { useMemo, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { Fleet, type Bar } from "../charts/Fleet.tsx";
import { CLIENTS, households, type Household } from "../data/samples.ts";
import { SWAPS } from "../data/swaps.ts";
import { color } from "../design.ts";
import type { Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import type { Status } from "../engine/law.ts";
import { worthOf } from "../engine/lots.ts";
import { nameOf, TODAY } from "../engine/market.ts";
import { BILLS_EACH, enough, scan, type Finding, type Sale, type Scan } from "../engine/scan.ts";
import { capital, count, dollars, inWords, list, percent, plural, shortDate, shortMonthDay, uncapital } from "../format.ts";
import { bringUp } from "../ui/bringUp.ts";
import { Choice } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Say, Terms } from "../ui/Page.tsx";
import { SortTable, type SortColumn } from "../ui/SortTable.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";
import { Facts } from "../ui/Tip.tsx";
import { answer, chancesOf, HOW_LISTED, rowsFor, some, type Row } from "./chances.ts";
import { total, type Client } from "./client.ts";
import { Field, Fields } from "./Fields.tsx";
import { Opener, switchTo } from "./Opener.tsx";
import { countedAccounts, nothingFound, readingNotes, warnings } from "./reading.ts";
import { openClient, useDesk } from "./store.ts";
import { link } from "./Take.tsx";
import { Bench, Part, Work } from "./Tool.tsx";

export default function Clients() {
  const { client, work, files } = useDesk();
  const chances = useMemo(() => chancesOf(client, work), [client, work]);
  const read = client.file;
  const counted = read ? countedAccounts(read.statement) : [];
  const empty = read && nothingFound(read.statement, read.findings);
  return (
    <Bench place="tool" answer={empty?.title ?? answer(chances)}>
      {empty && <p className="mt-4 max-w-measure text-body-phone sm:text-body">{empty.instead}</p>}
      {warnings(client).map((text) => (
        <p key={text} className="mt-4 max-w-measure text-small">
          {text}
        </p>
      ))}
      <Work fields={<Opener files={files} current={client.id} />}>
        <ToDo rows={rowsFor(client, work, chances)} />
        <Accounts client={client} />
        {counted.length > 0 && (
          <section className="text-small">
            <h2 className="mb-2 text-heading font-[620] flared">What was counted</h2>
            <Terms items={counted} />
          </section>
        )}
        {read && (
          <section className="text-small">
            <h2 className="mb-2 text-heading font-[620] flared">How the file was read</h2>
            <Terms items={readingNotes(read.statement, read.findings)} />
          </section>
        )}
      </Work>
      <Samples />
      <Twice />
    </Bench>
  );
}

const none = <span className="text-slate">none</span>;
const ToDo = ({ rows }: { rows: readonly Row[] }) => (
  <section>
    <h2 className="text-heading font-[620] flared">What there is to do</h2>
    <div className="mt-2">
      <Table<Row>
        rows={rows}
        keyOf={(r) => r.name}
        columns={[
          {
            head: "Page",
            cell: (r) => (
              <>
                <a href={r.href} className={link}>
                  {r.name}
                </a>
                <span className="mt-1 block max-w-measure">{r.about}</span>
              </>
            ),
          },
          { head: "Amount", right: true, cell: (r) => (some(r.amount) ? <span className="font-semibold">{dollars(r.amount)}</span> : none) },
        ]}
      />
    </div>
  </section>
);

function Accounts({ client }: { client: Client }) {
  const results = client.lots.map((l) => worthOf(l) - l.cost);
  const worth = (cents: number) => (cents ? dollars(cents) : none);
  return (
    <Fields title="Accounts">
      <Field name="Value of everything">{worth(total(client))}</Field>
      <Field name="In retirement accounts">{worth(sum(client.retirement, (r) => r.worth) + client.retirementCash)}</Field>
      {client.cash < 0 ? <Field name="Owed to the brokerage">{dollars(-client.cash)}</Field> : <Field name="Cash in taxable accounts">{worth(client.cash)}</Field>}
      <Field name="Profit not yet taken">{worth(sum(results, (r) => Math.max(0, r)))}</Field>
      <Field name="Losses not yet taken">{worth(sum(results, (r) => Math.max(0, -r)))}</Field>
    </Fields>
  );
}

type Counting = "gain" | "saved" | "kept" | "free";
const COUNTING: { value: Counting; name: string }[] = [
  { value: "gain", name: "tax losses and idle cash" },
  { value: "saved", name: "tax losses only" },
  { value: "kept", name: "idle cash only" },
  { value: "free", name: "profit that could be taken at 0%" },
];
const FILLS = { saved: color.sand, kept: color.dune };
const LEAST = { min: 0, max: 25_000_00, step: 500_00 };
const FEW = 12;

const all = households();
const seconds = (ms: number) => (Math.max(1, ms) / 1000).toFixed(3);
/** Two amounts added after rounding each to whole dollars, so that a row adds up to what it shows. */
const together = (a: number, b: number) => dollars(100 * (Math.round(a / 100) + Math.round(b / 100)));

/** The list stays as it was left when another client opens, so that an advisor can go down it one by one. */
interface Listing {
  by: Counting;
  least: number;
  open: string | null;
  everyRow: boolean;
  result: Scan | null;
  again: boolean;
}
const useListing = create<Listing>()(() => ({ by: "gain", least: 5_000_00, open: null, everyRow: false, result: null, again: false }));
const change = useListing.setState;
let first: Scan | undefined;
const useScan = (): Scan => useListing((s) => s.result) ?? (first ??= scan(all));

const nameFor = (f: Finding) => (f.household.known ? "The example portfolio" : `Client ${f.household.code}`);

function Samples() {
  const { findings } = useScan();
  const { by, least, open, everyRow } = useListing();
  const sorted = useMemo(() => [...findings].sort((a, b) => b[by] - a[by]), [findings, by]);
  const listed = useMemo(() => sorted.filter((f) => f[by] >= least), [sorted, by, least]);
  const bars = sorted.map((f): Bar => ({ id: f.household.code, known: f.household.known, parts: by === "free" ? [f.free] : [by === "kept" ? 0 : f.saved, by === "saved" ? 0 : f.kept] }));
  const byCode = new Map(findings.map((f) => [f.household.code, f]));
  const show = (code: string) => {
    const amount = byCode.get(code)![by];
    // A pale bar joins the list first.
    if (amount < least) change({ least: Math.floor(amount / LEAST.step) * LEAST.step });
    change({ open: code });
    requestAnimationFrame(() => {
      // It may be further down than the rows on show, depending on how the table is sorted.
      if (!document.getElementById(code)) flushSync(() => change({ everyRow: true }));
      bringUp(document.getElementById(code));
    });
  };
  return (
    <Part
      title="Sample clients"
      note={HOW_LISTED}
    >
      <Say>
        List every client with at least{" "}
        <Num label="Least amount" value={least} onChange={(least) => change({ least })} {...LEAST} bigStep={2_500_00} unit={100} format={dollars} />, counting{" "}
        <Choice label="What to count" value={by} onChange={(by) => change({ by })} options={COUNTING} />.
      </Say>
      <div className="mt-8">
        <Figure
          title={listed.length ? `${capital(plural(listed.length, "client"))} with ${dollars(sum(listed, (f) => f[by]))}${listed.length > 1 ? " between them" : ""}` : "No client has that much"}
          note={
            <>
              Each bar is one client:{" "}
              {by === "free" ? (
                <Swatch fill={FILLS.saved} name="long-term profit within the 0% limit." />
              ) : (
                <>
                  {by !== "kept" && <Swatch fill={FILLS.saved} name={by === "gain" ? "tax saved this year," : "tax saved this year."} />}{" "}
                  {by !== "saved" && <Swatch fill={FILLS.kept} name="a year's interest after tax." />}
                </>
              )}{" "}
              Drag the magenta line to make the list longer or shorter, or tap a bar to open its row. Pale bars are below the line, so tapping one moves the line down too.
            </>
          }
        >
          <Fleet
            bars={bars}
            fills={by === "free" ? [FILLS.saved] : [FILLS.saved, FILLS.kept]}
            label={`${CLIENTS} sample clients by amount, from ${dollars(sorted[0][by])} down to ${dollars(sorted.at(-1)![by])}. The table below has the same numbers.`}
            onOpen={show}
            line={{ at: least, ...LEAST, label: "Least amount", onChange: (least) => change({ least }) }}
            tip={(b) => {
              const f = byCode.get(b.id)!;
              return <Facts name={nameFor(f)} lines={by === "free" ? [`${dollars(f.free)} of profit at 0%`] : [`${dollars(f.saved)} of tax saved`, `${dollars(f.kept)} of interest after tax`]} />;
            }}
          />
        </Figure>
      </div>
      {listed.length > 0 && (
        // Rows that are scrolled to stop below the bars at the top, which are higher here than on the website.
        <div className="mt-8 [&_tr]:scroll-mt-44 md:[&_tr]:scroll-mt-28">
          <SortTable rows={listed} columns={by === "free" ? FOR_PROFIT : FOR_GAIN} keyOf={(f) => f.household.code} detail={(f) => <Details f={f} />} open={open} onOpen={(open) => change({ open })} most={everyRow ? listed.length : FEW} />
          {listed.length > FEW && (
            <button type="button" onClick={() => change({ everyRow: !everyRow })} className={`mt-5 text-small ${link}`}>
              {everyRow ? `Show only the first ${inWords(FEW)}` : `Show all ${count(listed.length)}`}
            </button>
          )}
        </div>
      )}
    </Part>
  );
}

const nothing = (
  <span className="text-slate">
    <span aria-hidden>–</span>
    <span className="sr-only">no reason to sell</span>
  </span>
);
const when = (day: Day) => (day > TODAY ? `from ${shortMonthDay(day)}` : "now");
/** When a client can sell: every purchase now, some of them later, or none before a certain day. */
const whenToSell = ({ waiting, sales, first }: Finding) => (!waiting ? "all now" : waiting < sales.length ? `${sales.length - waiting} now, ${waiting} later` : when(first));
const amount = (cents: number): ReactNode => (cents ? dollars(cents) : none);

/** On a phone there is room for three columns, so the ones that are being counted go there. */
const columnsFor = (profit: boolean): readonly SortColumn<Finding>[] => [
  { id: "client", head: "Client", value: (f) => f.household.code, cell: (f) => (f.household.known ? "The example" : <span className="whitespace-nowrap">{f.household.code}</span>) },
  { id: "losses", head: "Losses", value: (f) => f.losses, cell: (f) => amount(f.losses), right: true, wide: true },
  { id: "saved", head: "Tax saved", value: (f) => f.saved, cell: (f) => amount(f.saved), right: true, wide: true },
  { id: "kept", head: "Interest after tax", value: (f) => f.kept, cell: (f) => amount(f.kept), right: true, wide: true },
  { id: "gain", head: "To gain", value: (f) => f.gain, cell: (f) => <span className="font-semibold">{f.gain ? together(f.saved, f.kept) : none}</span>, right: true },
  { id: "free", head: "Profit at 0%", value: (f) => f.free, cell: (f) => amount(f.free), right: true, wide: !profit },
  { id: "ready", head: "When to sell", value: (f) => (f.saved ? f.first + f.waiting / 100 : Infinity), cell: (f) => (f.saved ? whenToSell(f) : nothing), right: true, rising: true, wide: profit },
];
const [FOR_GAIN, FOR_PROFIT] = [columnsFor(false), columnsFor(true)];

const FILES: Readonly<Record<Status, string>> = { joint: "Married and filing jointly", single: "Filing as a single person", head: "Filing as a single parent" };

/** What a year holds so far besides wages: profit, losses, and losses left from earlier years. */
function soFar({ year }: Household): string {
  const { long, short, carriedLong } = year;
  const taken = [
    long > 0 ? `${dollars(long)} of profit on things held for more than a year` : "",
    short ? `${dollars(Math.abs(short))} of ${short > 0 ? "profit" : "losses"} on things held for a year or less` : "",
  ].filter(Boolean);
  return `Taken so far this year: ${taken.length ? list(taken) : "no profit"}.${carriedLong > 0 ? ` Losses left from earlier years: ${dollars(carriedLong)}.` : ""}`;
}

function Details({ f }: { f: Finding }) {
  const { year, cash, rate, code } = f.household;
  const few = enough(f);
  const others = f.sales.length - few.sales;
  const facts = [
    `${FILES[year.status]}, with ${dollars(year.wages)} of wages and ${dollars(year.dividends + year.interest)} of dividends and interest.`,
    soFar(f.household),
    f.saved > 0 ? `Selling everything below cuts the federal tax from ${dollars(f.before.total)} to ${dollars(f.after.total)}.` : f.losses > 0 ? "Selling the losses would not lower this year's tax." : "",
    f.saved > 0 && others > 0 ? justAsWell(f, few, others) : "",
    f.interest > 0 ? `The ${dollars(cash)} of cash earns ${percent(rate / 10_000, 2)} a year. In Treasury bills it would earn ${dollars(f.interest)} more, ${f.kept < f.interest ? `or ${dollars(f.kept)} after tax` : "and none of it would be taxed"}.` : "",
    f.free > 0 ? `${dollars(f.free)} of long-term profit could be taken this year at 0%.` : "",
  ];
  return (
    <>
      <p className="max-w-measure text-small">{facts.filter(Boolean).join(" ")}</p>
      <p className="mt-3 text-small">
        <button type="button" className={link} onClick={() => switchTo(() => openClient(code))}>
          Open this client
        </button>
      </p>
      {f.saved > 0 && (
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
              {
                head: "Buy instead, for example",
                wide: true,
                className: "sm:pl-8",
                cell: (s) => (
                  <>
                    {SWAPS[s.lot.ticker].name} <span className="text-slate">{SWAPS[s.lot.ticker].ticker}</span>
                  </>
                ),
              },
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

function Twice() {
  const { findings, milliseconds, purchases } = useScan();
  const again = useListing((s) => s.again);
  const agree = sum(findings, (f) => f.agree);
  const bills = BILLS_EACH * CLIENTS;
  return (
    <Part title="Every tax bill is worked out twice">
      <div className="max-w-measure space-y-3 text-small">
        <p>
          One way follows the official worksheets line by line. The other stacks up the year's income, cuts it wherever a rate changes and adds the pieces. Each of the{" "}
          {CLIENTS} sample clients gets {inWords(BILLS_EACH)} bills: for the year as it stands, after the sales, with a year of the account's interest and with that of Treasury bills.{" "}
          {agree === bills ? `All ${count(bills)}` : `${count(agree)} of ${count(bills)}`} agree to the cent.
        </p>
        <p>
          <button type="button" className={link} onClick={() => change({ result: scan(all), again: true })}>
            Run it again
          </button>{" "}
          <span role="status">{again && `Checked ${count(purchases)} purchases in ${seconds(milliseconds)} seconds. ${count(agree)} of ${count(bills)} agree.`}</span>
        </p>
        <p>
          A third program, written separately and from the text of the law itself, has checked 600,000 invented cases and 2,121 versions of the plan on Big moves.{" "}
          <span className="whitespace-nowrap">Tax-Calculator</span>, a free program that researchers use to study federal taxes, has checked 240,000 of those cases too. No
          bill differed by a cent.
        </p>
      </div>
    </Part>
  );
}
