import { useState } from "react";
import { choose, FILING, start, useChoices, type Choices } from "../choices.ts";
import { OwedLater } from "../charts/OwedLater.tsx";
import { TaxChart } from "../charts/TaxChart.tsx";
import { SALES, WashChart } from "../charts/WashChart.tsx";
import { LOTS, RECENT, REINVESTED, worthToday } from "../data/example.ts";
import { SWAPS } from "../data/swaps.ts";
import { color } from "../design.ts";
import { isTradingDay, moveTo, type Day } from "../engine/dates.ts";
import { sum } from "../engine/exact.ts";
import { extraLater, freeProfit, harvest, owedLater, whyMore, type Harvest } from "../engine/harvest.ts";
import { LAW, LOSS_LIMIT } from "../engine/law.ts";
import type { Lot, Purchase } from "../engine/lots.ts";
import { nameOf } from "../engine/market.ts";
import type { Return } from "../engine/tax.ts";
import { capital, count, dollars, dollarsAndCents, inWords, list, longDate, monthDay, percent, plural, shares, shortDate, uncapital } from "../format.ts";
import { Choice } from "../ui/Choice.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Num } from "../ui/Num.tsx";
import { Page, Prose, Say, Section, Split } from "../ui/Page.tsx";
import { Reset } from "../ui/Reset.tsx";
import { Swatch } from "../ui/Swatch.tsx";
import { Table } from "../ui/Table.tsx";

const losing = LOTS.filter((l) => worthToday(l) < l.cost);
const ACCOUNTS = [
  { name: "Retirement account 1", tickers: ["NKE"] },
  { name: "Retirement account 2", tickers: ["SPAB"] },
];
const HELD: readonly { value: Choices["held"]; name: string }[] = [
  { value: "longer", name: "more than a year" },
  { value: "shorter", name: "a year or less" },
];

