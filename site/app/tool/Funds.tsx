import { Fragment, useMemo, useState } from "react";
import { BackToBack, Overlap } from "../charts/Overlap.tsx";
import { companyKey, openUp, Pieces, type Opened, type Piece, type View } from "../charts/Pieces.tsx";
import { ABOUT, INDEXES } from "../data/about.ts";
import { tone } from "../design.ts";
import { sum } from "../engine/exact.ts";
import { COMPANIES, companyName, companyOf, compare, fundOf, FUNDS, tickersOf, WHOLE, type Exposure, type Fund } from "../engine/funds.ts";
import { nameOf } from "../engine/market.ts";
import { capital, count, dollars, dollarsAndCents, inText, inWords, list, mid, percent, plural, uncapital } from "../format.ts";
import { Choice, ChoiceShape } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Finder } from "../ui/Finder.tsx";
import { Say, Steady, Tied } from "../ui/Page.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";
import { textWidth } from "../ui/textWidth.ts";
import { holdingsOf, type Client } from "./client.ts";
import { useDesk } from "./store.ts";
import { Bench, Part } from "./Tool.tsx";

const funds = [...FUNDS.values()];
const options = funds.map((f) => ({ value: f.ticker, name: f.name, inside: mid(f.name), detail: f.ticker }));
/** Some funds with a report have no prices here, and only the report knows their name. */
const nameFor = (ticker: string) => FUNDS.get(ticker)?.name ?? nameOf(ticker);
const isDirect = (ticker: string) => companyOf(ticker) !== undefined;
const isOpaque = (ticker: string) => !isDirect(ticker) && !fundOf(ticker);

/** Small amounts show their cents, so that nothing that is there reads as $0. */
const money = (cents: number) => (cents < 100_00 ? dollarsAndCents(cents) : dollars(cents));
const least = (fraction: number, digits: number) => (fraction > 0 && fraction < 0.5 / 10 ** (digits + 2) ? `less than ${percent(1 / 10 ** (digits + 2), digits)}` : percent(fraction, digits));

