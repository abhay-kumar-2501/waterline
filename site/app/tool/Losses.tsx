import { yearOf, WASH_DAYS, moveTo, tradingDayFrom, longTermFrom } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { extraLater, freeProfit, harvest, type Harvest } from "../engine/harvest.ts";
import { clearDay, worthOf, type Lot } from "../engine/lots.ts";
import { nameOf } from "../engine/market.ts";
import { KNOWN } from "../engine/same.ts";
import { SWAPS } from "../data/swaps.ts";
import { capital, count, dollars, dollarsAndCents, inText, inWords, list, longDate, plural, shares, shortDate, shortMonthDay } from "../format.ts";
import { Num } from "../ui/Num.tsx";
import { Terms } from "../ui/Page.tsx";
import { Table } from "../ui/Table.tsx";
import { isUndated, isUnsure, losing, saleDays, SHARE, type Client } from "./client.ts";
import { Field, Fields, TaxYear } from "./Fields.tsx";
import { nothingFound, unseen } from "./reading.ts";
import { useDesk } from "./store.ts";
import { link, Take } from "./Take.tsx";
import { Bench, Part, Work } from "./Tool.tsx";

/** What to buy instead of something there is no better idea for. */
const SIMILAR = "a similar fund on another index";
const slate = (text: string) => <span className="text-slate">{text}</span>;

export default function Losses() {
  const { client, work, set, setYear } = useDesk();
  const { year, on, ticked } = work;
  const [first, last] = saleDays(client);
  const all = losing(client);
  const sellAll = (lots: readonly Lot[]) => harvest(year, lots, on, client.recent);
  const h = sellAll(all.filter((l) => ticked.includes(l.id)));
  const tax = yearOf(client.asOf);
  const empty = client.file && nothingFound(client.file.statement, client.file.findings);
  const tick = (id: string) => set({ ticked: ticked.includes(id) ? ticked.filter((t) => t !== id) : [...ticked, id] });
  /** The largest losses first, until more of them save nothing more this year. */
  const enough = () => {
    const most = sellAll(all).saved;
    const n = all.findIndex((_, i) => most - sellAll(all.slice(0, i + 1)).saved < 1_00);
    set({ ticked: all.slice(0, n + 1).map((l) => l.id) });
  };

  return (
    <Bench place="tool-losses" answer={answer(h, all.length, empty?.title)}>
      {empty && <p className="mt-4 max-w-measure text-body-phone sm:text-body">{empty.instead}</p>}
      {client.lots.length > 0 && (
        <>
          <Work
            fields={
              <>
                <TaxYear client={client} year={year} setYear={setYear} title={`Tax year ${tax}`} />
                <Fields title="Sale">
                  <Field name="Date">
                    <Num label="Date of the sale" value={on} onChange={(d) => set({ on: tradingDayFrom(moveTo(d, on, [first, last])) })} min={first} max={last} step={1} bigStep={7} format={longDate} typed="date" />
                  </Field>
                </Fields>
              </>
            }
          >
            <section>
              <h2 className="text-heading font-[620] flared">Federal tax for {tax}</h2>
              <Before h={h} />
            </section>
            <section>
              <h2 className="text-heading font-[620] flared">What happens to the losses</h2>
              <Used h={h} next={tax + 1} />
            </section>
          </Work>
          {all.length > 0 && (
            <Part
              title={`Purchases worth less than they cost`}
              note="Tick what to sell. Each swap keeps the money in the same part of the market without buying back the same thing."
            >
              <p className="mb-3 flex flex-wrap gap-x-7 gap-y-2 text-small">
                <button type="button" className={link} onClick={() => set({ ticked: all.map((l) => l.id) })}>
                  Tick all
                </button>
                <button type="button" className={link} onClick={() => set({ ticked: [] })}>
                  Tick none
                </button>
                <button type="button" className={link} onClick={enough}>
                  Tick only what {tax} needs
                </button>
              </p>
              <Lots client={client} all={all} h={h} on={on} ticked={ticked} tick={tick} />
              {h.sold.length > 0 && (
                <div className="mt-5">
                  <Take name="losses-to-sell" rows={orders(h, on)} />
                </div>
              )}
            </Part>
          )}
          <Part title="Before you sell">
            <div className="max-w-[860px] text-small">
              <Terms items={checks(client, h, all)} />
            </div>
          </Part>
        </>
      )}
    </Bench>
  );
}