export default function TaxLosses() {
  const { year, held, ticked, sellOn, reinvesting, move } = useChoices();
  const purchases = reinvesting ? [...RECENT, ...REINVESTED] : RECENT;
  const h = harvest(year, losing.filter((l) => ticked.includes(l.id)), sellOn, purchases);
  const clear = h.blocked > 0 ? firstClear(year, h.sold.map((s) => s.lot), purchases) : undefined;
  const setYear = (part: Partial<Return>) => choose({ year: { ...year, ...part } });
  const setProfit = (profit: number, held: Choices["held"]) => choose({ held, year: { ...year, short: held === "shorter" ? profit : 0, long: held === "longer" ? profit : 0 } });
  const profit = year.short + year.long;
  const tick = (id: string) => choose({ ticked: ticked.includes(id) ? ticked.filter((t) => t !== id) : [...ticked, id] });

  return (
    <Page
      id="tax-losses"
      title={ticked.length ? `Selling ${plural(ticked.length, "losing purchase")} saves ${h.saved > 0 ? dollars(h.saved) : "no"}${h.saved > 0 ? " of" : ""} tax this year` : "Tick a purchase to see how much tax it saves"}
      lede={
        <p>
          Sell something for less than you paid, and the loss cancels a profit of the same size, so no tax is due on that profit. Advisors
          call this tax-loss harvesting. The money moves into a related fund the same day, so it stays invested. Some or all of the tax may
          only be postponed until that fund is sold, and this page shows further down how much.
        </p>
      }
    >
      <Section title="This year's federal income tax, drawn to scale">
        <Split>
          <div>
            <Say>
              Say you file <Choice label="Filing status" value={year.status} onChange={(status) => setYear({ status })} options={FILING} /> and earn{" "}
              <Num label="Wages this year" value={year.wages} onChange={(wages) => setYear({ wages })} min={0} max={900_000_00} step={1_000_00} bigStep={25_000_00} unit={100} format={dollars} /> in wages.
              Your companies and funds pay {dollars(year.dividends)} in dividends. Earlier this year you sold some investments at a profit of{" "}
              <Num label="Profit from sales this year" value={profit} onChange={(profit) => setProfit(profit, held)} min={0} max={400_000_00} step={1_000_00} bigStep={10_000_00} unit={100} format={dollars} />,
              after holding them for <Choice label="How long they were held" value={held} onChange={(held) => setProfit(profit, held)} options={HELD} />.
            </Say>
            <p className="mt-3 text-small text-slate">
              Anything in magenta can be changed: drag it sideways, or tap it. Profit on something held for a year or less is taxed like
              wages. After that the rate drops to 0%, 15% or 20%, depending on income.{" "}
              <Reset to={{ ...pickYear(start), move: { ...move, pension: start.move.pension } }} />
            </p>
            <Saving h={h} year={year} />
          </div>
          {h.before.total > 0 ? (
            <Figure
              title={h.saved > 0 ? `It falls from ${dollars(h.before.total)} to ${dollars(h.after.total)}` : `It stays at ${dollars(h.before.total)}`}
              note={`Each block is as wide as the income and as tall as its tax rate, so its area is the tax. The first ${dollars(LAW[year.status].standardDeduction * 100)} is free, which is called the standard deduction. ${minimumTax(h)}${wageTax(year)}${striped(h, year)}`}
            >
              <TaxChart before={year} after={h.afterReturn} />
            </Figure>
          ) : (
            <NoTax room={freeProfit(year)} />
          )}
        </Split>
      </Section>

      <Section
        title="What to sell, and what to buy the same day"
        text={
          <>
            <p>
              {capital(inWords(losing.length))} purchases in this portfolio are worth less than they cost. Buying the very same thing back would undo the
              loss, so each swap below moves the money into a fund, a basket of many investments, from the same corner of the market. The
              letters after its name are its symbol, which is how to look it up. The media fund that replaces Disney even holds a little Disney.
              That is generally accepted, because it holds many other companies too, but it also means that the fit is loose: two fifths of the
              fund that replaces Nike is Amazon and Tesla.
            </p>
            <p>
              The replacement must not be "substantially identical" either. The law never says how alike is too alike, so the less the two share,
              the safer. The bond funds come closest to that line. They hold loans instead of companies, and in both pairs about half of the money is in the
              same loans. One of the new funds also lends to riskier borrowers. The other lends to the US government for twenty years and longer,
              where the old one starts at ten.
            </p>
          </>
        }
      >
        <div className="mt-8">
          <Table<Lot>
            rows={losing}
            keyOf={(l) => l.id}
            columns={[
              {
                head: <span className="sr-only">Sell</span>,
                className: "w-9",
                cell: (l) => <input type="checkbox" aria-label={`Sell ${nameOf(l.ticker)} bought ${longDate(l.bought)}`} checked={ticked.includes(l.id)} onChange={() => tick(l.id)} className="size-[18px] translate-y-[3px] cursor-pointer accent-buoy" />,
              },
              {
                head: "Purchase",
                cell: (l) => (
                  <>
                    <span className="font-semibold">{nameOf(l.ticker)}</span>
                    <span className="block text-tiny text-slate sm:hidden">
                      Bought {shortDate(l.bought)}
                      <span className="block">
                        Buy instead: {uncapital(SWAPS[l.ticker].name)}, {SWAPS[l.ticker].ticker}
                      </span>
                    </span>
                  </>
                ),
              },
              { head: "Bought", wide: true, className: "whitespace-nowrap", cell: (l) => shortDate(l.bought) },
              { head: "Paid", wide: true, right: true, cell: (l) => dollars(l.cost) },
              { head: "Worth now", wide: true, right: true, cell: (l) => dollars(worthToday(l)) },
              { head: "Loss", right: true, cell: (l) => <span className={ticked.includes(l.id) ? "font-semibold" : "text-slate"}>{dollars(l.cost - worthToday(l))}</span> },
              {
                head: "Buy instead, for example",
                wide: true,
                className: "sm:pl-6",
                cell: (l) => (
                  <>
                    {SWAPS[l.ticker].name} <span className="text-slate">{SWAPS[l.ticker].ticker}</span>
                  </>
                ),
              },
            ]}
          />
        </div>
        <Prose beside className="!mt-8">
          <p aria-live="polite">{outcome(h, year, enoughOf(h, (lots) => harvest(year, lots, sellOn, purchases)))}</p>
        </Prose>
      </Section>

      <Section
        title="The trap: buying it back too soon"
        text={
          <p>
            A loss does not count if the same investment is bought within 30 days before or after the sale, in any account that you or your husband or wife own.
            This is the wash-sale rule, and it catches careful people, because a brokerage only has to watch for it inside one account. Here it
            bites twice: one retirement account bought 25 Nike shares on September 18, and another buys more of the bond fund every month,
            because the fund's dividends are reinvested automatically.
          </p>
        }
      >
        <Split>
          <div>
            <Say>
              You sell on{" "}
              <Num label="Date of the sale" value={sellOn} onChange={(d) => choose({ sellOn: moveTo(d, sellOn, SALES) })} min={SALES[0]} max={SALES[1]} step={1} bigStep={7} format={monthDay} typed="date" />,
              and automatic reinvesting is{" "}
              <Choice
                label="Automatic reinvesting"
                value={reinvesting ? "on" : "off"}
                onChange={(v) => choose({ reinvesting: v === "on" })}
                options={[
                  { value: "on", name: "left on" },
                  { value: "off", name: "turned off" },
                ]}
              />
              .
            </Say>
            <p className="mt-4 text-body-phone sm:text-body">
              {h.blocked > 0
                ? `${dollarsAndCents(h.blocked)} of the losses does not count. ${blockers(h.sold)} ${
                    clear
                      ? `On ${monthDay(clear)} nothing would be blocked, and any sale up to December 31 still counts for this year. ${worthWaiting(h, harvest(year, h.sold.map((s) => s.lot), clear, purchases))}`
                      : "With reinvesting left on, some of it is blocked on every date up to December 31, the last that counts for this year. Turn it off first, then move the sale."
                  }`
                : h.losses > 0
                  ? `Nothing is blocked. All ${dollarsAndCents(h.losses)} counts, down to the last share.${h.left > 0 ? " That is more than this year can use, and the rest waits for later years." : ""}`
                  : "Nothing is ticked for sale."}
            </p>
          </div>
          <Figure title="61 days around the sale" note="The shaded window moves with the sale. Each purchase inside it blocks the loss on as many shares as were bought.">
            <WashChart on={sellOn} onChange={(d) => choose({ sellOn: d })} sold={h.sold} purchases={purchases} accounts={ACCOUNTS} />
          </Figure>
        </Split>
        {h.blocked > 0 && (
          <Prose beside className="!mt-8">
            <p>
              What a blocked loss costs depends on the account that bought. Say $40 of a loss is blocked. In an ordinary account the $40 is added to what
              the new shares cost, so there is $40 less profit to tax when they are sold, and the loss is only delayed. In a retirement account
              no sale is taxed, so there is nothing for the $40 to cancel, and it is gone for good. That is what happens here.
            </p>
          </Prose>
        )}
      </Section>

      {h.sold.length > 0 && <Later h={h} year={year} clean={harvest(year, h.sold.map((s) => s.lot), sellOn, [])} />}
      <Twice />
    </Page>
  );
}

