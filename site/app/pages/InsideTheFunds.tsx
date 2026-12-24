import { Fragment, useMemo, useState, type ReactNode } from "react";
import { BackToBack, Overlap } from "../charts/Overlap.tsx";
import { companyKey, holdingName, NAMED, OWNED, PIECES, Pieces, SHADES, type Piece, type View } from "../charts/Pieces.tsx";
import { ABOUT, INDEXES } from "../data/about.ts";
import { HOLDINGS, wealth } from "../data/family.ts";
import { tone } from "../design.ts";
import { COMPANIES, companyName, companyOf, compare, FUNDS, tickersOf, WHOLE, type Exposure, type Fund, type Shared } from "../engine/funds.ts";
import { sum } from "../engine/exact.ts";
import { capital, count, dollars, dollarsAndCents, inText, inWords, list, mid, percent, plural, times, uncapital } from "../format.ts";
import { Choice, ChoiceShape } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Finder } from "../ui/Finder.tsx";
import { Page, Prose, Say, Section, Split, Steady } from "../ui/Page.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";
import { textWidth } from "../ui/textWidth.ts";

const [largest] = OWNED;
const funds = [...FUNDS.values()];
const options = funds.map((f) => ({ value: f.ticker, name: f.name, inside: mid(f.name), detail: f.ticker }));
const owned = (f: Fund) => HOLDINGS.some((h) => h.ticker === f.ticker);

export default function InsideTheFunds() {
  const [view, setView] = useState<View>("holding");
  const [picked, setPicked] = useState(companyKey(largest.company));
  const [pair, setPair] = useState({ a: "SPY", b: "QQQ" });
  const [sought, setSought] = useState(companyOf("COST")!);

  const [a, b] = [FUNDS.get(pair.a)!, FUNDS.get(pair.b)!];
  const { same, companies: all } = useMemo(() => compare(a, b), [a, b]);
  const shared = all.filter((c) => c.same > 0);
  const offered = [...new Set([...THINGS.keys()].slice(0, 14)).add(picked)];

  return (
    <Page
      id="inside-the-funds"
      title={`They own ${companyName(largest.company)} ${times(largest.through.length)}`}
      lede={
        <p>
          Once in shares they bought, and twice more inside funds, which are baskets of many investments. A fund's name says little about what
          is in the basket, but every fund has to report each holding to the Securities and Exchange Commission. Waterline has read the reports
          of {funds.length} funds, which hold {count(COMPANIES.length)} companies between them, and adds up what the family really owns.
        </p>
      }
    >
      <Section
        title={`${capital(inWords(HOLDINGS.length))} holdings, ${count(OWNED.length)} companies`}
        text={
          <Steady
            longest={LONGEST.map((t) => (
              <Say>
                {t.the && "The "}
                <ChoiceShape name={mid(t.name)} /> {t.says}
              </Say>
            ))}
          >
            <Say>
              {THINGS.get(picked)!.the && "The "}
              <Choice label="What to look at" value={picked} onChange={setPicked} options={offered.map((key) => ({ value: key, name: THINGS.get(key)!.name, inside: mid(THINGS.get(key)!.name), detail: percent(THINGS.get(key)!.share, 1) }))} />{" "}
              {THINGS.get(picked)!.says}
            </Say>
          </Steady>
        }
      >
        <div className="mt-10">
          <Figure
            title="Everything they own, cut into pieces"
            note={
              <>
                Area is dollars. Tap a piece to read about it, and to see where else that company turns up. The shades show how they came to own
                it:{" "}
                {SHADES.map((s, i) => (
                  <Fragment key={s.name}>
                    <Swatch fill={s.fill} name={`${s.name}${i < SHADES.length - 1 ? "," : "."}`} />{" "}
                  </Fragment>
                ))}
              </>
            }
            action={{ name: view === "holding" ? "Put the pieces together" : "Take them apart again", onClick: () => setView(view === "holding" ? "company" : "holding") }}
            table={<Owned />}
          >
            <Pieces view={view} picked={picked} onPick={setPicked} />
          </Figure>
        </div>
      </Section>

      <Section title="How alike are two funds?">
        <Split>
          <div>
            <Say>
              Put the <Choice label="First fund" value={pair.a} onChange={(a) => setPair({ ...pair, a })} options={options} />
              {owned(a) && !owned(b) && ", which they own,"} next to the <Choice label="Second fund" value={pair.b} onChange={(b) => setPair({ ...pair, b })} options={options} />
              {owned(b) && a !== b && (owned(a) ? ", both of which they own" : ", which they own")}.{" "}
              {shared.length
                ? `Of every $100 in each, ${dollarsAndCents(Math.round((same * 10_000) / WHOLE))} goes to the same ${shared.length > 1 ? `companies, ${inWords(shared.length)} of them` : "company"}.`
                : "They have no company in common."}
            </Say>
            <Prose className="!mt-6">
              {a.ticker === b.ticker ? (
                <p>That is the same fund twice.</p>
              ) : (
                <>
                  <p>{lists(a, b)}</p>
                  <p>{together(a, b, same / WHOLE, shared)}</p>
                </>
              )}
            </Prose>
          </div>
          <div className="space-y-12">
            <Figure title="How much is the same" note="Each strip is one fund. They are slid along until the money they share lines up.">
              <Overlap a={a} b={b} same={same} />
            </Figure>
            <Figure title="Their largest companies" note="The number is how much of a fund's money is in that company. The dark part of a bar is what the two have in common.">
              <BackToBack a={a} b={b} />
            </Figure>
          </div>
        </Split>
      </Section>

      <Section title="Look up any company">
        <Found company={sought}>
          Type a company's name or its stock symbol over this one: <Finder label="Company to find" names={COMPANIES} also={tickersOf} detail={(c) => `in ${plural(funds.filter((f) => f.weights.has(c)).length, "fund")}`} value={sought} onChange={setSought} />
        </Found>
      </Section>
    </Page>
  );
}

