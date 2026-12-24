import { useState } from "react";
import { clearDay, worthOf, type Lot } from "../engine/lots.ts";
import { longTermFrom, moveTo, yearOf } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import type { Harvest } from "../engine/harvest.ts";
import { nameOf } from "../engine/market.ts";
import { count, dollars, dollarsAndCents, longDate, shares, shortDate, shortMonthDay } from "../format.ts";
import { Num } from "../ui/Num.tsx";
import { Terms } from "../ui/Page.tsx";
import { Table } from "../ui/Table.tsx";
import { isUndated, isUnsure, losing, saleDays, SHARE, type Client } from "./client.ts";
import { Field, Fields, TaxYear } from "./Fields.tsx";
import { nothingFound } from "./reading.ts";
import { answer, blockers, checks, enough, groupsOf, orders, saleOf, swapFor, taxYearOf, usesOf } from "./sale.ts";
import { useDesk } from "./store.ts";
import { link, Take } from "./Take.tsx";
import { Bench, Part, Work } from "./Tool.tsx";

const slate = (text: string) => <span className="text-slate">{text}</span>;

export default function Losses() {
  const { client, work, set, setYear } = useDesk();
  const { year, on, ticked } = work;
  const [first, last] = saleDays(client);
  const all = losing(client);
  const h = saleOf(client, work);
  const tax = taxYearOf(client);
  const empty = client.file && nothingFound(client.file.statement, client.file.findings);
  if (empty)
    return (
      <Bench place="tool-losses" answer={empty.title}>
        <p className="mt-4 max-w-measure text-body-phone sm:text-body">{empty.instead}</p>
      </Bench>
    );
  const notes = checks(client, work, h);
  return (
    <Bench place="tool-losses" answer={answer(h, all.length, tax)} notes={notes.map((n) => n.text).join(" ")}>
      <Work
        fields={
          <>
            <TaxYear client={client} year={year} setYear={setYear} title={`Tax year ${tax}`} />
            {all.length > 0 && (
              <Fields title="Sale">
                <Field name="Date">
                  <Num label="Date of the sale" value={on} onChange={(d) => set({ on: moveTo(d, on, [first, last]) })} min={first} max={last} step={1} bigStep={7} format={longDate} typed="date" />
                </Field>
              </Fields>
            )}
          </>
        }
      >
        <section>
          <h2 className="text-heading font-[620] flared">Federal tax for {tax}</h2>
          <Taxes h={h} />
        </section>
        {h.sold.length > 0 && (
          <section>
            <h2 className="text-heading font-[620] flared">What happens to the losses</h2>
            <Used h={h} tax={tax} />
          </section>
        )}
      </Work>
      {all.length > 0 && (
        <Part title="Purchases worth less than they cost" note="Tick what to sell. What is bought instead on the same day keeps the money in the same part of the market.">
          <p className="mb-3 flex flex-wrap gap-x-7 gap-y-2 text-small">
            <button type="button" className={link} onClick={() => set({ ticked: all.map((l) => l.id) })}>
              Tick all
            </button>
            <button type="button" className={link} onClick={() => set({ ticked: [] })}>
              Tick none
            </button>
            <button type="button" className={link} onClick={() => set({ ticked: enough(client, work) })}>
              Tick only what {tax} needs
            </button>
          </p>
          <Lots client={client} all={all} h={h} on={on} ticked={new Set(ticked)} setTicked={(ids) => set({ ticked: ids })} />
          {h.sold.length > 0 && (
            <div className="mt-5">
              <Take name="losses-to-sell" rows={orders(client, h, on)} />
            </div>
          )}
        </Part>
      )}
      <Part title={h.sold.length ? "Before you sell" : "Worth knowing"}>
        <div className="max-w-[860px] text-small">
          <Terms items={notes} />
        </div>
      </Part>
    </Bench>
  );
}