const pickYear = ({ year, held, ticked, sellOn, reinvesting }: Choices) => ({ year, held, ticked, sellOn, reinvesting });

/** A second reckoning for large profits. It belongs to no single block, so the chart leaves it out. */
const minimumTax = ({ before, after }: Harvest): string =>
  before.minimum > 0
    ? `With this much profit another ${dollars(before.minimum)} is due${after.minimum < before.minimum ? `, and ${after.minimum ? `${dollars(after.minimum)} after the sales` : "none of it after the sales"}` : ""}. It is called the alternative minimum tax, and because it is worked out on the whole year at once, it is not drawn. `
    : "";

/** Another tax on wages. It is the same with and without the sales. */
const wageTax = ({ status, wages }: Return): string => {
  const from = LAW[status].surtaxFrom * 100;
  return wages > from ? `On wages above ${dollars(from)} another 0.9% goes to Medicare. No sale changes that, so it is left out here. ` : "";
};

/** What the stripes in the first chart stand for. */
function striped(h: Harvest, year: Return): string {
  const profit = year.short + year.long;
  const cancelled = Math.min(profit, h.counted);
  const what = [
    ...(cancelled > 0 ? [cancelled < profit ? "part of the profit" : "the whole profit"] : []),
    ...(h.after.againstIncome ? [`${dollars(h.after.againstIncome)} of ${year.wages ? "wages" : "other income"}`] : []),
  ];
  return h.saved > 0 && what.length ? `The stripes are what the losses cancel: ${list(what)}.` : "";
}

/** Untaxed profit has other consequences, wherever the page suggests taking some. */
const STILL_INCOME = "The profit still counts as income, though, which can raise state tax and the price of Medicare or other health insurance.";