/** Something a reader can pick in the picture, and the rest of the sentence that starts with its name. */
interface Thing {
  name: string;
  share: number;
  says: string;
  the?: boolean;
}
const THINGS = new Map<string, Thing>([
  ...NAMED.map((e): [string, Thing] => [companyKey(e.company), { name: companyName(e.company), share: e.total / wealth, says: `is ${ofAll(e.total)} ${ways(e)}` }]),
  ...PIECES.filter((p) => p.company === undefined).map((p): [string, Thing] => [p.id, { ...unnamed(p), share: p.amount / wealth }]),
]);
/** The things with the most to say about them. The sentence always takes up as much room as they need. */
const LONGEST = [...THINGS.values()].sort((a, b) => textWidth(b.name + b.says, 20) - textWidth(a.name + a.says, 20)).slice(0, 4);

function ofAll(amount: number): string {
  return `${percent(amount / wealth, 1)} of everything they own.`;
}

/** A piece that is not one company: the small ones in a fund, a bond fund or the cash. */
function unnamed(p: Piece): Omit<Thing, "share"> {
  if (p.rest) {
    const most = Math.ceil((OWNED[NAMED.length].total / wealth) * 1000) / 10;
    return { the: true, name: `${count(p.rest)} smaller companies in the ${mid(holdingName(p.holding))}`, says: `are ${ofAll(p.amount)} None of them makes up more than ${most}% by itself.` };
  }
  if (p.holding === "CASH") return { name: "Cash", says: `is ${ofAll(p.amount)} None of it is invested.` };
  return { the: true, name: holdingName(p.holding), says: `is ${ofAll(p.amount)} It holds ${uncapital(ABOUT[p.holding])}.` };
}

/** How they came to own a company. */
function ways(e: Exposure): string {
  const direct = e.through.filter((t) => companyOf(t.holding) !== undefined).reduce((s, t) => s + t.amount, 0);
  return sources(direct, e.through.filter((t) => companyOf(t.holding) === undefined));
}

function sources(direct: number, inside: Exposure["through"]): string {
  const through = list(inside.map((t) => `${dollars(t.amount)} inside the ${mid(holdingName(t.holding))}`));
  const hidden = dollars(inside.reduce((s, t) => s + t.amount, 0));
  if (!direct) return `They never bought it themselves: ${inside.length > 1 ? `it came as ${through}` : `all ${through}`}.`;
  if (!inside.length) return "All of it is in shares they bought.";
  if (inside.length === 1) return `They bought ${dollars(direct)} of it themselves and got another ${through}.`;
  return `They bought ${dollars(direct)} of it themselves and got ${through}. If they sold every share they bought, ${hidden} would still be there.`;
}

/** Lines may not break inside "Nasdaq-100" or after "S&P". */
const unbroken = (index: string) => index.replace("-", "\u2060-\u2060").replace("S&P ", "S&P\u00a0");

/** What the two funds set out to buy. */
function lists(a: Fund, b: Fund): string {
  const [first, second] = [INDEXES[a.tracks], INDEXES[b.tracks]];
  const [one, other] = [unbroken(a.tracks), unbroken(b.tracks)];
  const index = "Each of these funds copies an index, which is a published list of companies";
  if (a.tracks === b.tracks) return `${index}, and here it is the same one. The ${one} lists ${first}.`;
  if (first === second) return `${index}. The ${one} and the ${other} both list ${first}.`;
  return `${index}. The ${one} lists ${first}. The ${other} lists ${second}.`;
}

