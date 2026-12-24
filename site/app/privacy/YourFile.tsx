import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { AboveBelow } from "../charts/AboveBelow.tsx";
import { FILING } from "../choices.ts";
import { RECENT, REINVESTED, YEAR } from "../data/family.ts";
import { statementCsv } from "../data/statement.ts";
import { SWAPS } from "../data/swaps.ts";
import { yearAhead } from "../engine/cash.ts";
import { moveTo, tradingDayFrom, tradingDayTo, WASH_DAYS, type Day } from "../engine/dates.ts";
import { harvest } from "../engine/harvest.ts";
import { clearDay, type Lot } from "../engine/lots.ts";
import { nameOf, TICKERS } from "../engine/market.ts";
import { KNOWN } from "../engine/same.ts";
import type { Return } from "../engine/tax.ts";
import { capital, count, dollars, dollarsAndCents, inText, inWords, list, longDate, plural, shortDate, shortMonthDay, uncapital } from "../format.ts";
import { bringUp } from "../ui/bringUp.ts";
import { Choice } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Prose, Say, Section, Split } from "../ui/Page.tsx";
import { Table } from "../ui/Table.tsx";
import { findingsOf, type Findings } from "./findings.ts";
import { prepare, readFiles, readText } from "./read-file.ts";
import { Unreadable, type Statement } from "./statement-file.ts";

const known = new Set(TICKERS);
const label = (ticker: string) => (known.has(ticker) ? nameOf(ticker) : ticker);
/** A reader's own file says nothing about their income, so it starts from round numbers. */
const ROUND: Return = { ...YEAR, wages: 120_000_00, long: 20_000_00, interest: 0, dividends: 0, qualified: 0 };
const TAKEN = [
  { value: "profit", name: "profit" },
  { value: "losses", name: "losses" },
] as const;
const HELD = [
  { value: "long", name: "more than a year" },
  { value: "short", name: "a year or less" },
] as const;
/** What a household has sold so far this year: how much came of it, whether that was a profit, and how long it had been held. */
interface Taken {
  amount: number;
  as: "profit" | "losses";
  held: "long" | "short";
}
const money = { min: 0, unit: 100, format: dollars };
const plain = "font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush";

export function YourFile() {
  const [read, setRead] = useState<{ statement: Statement; year: Return; family: boolean; number: number } | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [draft, setDraft] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => void prepare().catch(() => {}), []);
  // The answer stands below the box, so it comes up as soon as it is there.
  useEffect(() => {
    result.current?.focus({ preventScroll: true });
    bringUp(result.current);
  }, [read?.number]);

  const take = async (work: () => Statement | Promise<Statement>, family = false) => {
    setBusy(true);
    setProblem("");
    try {
      const statement = await work();
      setRead((last) => ({ statement, year: family ? YEAR : ROUND, family, number: (last?.number ?? 0) + 1 }));
    } catch (e) {
      setRead(null);
      setProblem(e instanceof Unreadable ? e.message : "This file could not be read. A CSV of your holdings will work best.");
    }
    setBusy(false);
  };
  const files = (chosen: FileList | null) => {
    if (chosen?.length) void take(() => readFiles([...chosen]));
  };
  const text = (typed: string) => {
    setDraft("");
    void take(() => readText(typed));
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    files(e.dataTransfer.files);
  };
  return (
    <>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`mt-8 border-2 border-dashed border-buoy px-5 py-8 sm:px-8 ${over ? "bg-blush" : ""}`}
      >
        <Say>
          Drop a file here, or{" "}
          <button type="button" className={plain} onClick={() => picker.current!.click()}>
            choose one
          </button>
          . No file at hand? Use{" "}
          <button type="button" className={plain} onClick={() => void take(() => readText(statementCsv), true)}>
            the family's
          </button>
          .
        </Say>
        <input ref={picker} type="file" multiple accept=".csv,.tsv,.txt,.pdf" className="sr-only" tabIndex={-1} aria-label="Brokerage files" onChange={(e) => {
          files(e.target.files);
          e.target.value = "";
        }} />
        <div className="mt-5 flex max-w-measure items-center gap-4">
          <textarea
            rows={1}
            aria-label="Rows copied from a spreadsheet"
            placeholder="Or paste rows, with their headings"
            className="block h-[74px] w-full min-w-0 resize-none rounded-[3px] border border-line px-3 py-2.5 text-body-phone placeholder:text-slate min-[380px]:h-auto sm:text-small"
            value={draft}
            onPaste={(e) => {
              e.preventDefault();
              text(e.clipboardData.getData("text/plain"));
            }}
            onChange={(e) => (e.target.value.includes("\n") ? text(e.target.value) : setDraft(e.target.value))}
          />
          {draft.trim() && (
            <button type="button" className={`shrink-0 text-small ${plain}`} onClick={() => text(draft)}>
              Read it
            </button>
          )}
        </div>
      </div>
      <div aria-live="polite">
        {busy && <p className="mt-6 text-body-phone sm:text-body">Reading it.</p>}
        {problem && <p className="mt-6 max-w-measure text-body-phone sm:text-body">{problem}</p>}
      </div>
      {read && !busy && (
        <div ref={result} tabIndex={-1} className="scroll-mt-24 outline-none">
          <Found statement={read.statement} start={read.year} family={read.family} key={read.number} />
        </div>
      )}
    </>
  );
}