interface Line {
  name: string;
  before: number;
  after: number;
}
/** The year's tax as it stands, and what the sales make of it. */
const Taxes = ({ h: { before, after, saved, sold } }: { h: Harvest }) => {
  const rows: Line[] = [
    { name: "Income tax", before: before.regular, after: after.regular },
    { name: "Extra 3.8% on investment income", before: before.surtax, after: after.surtax },
    { name: "Alternative minimum tax", before: before.minimum, after: after.minimum },
  ];
  const sells = sold.length > 0;
  return (
    <div className="mt-2">
      <Table<Line>
        rows={rows}
        keyOf={(r) => r.name}
        columns={[
          { head: <span className="sr-only">Tax</span>, cell: (r) => r.name },
          { head: "As it stands", right: true, cell: (r) => dollarsAndCents(r.before) },
          ...(sells
            ? [
                { head: "After the sales", right: true, cell: (r: Line) => dollarsAndCents(r.after) },
                { head: "Saved", right: true, wide: true, cell: (r: Line) => dollarsAndCents(r.before - r.after) },
              ]
            : []),
        ]}
        foot={
          <tr className="font-semibold">
            <td className="py-2.5 pr-4">In all</td>
            <td className={`py-2.5 text-right tabular-nums ${sells ? "pr-4" : ""}`}>{dollarsAndCents(before.total)}</td>
            {sells && (
              <>
                <td className="py-2.5 text-right tabular-nums sm:pr-4">{dollarsAndCents(after.total)}</td>
                <td className="hidden py-2.5 text-right tabular-nums sm:table-cell">{dollarsAndCents(saved)}</td>
              </>
            )}
          </tr>
        }
      />
    </div>
  );
};

/** Where every dollar of the losses goes. The lines add up to the last one. */
function Used({ h, tax }: { h: Harvest; tax: number }) {
  const { blocked, profit, income, carried, postponed } = usesOf(h);
  const rows: [string, number][] = [
    ["Blocked by the wash-sale rule", blocked],
    [`Cancels profit in ${tax}`, profit],
    ["Comes off other income", income],
    [`Carried into ${tax + 1}`, carried],
  ];
  return (
    <>
      <dl className="mt-2 border-t border-ink text-small">
        {rows.map(([name, amount]) => (
          <Field key={name} name={name}>
            {dollarsAndCents(amount)}
          </Field>
        ))}
        <div className="flex justify-between gap-6 py-2.5 font-semibold">
          <dt>Losses in the sales</dt>
          <dd className="tabular-nums">{dollarsAndCents(h.losses)}</dd>
        </div>
      </dl>
      {postponed >= 1_00 && (
        <p className="mt-3 max-w-measure text-small text-slate">
          What is bought instead costs less than what was sold did. Selling it one day will show {dollarsAndCents(postponed)} more profit to tax
          {carried > 0 ? ", after the losses carried forward are used" : ""}.
        </p>
      )}
    </>
  );
}

/** A file with years of reinvested dividends can hold hundreds of purchases. The largest losses come first. */
const MOST = 30;