/** What to do with a year that has no tax in it. */
const NoTax = ({ room }: { room: number }) => (
  <div>
    <h3 className="text-heading font-[620] flared">No federal tax is due, so there is nothing to cancel</h3>
    <p className="mt-3 max-w-measure text-body-phone sm:text-body">
      A loss is worth most in a year with a lot of tax, and it can wait for one.
      {room >= 1_000_00 && ` A year like this one is good for the opposite: you could sell winners with ${dollars(room)} more profit and still owe no federal tax. ${STILL_INCOME}`}
    </p>
  </div>
);

/** The new shares show a bigger profit than the old ones would have. What that costs depends on when they are sold. */
function Later({ h, year, clean }: { h: Harvest; year: Return; clean: Harvest }) {
  const { move } = useChoices();
  const retired: Return = { ...year, wages: move.pension, short: 0, long: 0 };
  const [again, later] = [owedLater(h, year), owedLater(h, retired)];
  const extra = extraLater(h);
  const taxed = (owed: number) => [`${dollars(extra)} more profit, ${owed > 0 ? `taxed at ${percent(owed / extra, 1)} on average` : "taxed at 0%"}`];
  return (
    <Section
      title={h.saved > 0 ? "Saved, or only postponed?" : "What you may owe later"}
      text={
        <p>
          That depends on when you sell the new shares. Those cost less than the old ones did, so one day they will show a bigger profit.
          Take a share bought for $100 and sold for $60. If its replacement, bought for that $60, climbs to $100, there is $40 of profit to
          tax where the old share would have had none. In this portfolio it adds up to {dollars(extra + h.left)} of extra profit.
          {h.left > 0 && ` The losses still waiting cancel ${dollars(h.left)} of it, which leaves ${dollars(extra)}.`}
        </p>
      }
    >
      <Split>
        <div>
          <Say>
            In a year without wages, a pension will pay you{" "}
            <Num label="Pension in a year" value={move.pension} onChange={(pension) => choose({ move: { ...move, pension } })} min={0} max={300_000_00} step={1_000_00} bigStep={10_000_00} unit={100} format={dollars} />.
          </Say>
          <Prose>
            <p>{likeNow(h, again, year, owedLater(clean, year) < clean.saved + SAME)}</p>
            <p>{withoutWages(later, extra, freeProfit(retired))}</p>
            <p>If you never sell, whoever inherits the shares starts from the price on that day, so the old profit is never taxed.</p>
          </Prose>
        </div>
        <Figure
          title="Tax due if you sell the new shares…"
          note={
            h.saved > 0 ? (
              <>
                <Swatch fill={color.deep} name="Blue" /> is what you would owe after all. <Swatch fill={color.sand} name="Gold" /> is what you keep of the
                tax saved this year.
              </>
            ) : (
              "Nothing is saved this year, so any tax here comes on top."
            )
          }
        >
          <OwedLater
            saved={h.saved}
            times={[
              { name: "in a year like this one", owed: again, lines: taxed(again) },
              { name: "in a year without wages", owed: later, lines: taxed(later) },
              { name: "never, and pass them on", owed: 0, lines: ["The old profit is never taxed"] },
            ]}
          />
        </Figure>
      </Split>
    </Section>
  );
}

/** What came of working out the bills again. */
interface Checked {
  bills: number;
  agree: number;
  milliseconds: number;
}
/** The invented returns are the tool's sample clients. They are only fetched when somebody asks. */
async function checkBills(): Promise<Checked> {
  const [{ sampleClients }, { BILLS_EACH, scan }] = await Promise.all([import("../data/samples.ts"), import("../engine/scan.ts")]);
  const { findings, milliseconds } = scan(sampleClients());
  return { bills: BILLS_EACH * findings.length, agree: sum(findings, (f) => f.agree), milliseconds };
}