export default function Funds() {
  const { client } = useDesk();
  const holdings = useMemo(() => holdingsOf(client).filter((h) => h.value > 0), [client]);
  const cash = client.cash + client.retirementCash;
  const opened = useMemo(() => {
    const all = openUp(holdings, Math.max(0, cash));
    const pieces = all.pieces.filter((p) => p.amount > 0);
    // Only shades that are in the picture are explained.
    const used = new Set(pieces.map((p) => all.shades.find((s) => s.has(p))!));
    return { ...all, pieces, shades: all.shades.filter((s) => used.has(s)) };
  }, [holdings, cash]);
  const left = unopened(holdings, opened.wealth, cash);
  return (
    <Bench place="tool-funds" answer={answer(opened, holdings.length, cash)}>
      {left.length > 0 && (
        <div className="mt-4 max-w-measure space-y-2 text-small">
          {left.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {holdings.length > 0 && <Inside opened={opened} />}
      {opened.owned.length > 0 && (
        <Part title={opened.owned.length > MOST ? `The ${MOST} largest of ${count(opened.owned.length)} companies` : opened.owned.length > 1 ? "Every company in it" : "The one company in it"}>
          <Largest opened={opened} />
        </Part>
      )}
      <LookUp client={client} opened={opened} opaque={holdings.some((h) => isOpaque(h.ticker))} />
      <Compare holdings={holdings} />
    </Bench>
  );
}

function answer({ owned, wealth }: Opened, holdings: number, cash: number): string {
  if (!holdings) return cash > 0 ? "Only cash, and no company in it" : "There are no holdings to look into";
  if (!owned.length) return "No report shows what is inside these holdings";
  return `The largest company in this portfolio is ${companyName(owned[0].company)}, at ${least(owned[0].total / wealth, 1)} of everything`;
}

/** What stays closed, and whose report stands in for whose. */
function unopened(holdings: readonly { ticker: string; value: number }[], wealth: number, cash: number): string[] {
  const opaque = holdings.filter((h) => isOpaque(h.ticker));
  const borrowed = holdings.filter((h) => !isDirect(h.ticker) && fundOf(h.ticker) && !FUNDS.has(h.ticker));
  const value = sum(opaque, (h) => h.value);
  const label = (t: string) => (nameFor(t) === t ? t : `${inText(nameFor(t))} (${t})`);
  return [
    opaque.length
      ? `Not looked through: ${list(opaque.map((h) => label(h.ticker)))}. No report on what is inside ${opaque.length > 1 ? "them" : "it"} is on file, so ${opaque.length > 1 ? "each" : "it"} counts as one piece. ${opaque.length > 1 ? "Together they are" : "It is"} ${money(value)}, or ${least(value / wealth, 1)} of everything.`
      : "",
    ...borrowed.map(({ ticker }) => `${ticker} is opened with the report of ${fundOf(ticker)!.ticker}, which copies the same index.`),
    cash < 0 ? `The ${dollars(-cash)} owed to the brokerage is left out here.` : "",
  ].filter(Boolean);
}

/** Something that can be picked in the picture, and the rest of the sentence that starts with its name. */
interface Thing {
  name: string;
  amount: number;
  says: string;
  the?: boolean;
}
function thingsIn({ owned, named, pieces, wealth }: Opened): Map<string, Thing> {
  const ofAll = (amount: number) => `${least(amount / wealth, 1)} of everything`;
  const unnamed = (p: Piece): Omit<Thing, "amount"> => {
    const fund = nameFor(p.holding);
    if (p.rest) {
      const next = owned[named.length];
      const most = next && ` None of them makes up more than ${Math.ceil((next.total / wealth) * 1000) / 10}% by itself.`;
      return { the: true, name: `${count(p.rest)} smaller ${p.rest > 1 ? "companies" : "company"} in the ${mid(fund)}`, says: `${p.rest > 1 ? "are" : "is"} ${ofAll(p.amount)}.${(p.rest > 1 && most) || ""}` };
    }
    if (p.holding === "CASH") return { name: "Cash", says: `is ${ofAll(p.amount)}.` };
    if (fundOf(p.holding)) return { name: `Whatever else is in the ${mid(fund)}`, says: `is ${ofAll(p.amount)}. Funds keep a little cash and other small items.` };
    return { the: inText(fund) !== fund, name: fund, says: `is ${ofAll(p.amount)}. ${ABOUT[p.holding] ? `It holds ${uncapital(ABOUT[p.holding])}.` : "No report on what is inside is on file."}` };
  };
  return new Map(
    [
      ...named.map((e): [string, Thing] => [companyKey(e.company), { name: companyName(e.company), amount: e.total, says: `is ${ofAll(e.total)}: ${sources(e)}.` }]),
      ...pieces.filter((p) => p.company === undefined).map((p): [string, Thing] => [p.id, { ...unnamed(p), amount: p.amount }]),
    ].sort(([, a], [, b]) => b.amount - a.amount),
  );
}

/** How a company got into the portfolio: "$12,000 bought directly and $3,400 inside the S&P 500 fund". */
function sources({ through }: Exposure): string {
  const direct = sum(through.filter((t) => isDirect(t.holding)), (t) => t.amount);
  const inside = through.filter((t) => !isDirect(t.holding)).toSorted((a, b) => b.amount - a.amount);
  const [shown, others] = inside.length > 5 ? [inside.slice(0, 4), inside.slice(4)] : [inside, []];
  const ways = [
    ...(direct ? [{ amount: direct, where: "bought directly" }] : []),
    ...shown.map((t) => ({ amount: t.amount, where: `inside the ${mid(nameFor(t.holding))}` })),
    ...(others.length ? [{ amount: sum(others, (t) => t.amount), where: `inside ${inWords(others.length)} other funds` }] : []),
  ];
  return ways.length === 1 ? `all of it ${ways[0].where}` : list(ways.map((w) => `${money(w.amount)} ${w.where}`));
}

function Inside({ opened }: { opened: Opened }) {
  const things = useMemo(() => thingsIn(opened), [opened]);
  const [view, setView] = useState<View>("holding");
  const [picked, setPicked] = useState(() => [...things.keys()][0]);
  const thing = things.get(picked)!;
  const offered = [...new Set([...things.keys()].slice(0, 14)).add(picked)];
  /** The sentence always takes up as much room as the longest ones need, so that the picture stays where it is. */
  const longest = useMemo(() => [...things.values()].sort((a, b) => textWidth(b.name + b.says, 18) - textWidth(a.name + a.says, 18)).slice(0, 3), [things]);
  const line = "max-w-[860px] text-body-phone sm:text-body";
  return (
    <div className="mt-8">
      <Figure
        title="Every dollar, cut into pieces"
        note={
          <>
            Area is dollars. Tap a piece to see what it is and where else that company turns up. The shades show how it got there:{" "}
            {opened.shades.map((s, i) => (
              <Fragment key={s.name}>
                <Swatch fill={s.fill} name={`${s.name}${i < opened.shades.length - 1 ? "," : "."}`} />{" "}
              </Fragment>
            ))}
          </>
        }
        action={{ name: view === "holding" ? "Put the pieces together" : "Take them apart again", onClick: () => setView(view === "holding" ? "company" : "holding") }}
      >
        <div className="mb-5">
          <Steady
            longest={longest.map((t) => (
              <p className={line}>
                {t.the && "The "}
                <ChoiceShape name={mid(t.name)} /> {t.says}
              </p>
            ))}
          >
            <p className={line} aria-live="polite">
              <Tied>
                {thing.the && "The "}
                <Choice
                  label="What to look at"
                  value={picked}
                  onChange={setPicked}
                  options={offered.map((key) => {
                    const { name, amount } = things.get(key)!;
                    return { value: key, name, inside: things.get(key)!.the ? mid(name) : name, detail: least(amount / opened.wealth, 1) };
                  })}
                />{" "}
                {thing.says}
              </Tied>
            </p>
          </Steady>
        </div>
        <Pieces of={opened} view={view} picked={picked} onPick={setPicked} />
      </Figure>
    </div>
  );
}

const MOST = 20;
function Largest({ opened: { owned, wealth } }: { opened: Opened }) {
  const part = (e: Exposure, direct: boolean) => {
    const amount = sum(e.through.filter((t) => isDirect(t.holding) === direct), (t) => t.amount);
    return amount ? money(amount) : <span className="text-slate">none</span>;
  };
  return (
    <Table<Exposure>
      rows={owned.slice(0, MOST)}
      keyOf={(e) => String(e.company)}
      columns={[
        { head: "Company", cell: (e) => <span className="font-semibold">{companyName(e.company)}</span> },
        { head: "Bought directly", right: true, wide: true, cell: (e) => part(e, true) },
        { head: "Inside funds", right: true, wide: true, cell: (e) => part(e, false) },
        { head: "In all", right: true, cell: (e) => <span className="font-semibold">{money(e.total)}</span> },
        { head: "Of everything", right: true, cell: (e) => least(e.total / wealth, 1) },
      ]}
    />
  );
}

const SHOWN = 12;
function LookUp({ client, opened, opaque }: { client: Client; opened: Opened; opaque: boolean }) {
  // The second largest to begin with, because the first is at the top of the page already.
  const [company, setCompany] = useState(() => (opened.owned[1] ?? opened.owned[0])?.company ?? companyOf("COST")!);
  const held = opened.owned.find((e) => e.company === company);
  const rows = funds
    .flatMap((fund) => (fund.weights.get(company) ? [{ fund, weight: fund.weights.get(company)! }] : []))
    .sort((a, b) => b.weight - a.weight);
  const name = companyName(company);
  const symbols = tickersOf(company).replaceAll(" ", ", ");
  return (
    <Part title="Look up a company" note={`Type a name or a stock symbol over the one here. The ${funds.length} funds with a report on file hold ${count(COMPANIES.length)} companies between them.`}>
      <Say>
        <Finder label="Company to find" names={COMPANIES} also={tickersOf} detail={(c) => `in ${plural(funds.filter((f) => f.weights.get(c)).length, "fund")}`} value={company} onChange={setCompany} />
        {symbols && <span className="text-slate"> {symbols}</span>}
      </Say>
      <p className="mt-3 max-w-measure text-body-phone sm:text-body" aria-live="polite">
        {held
          ? `This client holds ${money(held.total)} of ${name}, or ${least(held.total / opened.wealth, 1)} of everything: ${sources(held)}.`
          : `This client holds no ${name}${opaque ? " that the reports on file can show" : ""}.`}
      </p>
      {rows.length > 0 && (
        <div className="mt-8 max-w-[860px]">
          <Figure title={rows.length > SHOWN ? `The ${inWords(SHOWN)} funds with the most of it, out of ${rows.length}` : rows.length > 1 ? `The ${inWords(rows.length)} funds that hold it` : "The one fund that holds it"} note="The number is how much of the fund's money is in it.">
            <ul>
              {rows.slice(0, SHOWN).map(({ fund, weight }) => (
                <li key={fund.ticker} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-[5px] text-small sm:grid-cols-[minmax(0,290px)_minmax(0,1fr)_auto]">
                  <span className="col-span-2 sm:col-span-1">
                    {fund.name} <span className="text-slate">{fund.ticker}</span>
                    {client.lots.some((l) => l.ticker === fund.ticker) || client.retirement.some((r) => r.ticker === fund.ticker) ? <span className="text-slate">, held</span> : ""}
                  </span>
                  <span className="h-5" style={{ width: `${(weight / rows[0].weight) * 100}%`, minWidth: 2, background: tone[0] }} />
                  <span className="min-w-[56px] text-right tabular-nums">{least(weight / WHOLE, 2)}</span>
                </li>
              ))}
            </ul>
          </Figure>
        </div>
      )}
    </Part>
  );
}

/** The two largest funds with a report, or one of them beside a fund that most people know. */
function firstPair(holdings: readonly { ticker: string }[]): { a: string; b: string } {
  const held = holdings.filter((h) => !isDirect(h.ticker)).flatMap((h) => fundOf(h.ticker)?.ticker ?? []);
  const [a, b] = [...new Set([...held, "SPY", "QQQ"])];
  return { a, b };
}

function Compare({ holdings }: { holdings: readonly { ticker: string }[] }) {
  const [pair, setPair] = useState(() => firstPair(holdings));
  const [a, b] = [FUNDS.get(pair.a)!, FUNDS.get(pair.b)!];
  const { same, companies } = useMemo(() => compare(a, b), [a, b]);
  const shared = companies.filter((c) => c.same > 0).length;
  return (
    <Part title="Compare two funds">
      <Say>
        Put the <Choice label="First fund" value={pair.a} onChange={(a) => setPair({ ...pair, a })} options={options} /> next to the{" "}
        <Choice label="Second fund" value={pair.b} onChange={(b) => setPair({ ...pair, b })} options={options} />.
      </Say>
      <p className="mt-3 max-w-measure text-body-phone sm:text-body" aria-live="polite">
        {verdict(a, b, same, shared)}
      </p>
      <div className="mt-8 grid grid-cols-1 gap-x-16 gap-y-12 lg:grid-cols-2">
        <Figure title="How much is the same" note="Each strip is one fund. They are slid along until the money they share lines up.">
          <Overlap a={a} b={b} same={same} />
        </Figure>
        <Figure title="Their largest companies" note="The number is how much of a fund's money is in that company. The dark part of a bar is what the two have in common.">
          <BackToBack a={a} b={b} />
        </Figure>
      </div>
    </Part>
  );
}

function verdict(a: Fund, b: Fund, same: number, shared: number): string {
  if (a === b) return "That is the same fund twice.";
  const lists = a.tracks === b.tracks ? `Both copy the ${a.tracks}, so selling one at a loss and buying the other could cost the loss.` : `${capital(inText(a.name))} holds ${INDEXES[a.tracks]}, and ${inText(b.name)} holds ${INDEXES[b.tracks]}.`;
  if (!shared) return `${lists} They have no company in common.`;
  return `${lists} Of every $100 in each, ${dollarsAndCents(Math.round((same * 10_000) / WHOLE))} goes to the same ${shared > 1 ? `${count(shared)} companies` : "company"}.`;
}