/** What to buy instead of something this page has no better idea for. */
const SIMILAR = "a similar fund on another index";
const today = (): Day => Math.floor(Date.now() / 86_400_000);

function Found({ statement, start, family }: { statement: Statement; start: Return; family: boolean }) {
  const f = useMemo(() => findingsOf(statement), [statement]);
  // Without a date in the file, the reader sets the day, and it may lie well in the past.
  const days = useMemo((): readonly [Day, Day] => {
    const first = Math.max(statement.asOf ?? today() - 730, f.newest);
    return [tradingDayFrom(first), tradingDayTo(Math.max(first, today()) + 90)];
  }, [statement, f]);
  const [on, setOn] = useState(() => tradingDayFrom(Math.max(statement.asOf ?? today(), f.newest)));
  const [own, setOwn] = useState(start);
  const set = (part: Partial<Return>) => setOwn({ ...own, ...part });
  const [taken, setTaken] = useState<Taken>({ amount: start.long, as: "profit", held: "long" });
  const year = { ...own, long: 0, short: 0, [taken.held]: taken.as === "profit" ? taken.amount : -taken.amount };
  /** The part of the dividends that is taxed like profit: all of them, unless the file is the family's. */
  const low = start.dividends ? start.qualified / start.dividends : 1;
  const worth = (l: Lot) => f.worth.get(l.id)!;

  const near = f.bought.filter((p) => p.day >= on - WASH_DAYS);
  const h = harvest(year, f.losing, on, near, worth);
  const clear = new Map([...new Set(f.losing.map((l) => l.ticker))].map((t) => [t, clearDay(t, on, near)]));
  const blocked = [...clear.keys()].filter((t) => clear.get(t)! > on);
  const unsure = [...clear.keys()].filter((t) => f.unsure(t, on));
  const blockedUntil = (t: string) => {
    const day = clear.get(t)!;
    if (day <= on) return f.unsure(t, on) ? "unknown" : "no";
    return `until ${shortMonthDay(day)}${f.unsure(t, day) ? " or later" : ""}`;
  };
  const toCome = family ? harvest(year, f.losing, on, [...RECENT, ...REINVESTED].map((p) => ({ ...p, shares: p.shares * 1000 })), worth).blocked - h.blocked : 0;

  const [title, instead] = nothingFound(statement, f);
  return (
    <Section
      title={
        title ||
        (h.saved > 0
          ? `Selling ${plural(f.losing.length, "losing purchase")} ${unsure.length ? "could" : "would"} cancel ${dollarsAndCents(h.saved)} of tax`
          : f.losing.length
            ? `${capital(plural(f.losing.length, "purchase"))} ${f.losing.length === 1 ? "is worth less than it" : "are worth less than they"} cost, but selling saves no tax this year`
            : "No purchase is worth less than it cost")
      }
      text={
        <>
          <p>{whatWasRead(statement, f)}</p>
          {instead && <p>{instead}</p>}
          {f.lots.length > 0 && (
            <p>
              {family
                ? "The answer is the one from the Tax losses page, this time read straight from the family's file."
                : "It says nothing about their income, so start by setting the magenta numbers to their own."}
            </p>
          )}
        </>
      }
    >
      {f.lots.length > 0 && (
        <>
          <Split>
            <div>
              <Say>
                They file <Choice label="Filing status" value={own.status} onChange={(status) => set({ status })} options={FILING} />, earn{" "}
                <Num label="Wages and pensions this year" value={own.wages} onChange={(wages) => set({ wages })} max={900_000_00} step={1_000_00} bigStep={25_000_00} {...money} /> from work or a pension
                and are paid <Num label="Dividends this year" value={own.dividends} onChange={(d) => set({ dividends: d, qualified: Math.round(d * low) })} max={200_000_00} step={100_00} bigStep={5_000_00} {...money} /> in
                dividends and <Num label="Interest this year" value={own.interest} onChange={(interest) => set({ interest })} max={200_000_00} step={100_00} bigStep={5_000_00} {...money} /> in interest. So far this
                year they have taken <Num label="Taken so far this year" value={taken.amount} onChange={(amount) => setTaken({ ...taken, amount })} max={400_000_00} step={1_000_00} bigStep={10_000_00} {...money} /> of{" "}
                <Choice label="Profit or losses" value={taken.as} onChange={(as) => setTaken({ ...taken, as })} options={TAKEN} /> on things held for{" "}
                <Choice label="How long they were held" value={taken.held} onChange={(held) => setTaken({ ...taken, held })} options={HELD} />, and they have{" "}
                <Num label="Losses left from earlier years" value={own.carriedLong} onChange={(carriedLong) => set({ carriedLong })} max={400_000_00} step={1_000_00} bigStep={10_000_00} {...money} /> of losses left from earlier
                years.
              </Say>
              <Say className="!mt-5">
                If they sell on <Num label="Date of the sale" value={on} onChange={(d) => setOn(moveTo(d, on, days))} min={days[0]} max={days[1]} step={1} bigStep={7} format={longDate} typed="date" />, their federal tax goes from{" "}
                {dollars(h.before.total)} to {dollars(h.after.total)}
                {h.left > 0 && `, and ${dollars(h.left)} of losses waits for later years`}.
              </Say>
              <Prose>
                <p>
                  That goes by the rules for 2026.{" "}
                  {family
                    ? `Of the dividends, ${dollars(own.qualified)} is taxed like profit, and the rest, which bond funds pay, like interest.`
                    : "Dividends are taxed like profit here, as those of most companies are. What a bond fund pays is taxed like interest, so count it there."}
                </p>
              </Prose>
            </div>
            <Figure title="Every purchase, above or below the line" note="Each block is one purchase, as wide as its profit or loss. Point at one, or tap it, to see what it is.">
              <AboveBelow
                results={f.lots.map((l) => ({
                  id: l.id,
                  name: label(l.ticker),
                  amount: worth(l) - l.cost,
                  about: `Paid ${dollars(l.cost)}${f.undated.has(l.id) ? "" : ` on ${shortDate(l.bought)}`}, worth ${dollars(worth(l))} now`,
                }))}
              />
            </Figure>
          </Split>
          {f.losing.length > 0 && (
            <>
              <div className="mt-10">
                <Table<Lot>
                  rows={[...f.losing].sort((a, b) => worth(a) - a.cost - (worth(b) - b.cost))}
                  keyOf={(l) => l.id}
                  columns={[
                    {
                      head: "Losing purchase",
                      cell: (l) => (
                        <>
                          <span className="font-semibold">{label(l.ticker)}</span>
                          <span className="block text-tiny text-slate sm:hidden">
                            <span className="block">{f.undated.has(l.id) ? "No date" : `Bought ${shortDate(l.bought)}`}</span>
                            Buy instead: {SWAPS[l.ticker] ? `${uncapital(SWAPS[l.ticker].name)}, ${SWAPS[l.ticker].ticker}` : SIMILAR}
                          </span>
                        </>
                      ),
                    },
                    { head: "Bought", wide: true, className: "whitespace-nowrap", cell: (l) => (f.undated.has(l.id) ? <span className="text-slate">no date</span> : shortDate(l.bought)) },
                    { head: "Loss", right: true, cell: (l) => dollarsAndCents(l.cost - worth(l)) },
                    { head: "Blocked by a purchase", right: true, cell: (l) => blockedUntil(l.ticker) },
                    {
                      head: "Buy instead, for example",
                      wide: true,
                      className: "sm:pl-8",
                      cell: (l) => (SWAPS[l.ticker] ? <>{SWAPS[l.ticker].name} <span className="text-slate">{SWAPS[l.ticker].ticker}</span></> : <span className="text-slate">{SIMILAR}</span>),
                    },
                  ]}
                />
              </div>
              <Prose beside className="!mt-8">
                <p>
                  {blocked.length > 0 &&
                    `${capital(list(blocked.map((t) => inText(label(t)))))} ${blocked.length === 1 ? "was" : "were"} also bought within ${WASH_DAYS} days of that date${h.sold.flatMap((s) => s.matches).every((m) => m.purchase.ira) ? ", in an account where sales are not taxed" : ""}. That blocks ${dollarsAndCents(h.blocked)} of the losses. `}
                  {unsure.length > 0 && `For ${unsure.length > 3 ? `${inWords(unsure.length)} of these` : list(unsure.map((t) => inText(label(t))))}, the file does not say when every share was bought, so check that none came within ${WASH_DAYS} days of the sale. `}
                  {statement.skipped.has("option") && "It did not look at the options in the file, and one to buy the same stock can block a loss as well. "}
                  {!blocked.length && !unsure.length && `Nothing the file shows from the ${WASH_DAYS} days around that date would block a loss. `}
                  The check also catches twins, such as another class of the same company's shares or another fund that follows the same index. It
                  knows {count(KNOWN)} symbols that have one.
                </p>
                <p>
                  No file shows purchases still to come, such as reinvested dividends, or an account that is missing from it, such as a husband's or a wife's.
                  {toCome > 0 && ` The dividends that this family's bond fund reinvests every month would block another ${dollarsAndCents(toCome)}.`} Nor does it
                  say what was a gift, and for a gift the loss can be smaller than shown.
                </p>
              </Prose>
            </>
          )}
          {f.cash >= 1_000_00 && (
            <Prose beside>
              <p>
                The {dollars(f.cash)} of cash would earn {dollars(yearAhead(f.cash, 0))} over the next year in Treasury bills, before tax. Compare that with what the account pays.
              </p>
            </Prose>
          )}
        </>
      )}
    </Section>
  );
}