/** Why the numbers can be trusted. A test makes sure that all 600 bills agree. */
function Twice() {
  const [said, setSaid] = useState("");
  const run = () =>
    checkBills().then(
      ({ bills, agree, milliseconds }) => setSaid(`Worked out ${count(bills)} bills both ways in ${(Math.max(1, milliseconds) / 1000).toFixed(3)} seconds. ${agree === bills ? "All of them" : `${count(agree)} of them`} agree.`),
      () => setSaid("The invented returns could not be loaded. Check the connection and try again."),
    );
  return (
    <Section
      title="Every tax bill is worked out twice"
      text={
        <>
          <p>
            One way follows the official worksheets line by line. The other stacks up the year's income, cuts it wherever a rate changes and
            adds the pieces. To compare the two, 150 invented tax returns get four bills each: for the year as it stands, after
            their losses are sold, and with a year's interest on their cash, once from an account and once from Treasury bills. All 600 agree to the
            cent.
          </p>
          <p>
            <button type="button" onClick={() => void run()} className="text-small font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush">
              Work them out again
            </button>{" "}
            <span role="status" className="ml-1.5 text-small text-slate">
              {said}
            </span>
          </p>
          <p>
            A third program, written separately and from the text of the law itself, has checked 600,000 invented cases and 2,121 versions of the
            plan on the Big moves page. <span className="whitespace-nowrap">Tax-Calculator</span>, a free program that researchers use to
            study federal taxes, has checked 240,000 of those cases too. No bill differed by a cent.
          </p>
        </>
      }
    />
  );
}

/** Amounts closer than a dollar are the same to the reader. */
const SAME = 1_00;
const WHY_MORE = {
  minimum: "a profit that large brings in the alternative minimum tax",
  surtax: "the extra 3.8% on investment income is due on all of it",
  rate: "it comes on top of your other income and meets a higher rate",
};

/** What a sale in a year like this one would cost, and why it can be more than was saved. */
function likeNow(h: Harvest, owed: number, year: Return, blockedIsWhy: boolean): string {
  const when = "Say you sell the new shares after more than a year. In a year like this one";
  if (!owed) return `${when} nothing would be due, because the extra profit would be taxed at 0%.`;
  if (h.saved < SAME) return `${when} ${dollars(owed)} would be due, although selling now saves nothing.`;
  if (owed <= h.saved - SAME) return `${when} ${dollars(owed)} of the ${dollars(h.saved)} would come due. That much was only postponed, like a loan from the government without interest. The rest is saved for good.`;
  const all = `${when} the whole ${dollars(h.saved)} would come due, so the tax was only postponed, like a loan from the government without interest.`;
  if (owed < h.saved + SAME) return all;
  if (h.blocked > 0 && blockedIsWhy) return `${all} Another ${dollars(owed - h.saved)} comes on top, because the ${dollars(h.blocked)} that is blocked cancels nothing, now or later. That is the price of the trap above.`;
  return `${all} Another ${dollars(owed - h.saved)} comes on top, because ${WHY_MORE[whyMore(h, year)]}.`;
}

/** What it would cost once the wages have stopped, all at once or a little each year. */
function withoutWages(owed: number, extra: number, free: number): string {
  if (free < 1_000_00) return `With that much pension almost no profit falls under the 0% rate, and ${dollars(owed)} would be due even in a year without wages.`;
  const first = `Without wages, the first ${dollars(free)} of profit in a year is taxed at 0%.`;
  return `${first} ${owed > 0 ? `Selling everything in one such year would cost ${dollars(owed)}, and spread over ${plural(Math.ceil(extra / free), "year")} no federal tax is due at all.` : "No federal tax would be due on it at all."} ${STILL_INCOME}`;
}

/** Whether a later sale, with nothing blocked, would save more this year or only leave more for later years. */
function worthWaiting(now: Harvest, then: Harvest): string {
  if (then.saved >= now.saved + SAME) return `Waiting until then would save another ${dollars(then.saved - now.saved)} this year.`;
  return then.left > 0 ? `You would save the same this year, because there are more losses than one year can use, but ${dollars(then.left - now.left)} more would wait for later years.` : "";
}

/** The first date on the chart when none of these losses would be blocked, if there is one. */
function firstClear(year: Return, lots: readonly Lot[], purchases: readonly Purchase[]): Day | undefined {
  for (let on = SALES[0]; on <= SALES[1]; on++) if (isTradingDay(on) && harvest(year, lots, on, purchases).blocked === 0) return on;
}

/** How many of the sales, from the largest loss down, would save as much this year as all of them. */
function enoughOf(h: Harvest, sell: (lots: readonly Lot[]) => Harvest): number {
  const lots = h.sold.map((s) => s.lot).sort((a, b) => b.cost - worthToday(b) - (a.cost - worthToday(a)));
  for (let n = 1; n < lots.length; n++) if (sell(lots.slice(0, n)).saved >= h.saved - SAME) return n;
  return lots.length;
}