/** What that means for someone who owns both, or who wants to change one for the other after a loss. */
function together(a: Fund, b: Fund, same: number, shared: readonly Shared[]): string {
  if (a.tracks === b.tracks) return "Owning both adds a second fee and nothing else. And selling one at a loss to buy the other is asking for trouble: the IRS could treat them as the same investment and refuse the loss.";
  if (same > 0.9) return "The lists differ in name more than in substance, so owning both adds next to nothing. Someone who sells one at a loss, and may not buy it back for 30 days, could hold the other meanwhile and hardly notice. But the IRS has never said how different two funds have to be, and a careful advisor would pick a pair that shares less.";
  if (same > 0.5)
    return `So owning both spreads the money less than it seems. For someone who sells one at a loss, and may not buy it back for 30 days, the other is a ${same > 0.75 ? "close" : "rough"} stand-in: $${Math.round((1 - same) * 100)} of every $100 would sit somewhere else meanwhile. The difference also has its use, because the loss only counts if the two are not nearly the same, and the IRS has never said where that line is.`;
  // How much of each fund is in companies that the other one holds as well.
  const [ofA, ofB] = [sum(shared, (c) => c.a) / WHOLE, sum(shared, (c) => c.b) / WHOLE];
  const [small, big] = ofA > ofB ? [a, b] : [b, a];
  const most = Math.max(ofA, ofB);
  if (most > 0.9)
    return `${capital(inText(big.name))} already holds ${most > 0.995 ? "everything" : "nearly everything"} in ${inText(small.name)}. Owning both adds ${most > 0.995 ? "no new company" : "next to nothing new"}, only more money in ${INDEXES[small.tracks]}. After a loss, ${same > 0.25 ? "one would replace only part of the other" : "neither could stand in for the other"}.`;
  if (most > 0.25)
    return `Of the money in ${inText(small.name)}, ${percent(most)} is in companies that ${inText(big.name)} holds as well, so whoever owns both is less spread out than two funds sound. After a loss, one would replace only part of the other.`;
  return "Owning both really does spread the money. It also means that neither could stand in for the other after a loss.";
}

const LARGEST = OWNED.slice(0, 20);
const direct = (holding: string) => companyOf(holding) !== undefined;
const elsewhere = (holding: string) => !direct(holding) && holding !== "SPY" && holding !== "XLK";
const Owned = () => (
  <Table<Exposure>
    rows={LARGEST}
    keyOf={(e) => String(e.company)}
    columns={[
      { head: "Company", cell: (e) => <span className="font-semibold">{companyName(e.company)}</span> },
      { head: "Bought directly", right: true, wide: true, cell: (e) => amount(e, direct) },
      { head: "In the S&P 500 fund", right: true, wide: true, cell: (e) => amount(e, (h) => h === "SPY") },
      { head: "In the technology fund", right: true, wide: true, cell: (e) => amount(e, (h) => h === "XLK") },
      ...(LARGEST.some((e) => e.through.some((t) => elsewhere(t.holding))) ? [{ head: "In other funds", right: true, wide: true, cell: (e: Exposure) => amount(e, elsewhere) }] : []),
      { head: "In all", right: true, cell: (e) => <span className="font-semibold">{dollars(e.total)}</span> },
      { head: "Of everything", right: true, cell: (e) => percent(e.total / wealth, 1) },
    ]}
  />
);
function amount(e: Exposure, has: (holding: string) => boolean) {
  const v = e.through.filter((t) => has(t.holding)).reduce((s, t) => s + t.amount, 0);
  return v ? dollars(v) : <span className="text-slate">none</span>;
}

/** The sentence with the search box in it, what it found, and how much of each fund is in that company. */
function Found({ company, children }: { company: number; children: ReactNode }) {
  const rows = funds.flatMap((f) => (f.weights.has(company) ? [{ f, weight: f.weights.get(company)! }] : [])).sort((p, q) => q.weight - p.weight);
  const [first, ...others] = rows;
  const shown = rows.slice(0, 12);
  return (
    <Split>
      <div>
        <Say>{children}</Say>
        <Prose className="!mt-6">
          <p>
            {companyName(company)}
            {tickersOf(company) && ` (${tickersOf(company).replaceAll(" ", ", ")})`} is in {rows.length === funds.length ? "every one" : inWords(rows.length)} of the {funds.length} funds
            {others.length ? `. It weighs most in ${inText(first.f.name)}, where ${percent(first.weight / WHOLE, 2)} of the money goes to it.` : `: ${inText(first.f.name)}, where ${percent(first.weight / WHOLE, 2)} of the money goes to it.`}
          </p>
        </Prose>
      </div>
      <Figure title={`${rows.length > shown.length ? `The ${inWords(shown.length)} funds with the most` : rows.length > 1 ? "Every fund with some" : "The one fund with some"} ${companyName(company)}`} note="The number is how much of the fund's money is in it.">
        <ul>
          {shown.map(({ f, weight }) => (
            <li key={f.ticker} className="grid grid-cols-[minmax(0,1fr)_58px] items-center gap-x-4 py-[5px] text-small sm:grid-cols-[minmax(0,260px)_minmax(0,1fr)_64px]">
              <span className="col-span-2 sm:col-span-1">
                {f.name} <span className="text-slate">{f.ticker}</span>
              </span>
              <span className="h-5" style={{ width: `${(weight / first.weight) * 100}%`, minWidth: 2, background: tone[0] }} />
              <span className="text-right tabular-nums">{percent(weight / WHOLE, 2)}</span>
            </li>
          ))}
        </ul>
      </Figure>
    </Split>
  );
}