function answer(h: Harvest, all: number, empty?: string): string {
  if (empty) return empty;
  if (!all) return "No purchase is worth less than it cost";
  if (!h.sold.length) return "Tick a purchase to see what selling it saves";
  const what = `Selling ${plural(h.sold.length, "losing purchase")}`;
  return h.saved > 0 ? `${what} saves ${dollarsAndCents(h.saved)} of this year's tax` : `${what} saves no tax this year`;
}

interface Line {
  name: string;
  before: number;
  after: number;
}
const Before = ({ h: { before, after, saved } }: { h: Harvest }) => {
  const rows: Line[] = [
    { name: "Income tax", before: before.regular, after: after.regular },
    { name: "Extra 3.8% on investment income", before: before.surtax, after: after.surtax },
    { name: "Alternative minimum tax", before: before.minimum, after: after.minimum },
  ];
  return (
    <div className="mt-2">
      <Table<Line>
        rows={rows}
        keyOf={(r) => r.name}
        columns={[
          { head: <span className="sr-only">Tax</span>, cell: (r) => r.name },
          { head: "As it stands", right: true, cell: (r) => dollarsAndCents(r.before) },
          { head: "After the sales", right: true, cell: (r) => dollarsAndCents(r.after) },
          { head: "Saved", right: true, wide: true, cell: (r) => dollarsAndCents(r.before - r.after) },
        ]}
        foot={
          <tr className="font-semibold">
            <td className="py-2.5 pr-4">In all</td>
            <td className="py-2.5 pr-4 text-right tabular-nums">{dollarsAndCents(before.total)}</td>
            <td className="py-2.5 text-right tabular-nums sm:pr-4">{dollarsAndCents(after.total)}</td>
            <td className="hidden py-2.5 text-right tabular-nums sm:table-cell">{dollarsAndCents(saved)}</td>
          </tr>
        }
      />
    </div>
  );
};

/** Where every dollar of the losses goes. The lines add up to the first one. */
function Used({ h, next }: { h: Harvest; next: number }) {
  const income = h.after.againstIncome - h.before.againstIncome;
  const left = h.left - h.before.carryShort - h.before.carryLong;
  const rows: [string, number][] = [
    ["Losses in the sales", h.losses],
    ["Blocked by the wash-sale rule", h.blocked],
    [`Cancels profit in ${next - 1}`, h.counted - income - left],
    ["Comes off other income", income],
    [`Carried into ${next}`, left],
    ["Postponed: extra profit to tax when the replacements are sold", Math.max(0, extraLater({ ...h, left }))],
  ];
  return (
    <dl className="mt-2 border-t border-ink text-small">
      {rows.map(([name, amount]) => (
        <Field key={name} name={name}>
          {dollarsAndCents(amount)}
        </Field>
      ))}
    </dl>
  );
}