/** A heading and a way forward for files without anything to work out. */
function nothingFound(s: Statement, f: Findings): [title?: string, instead?: string] {
  if (f.lots.length) return [];
  if (f.others && !f.accounts)
    return ["This account has a tax return of its own", "It belongs to a child, a charity or a trust, and losses there cannot cancel tax for the rest of the household. So there is nothing to work out here."];
  if (f.accounts && f.accounts === f.retirement)
    return [
      "Only accounts where a loss cancels no tax",
      `Sales inside a retirement account are not taxed, so there is nothing for a loss to cancel. What such an account buys still matters, because within ${WASH_DAYS} days of a sale in an ordinary account it blocks that loss for good. Drop the files of all the accounts together, and they are read as one.`,
    ];
  if (f.investments) return ["No profits or losses could be worked out", 'That takes what each investment cost and what it is worth now, written like 1,234.56. Look for a download that says "cost basis" or "lots".'];
  if (s.bought.length) return ["No profits or losses could be worked out", "Drop it here together with a file of the holdings, and the two are read as one."];
  if (s.skipped.has("holding without a symbol"))
    return [
      "Its investments have no symbols",
      "That is usual for a workplace plan such as a 401(k). Sales inside one are not taxed, so it has no losses to use. In a file from a brokerage, look for a column with symbols, such as NKE for Nike.",
    ];
  return ["No profits or losses could be worked out", "That takes a column with symbols, such as NKE for Nike, and one with the number of shares."];
}