interface LotsProps {
  client: Client;
  all: readonly Lot[];
  h: Harvest;
  on: number;
  ticked: ReadonlySet<string>;
  setTicked: (ids: string[]) => void;
}
function Lots({ client, all, h, on, ticked, setTicked }: LotsProps) {
  const [open, setOpen] = useState(false);
  const rows = open || all.length <= MOST + 5 ? all : all.slice(0, MOST);
  const rest = all.slice(rows.length);
  const sold = new Map(h.sold.map((s) => [s.lot.id, s]));
  const groups = groupsOf(h.sold.map((s) => s.lot));
  const bought = blockers(client, ticked);
  const tick = (id: string) => setTicked(ticked.has(id) ? [...ticked].filter((t) => t !== id) : [...ticked, id]);

  /** How much of the loss is blocked on this date, and until when. For one that is not ticked only the date is known. */
  const blocked = (l: Lot): { amount: string; until?: string } | undefined => {
    const clear = clearDay(l.ticker, on, bought.filter((p) => p.id !== `kept ${l.id}`));
    const now = sold.get(l.id)?.blocked;
    if (clear <= on || now === 0) return isUnsure(client, l.ticker, on) ? { amount: "not known" } : undefined;
    const day = yearOf(clear) === yearOf(on) ? shortMonthDay(clear) : shortDate(clear);
    return { amount: !now ? "some or all" : now < 1_00 ? dollarsAndCents(now) : dollars(now), until: `until ${day}${isUnsure(client, l.ticker, clear) ? " or later" : ""}` };
  };
  const left = rest.filter((l) => ticked.has(l.id)).length;
  const unsure = h.sold.some((s) => isUnsure(client, s.lot.ticker, on));
  const date = (l: Lot) => (isUndated(client, l.id) ? "no date" : shortDate(l.bought));
  const term = (l: Lot) => (on >= longTermFrom(l.bought) ? "long" : "short");
  const swap = (l: Lot) => {
    const to = swapFor(l.ticker, groups);
    return to ? <>{to.name} {slate(to.ticker)}</> : slate("a similar fund");
  };
  return (
    <>
      <Table<Lot>
        rows={rows}
        keyOf={(l) => l.id}
        columns={[
          {
            head: <span className="sr-only">Sell</span>,
            className: "w-9",
            cell: (l) => (
              <input
                type="checkbox"
                aria-label={`Sell ${nameOf(l.ticker)}${isUndated(client, l.id) ? "" : ` bought ${longDate(l.bought)}`}`}
                checked={ticked.has(l.id)}
                onChange={() => tick(l.id)}
                className="size-[18px] translate-y-[3px] cursor-pointer accent-buoy"
              />
            ),
          },
          {
            head: "Holding",
            cell: (l) => {
              const b = blocked(l);
              return (
                <>
                  <span className="font-semibold">{nameOf(l.ticker)}</span> {nameOf(l.ticker) !== l.ticker && slate(l.ticker)}
                  <span className="block text-tiny text-slate sm:hidden">
                    {date(l)}, {term(l)}-term
                  </span>
                  {b && (
                    <span className="block text-tiny text-slate sm:hidden">
                      Blocked: {b.amount} {b.until}
                    </span>
                  )}
                  <span className="block text-tiny text-slate lg:hidden">Buy instead: {swap(l)}</span>
                </>
              );
            },
          },
          { head: "Bought", wide: true, className: "whitespace-nowrap", cell: (l) => (isUndated(client, l.id) ? slate("no date") : date(l)) },
          { head: "Term", wide: true, cell: term },
          { head: "Shares", wide: true, right: true, cell: (l) => shares(Math.round((l.shares * 1000) / SHARE)) },
          { head: "Cost", wide: true, right: true, cell: (l) => dollars(l.cost) },
          { head: "Worth", wide: true, right: true, cell: (l) => dollars(worthOf(l)) },
          { head: "Loss", right: true, className: "sm:max-lg:pr-0", cell: (l) => <span className={ticked.has(l.id) ? "font-semibold" : "text-slate"}>{dollars(l.cost - worthOf(l))}</span> },
          {
            head: "Blocked",
            wide: true,
            right: true,
            className: "sm:max-lg:pl-4",
            cell: (l) => {
              const b = blocked(l);
              return b ? (
                <>
                  {b.amount}
                  {b.until && <span className="block text-tiny text-slate">{b.until}</span>}
                </>
              ) : (
                slate("no")
              );
            },
          },
          { head: "Buy instead, for example", wide: true, className: "pl-6 max-lg:!hidden", cell: swap },
        ]}
        foot={
          <tr className="font-semibold">
            <td />
            <td className="py-2.5 pr-4">Ticked</td>
            <td className="hidden sm:table-cell" />
            <td className="hidden sm:table-cell" />
            <td className="hidden sm:table-cell" />
            <td className="hidden py-2.5 pr-4 text-right tabular-nums sm:table-cell">{dollars(sum(h.sold, (s) => s.lot.cost))}</td>
            <td className="hidden py-2.5 pr-4 text-right tabular-nums sm:table-cell">{dollars(sum(h.sold, (s) => s.proceeds))}</td>
            <td className="py-2.5 text-right tabular-nums lg:pr-4">{dollars(h.losses)}</td>
            <td className="hidden py-2.5 text-right tabular-nums sm:table-cell lg:pr-4">{!unsure ? dollars(h.blocked) : h.blocked ? `${dollars(h.blocked)} or more` : "not known"}</td>
            <td className="hidden lg:table-cell" />
          </tr>
        }
      />
      {rest.length > 0 && (
        <p className="mt-3 text-small">
          <button type="button" className={link} onClick={() => setOpen(true)}>
            Show {count(rest.length)} more
          </button>{" "}
          {slate(`with losses of ${dollars(rest[0].cost - worthOf(rest[0]))} or less, ${left === rest.length ? "all" : left ? `${count(left)} of them` : "none"} ticked`)}
        </p>
      )}
    </>
  );
}