interface LotsProps {
  client: Client;
  all: readonly Lot[];
  h: Harvest;
  on: number;
  ticked: readonly string[];
  tick: (id: string) => void;
}
function Lots({ client, all, h, on, ticked, tick }: LotsProps) {
  const until = (l: Lot) => {
    const day = clearDay(l.ticker, on, client.recent);
    if (day <= on) return isUnsure(client, l.ticker, on) ? "unknown" : slate("no");
    return `until ${shortMonthDay(day)}${isUnsure(client, l.ticker, day) ? " or later" : ""}`;
  };
  const bought = (l: Lot) => (isUndated(client, l.id) ? slate("no date") : shortDate(l.bought));
  const swap = (l: Lot) => (SWAPS[l.ticker] ? <>{SWAPS[l.ticker].name} {slate(SWAPS[l.ticker].ticker)}</> : slate(SIMILAR));
  return (
    <Table<Lot>
      rows={all}
      keyOf={(l) => l.id}
      columns={[
        {
          head: <span className="sr-only">Sell</span>,
          className: "w-9",
          cell: (l) => (
            <input
              type="checkbox"
              aria-label={`Sell ${nameOf(l.ticker)}${isUndated(client, l.id) ? "" : ` bought ${longDate(l.bought)}`}`}
              checked={ticked.includes(l.id)}
              onChange={() => tick(l.id)}
              className="size-[18px] translate-y-[3px] cursor-pointer accent-buoy"
            />
          ),
        },
        {
          head: "Holding",
          cell: (l) => (
            <>
              <span className="font-semibold">{nameOf(l.ticker)}</span> {nameOf(l.ticker) !== l.ticker && slate(l.ticker)}
              <span className="block text-tiny text-slate sm:hidden">
                <span className="block">{bought(l)}</span>
                Buy instead: {swap(l)}
              </span>
            </>
          ),
        },
        { head: "Bought", wide: true, className: "whitespace-nowrap", cell: bought },
        { head: "Term", wide: true, cell: (l) => (on >= longTermFrom(l.bought) ? "long" : "short") },
        { head: "Shares", wide: true, right: true, cell: (l) => shares(Math.round((l.shares * 1000) / SHARE)) },
        { head: "Cost", wide: true, right: true, cell: (l) => dollars(l.cost) },
        { head: "Worth", wide: true, right: true, cell: (l) => dollars(worthOf(l)) },
        { head: "Loss", right: true, cell: (l) => <span className={ticked.includes(l.id) ? "font-semibold" : "text-slate"}>{dollars(l.cost - worthOf(l))}</span> },
        { head: "Blocked", right: true, cell: until },
        { head: "Buy instead, for example", wide: true, className: "sm:pl-6", cell: swap },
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
          <td className="py-2.5 pr-4 text-right tabular-nums">{dollars(h.losses)}</td>
          <td />
          <td className="hidden sm:table-cell" />
        </tr>
      }
    />
  );
}

/** The sales as rows for a spreadsheet. */
function orders(h: Harvest, on: number): string[][] {
  return [
    ["Date", "Action", "Symbol", "Shares", "Bought", "Cost", "Worth", "Loss", "Buy instead"],
    ...h.sold.map(({ lot, proceeds }) => [
      longDate(on),
      "Sell",
      lot.ticker,
      String(lot.shares / SHARE),
      lot.bought ? longDate(lot.bought) : "",
      (lot.cost / 100).toFixed(2),
      (proceeds / 100).toFixed(2),
      ((lot.cost - proceeds) / 100).toFixed(2),
      SWAPS[lot.ticker]?.ticker ?? "",
    ]),
  ];
}

/** What an advisor should look at before placing these orders. */
function checks(client: Client, h: Harvest, all: readonly Lot[]): { about: string; text: string }[] {
  const out: { about: string; text: string }[] = [];
  const tickers = [...new Set(all.map((l) => l.ticker))];
  const unsure = tickers.filter((t) => isUnsure(client, t, h.sold[0] ? client.asOf : client.asOf));
  if (h.blocked > 0) {
    const blocked = [...new Set(h.sold.filter((s) => s.blocked).map((s) => s.lot.ticker))];
    const ira = h.sold.flatMap((s) => s.matches).filter((m) => m.purchase.ira);
    const lost = sum(ira, (m) => m.loss);
    out.push({
      about: "Blocked now",
      text: `${capital(list(blocked.map((t) => inText(nameOf(t)))))} ${blocked.length > 1 ? "were" : "was"} bought within ${WASH_DAYS} days of the sale. ${lost ? `${dollarsAndCents(lost)} of the loss would be gone for good, because a retirement account did the buying.` : "The blocked loss is added to the cost of the new shares, so it is delayed rather than lost."} A later date avoids that.`,
    });
  }
  if (unsure.length)
    out.push({ about: "Not in the file", text: `For ${unsure.length > 3 ? `${inWords(unsure.length)} of these holdings` : list(unsure.map((t) => inText(nameOf(t))))}, the file does not say when every share was bought. Check that none came within ${WASH_DAYS} days of the sale.` });
  out.push({
    about: "Afterwards",
    text: `Nobody on this tax return may buy the same thing back for ${WASH_DAYS} days, in any account. Switch automatic reinvesting off first. Twins count as the same thing, such as another fund on the same index, and the check knows ${count(KNOWN)} symbols that have one.`,
  });
  if (client.file) out.push({ about: "Other accounts", text: unseen(client.file.statement, client.cash) });
  const free = h.sold.length ? 0 : 0;
  const room = freeProfit(client.year);
  if (!free && room >= 1_000_00 && h.before.total === 0) out.push({ about: "The opposite", text: `With this income, ${dollars(room)} of long-term profit could be taken at 0%. Selling winners up to that amount and buying them back the same day would raise their cost for free.` });
  out.push({ about: "Not included", text: "State tax. A real return can also differ by a few dollars, because below $100,000 of taxable income tax is read from a printed table in steps of $50." });
  return out;
}