/** What selling the ticked purchases comes to, and why ticking more of them can change nothing. */
function outcome(h: Harvest, year: Return, few: number): string {
  if (!h.sold.length) return "Nothing is ticked, so nothing changes. Tick a purchase to see what selling it would save.";
  const ticked = `Selling the ${h.sold.length === 1 ? "one that is ticked" : `${inWords(h.sold.length)} that are ticked`}`;
  if (!h.counted) return `${ticked} saves nothing, because the whole loss is blocked on the date chosen below.`;
  const blocked = h.blocked > 0 ? `Another ${dollars(h.blocked)} is blocked, as the next section shows. ` : "";
  const waits = `${blocked}The other ${dollars(h.left)} waits for later years. It cancels the next profit you take, and until then it can take ${dollars(LOSS_LIMIT * 100)} a year off ${year.wages ? "your wages" : "other income"}. Whatever you have not used when you die is lost.`;
  if (h.saved > 0) {
    const enough = `That takes only ${dollars(h.counted - h.left)} of the ${dollars(h.losses)} in losses, because ${year.short + year.long ? "once the profit is cancelled" : "with no profit to cancel"}, no more than ${dollars(LOSS_LIMIT * 100)} a year can come off ${year.wages ? "wages" : "other income"}.${few < h.sold.length ? ` The ${few > 1 ? `${inWords(few)} largest` : "largest one"} alone would save as much.` : ""}`;
    return `${ticked} cancels ${dollarsAndCents(h.saved)} of this year's tax. ${h.left > 0 ? `${enough} ${waits}` : h.blocked > 0 ? `This year uses up everything except the ${dollars(h.blocked)} that is blocked, as the next section shows.` : "This year uses up the whole loss."}`;
  }
  const why = h.before.taxable > 0 ? "what it cancels would be taxed at 0% anyway" : "an income this low is not taxed";
  return `${ticked} saves no tax this year, because ${why}.${h.left > 0 ? ` ${waits}` : ""}`;
}

/** "25 Nike shares block $3,281.75, and 39.471 US bond fund shares block $216.70." */
function blockers(sold: Harvest["sold"]): string {
  const by = new Map<string, { shares: number; loss: number }>();
  for (const s of sold)
    for (const m of s.matches) {
      const b = by.get(s.lot.ticker) ?? { shares: 0, loss: 0 };
      by.set(s.lot.ticker, { shares: b.shares + m.shares, loss: b.loss + m.loss });
    }
  return `${list([...by].map(([t, b]) => `${shares(b.shares)} ${nameOf(t)} shares block ${dollarsAndCents(b.loss)}`))}.`;
}

function Saving({ h, year }: { h: Harvest; year: Return }) {
  const from = year.status === "joint" ? 250_000_00 : 200_000_00;
  const rows = [
    { what: "Tax on the profit from the earlier sales", saved: h.parts.profits },
    { what: `${dollars(h.after.againstIncome)} of losses set against ${year.wages ? "wages" : "other income"}${h.after.againstIncome === LOSS_LIMIT * 100 ? ", the most allowed in a year" : ""}`, saved: h.parts.income },
    { what: `The extra 3.8% on investment income, owed once total income passes ${dollars(from)}`, saved: h.parts.surtax },
    { what: "The alternative minimum tax", saved: h.parts.minimum },
  ].filter((r) => r.saved !== 0);
  if (!rows.length) return null;
  return (
    <table className="mt-7 w-full text-small">
      <caption className="pb-2 text-left text-heading font-[620] flared">Where the saving comes from</caption>
      <tbody>
        {rows.map((r) => (
          <tr key={r.what} className="border-t border-line align-baseline">
            <th scope="row" className="py-2.5 pr-6 text-left font-normal">
              {r.what}
            </th>
            <td className="py-2.5 text-right tabular-nums">{dollarsAndCents(r.saved)}</td>
          </tr>
        ))}
        <tr className="border-t border-ink align-baseline font-semibold">
          <th scope="row" className="py-2.5 pr-6 text-left">
            Saved this year
          </th>
          <td className="py-2.5 text-right tabular-nums">{dollarsAndCents(h.saved)}</td>
        </tr>
      </tbody>
    </table>
  );
}