function whatWasRead(s: Statement, f: Findings): string {
  const skipped = [...s.skipped].map(([what, n]) => `${inWords(n)} ${n === 1 ? what : what.replace(/^\w+/, "$&s")}`);
  const cash = s.accounts.reduce((all, a) => all + (a.kind === "other" ? 0 : a.cash), 0);
  const accounts =
    f.accounts === f.retirement ? plural(f.accounts, "retirement or similar account") : `${plural(f.accounts, "account")}${f.retirement ? `, ${inWords(f.retirement)} of them for retirement or the like` : ""}`;
  return [
    f.investments || cash
      ? `It found ${plural(f.investments, "investment")}${cash ? ` and ${dollars(cash)} of cash` : ""} in ${accounts}${f.total === null ? "" : `. ${f.investments === 1 && !cash ? "It was" : "Together they were"} worth ${dollarsAndCents(f.total)}`}${s.asOf === null ? "" : `${f.total === null ? "," : ""} on ${longDate(s.asOf)}`}.`
      : s.bought.length
        ? `It found ${plural(s.bought.length, "purchase")} in a list of trades, but no holdings.`
        : f.others
          ? ""
          : "It found a table but could use none of the holdings in it.",
    s.asOf === null && f.lots.length ? `The file does not say from which day it is, so this starts from today, ${longDate(today())}. If the file is older, change the date below.` : "",
    `It kept the columns ${list(s.kept)}${s.dropped.length ? ` and dropped ${list(s.dropped)}` : ""}.`,
    f.others && f.accounts ? `${capital(plural(f.others, "account"))} ${f.others === 1 ? "has a tax return of its" : "have tax returns of their"} own, as a child's or a charity's does, and ${f.others === 1 ? "is" : "are"} left out.` : "",
    f.untyped ? `${capital(plural(f.untyped, "account"))} did not say what kind it is, so it counts as an ordinary one.` : "",
    f.undated.size ? `${capital(plural(f.undated.size, "purchase"))} had no date and count${f.undated.size === 1 ? "s" : ""} as held for more than a year.` : "",
    f.incomplete ? `${capital(plural(f.incomplete, "holding"))} had no cost or no value and ${f.incomplete === 1 ? "is" : "are"} left out.` : "",
    skipped.length ? `It could not use ${list(skipped)}.` : "",
    s.unread ? `${capital(plural(s.unread, "file"))} had no table of investments and ${s.unread === 1 ? "was" : "were"} left out.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
