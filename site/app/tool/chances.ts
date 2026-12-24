/** What the page about a client says: one line for each of the other pages, worked out from the same numbers as there. */
import { CLIENTS } from "../data/samples.ts";
import { simpleInterest, WORTH_MOVING, yearAhead } from "../engine/cash.ts";
import { yearOf, type Day } from "../engine/dates.ts";
import { allAtOnce, investedIn } from "../engine/plan.ts";
import { hasLosses, longProfit, untaxedProfit } from "../engine/scan.ts";
import { taxReturn } from "../engine/tax.ts";
import { dollars, inWords, list, longDate } from "../format.ts";
import { losing, planInput, saleDays, type Client, type Work as Decided } from "./client.ts";
import { saleOf } from "./sale.ts";

/** What each page of the tool finds for a client, worked out from the same numbers as there. */
export function chancesOf(client: Client, work: Decided) {
  const { year, cash } = work;
  const more = yearAhead(cash.amount, cash.rate);
  const account = simpleInterest(cash.amount, cash.rate, 365);
  const taxWith = (interest: number) => taxReturn({ ...year, interest: year.interest + interest }).total;
  const plan = planInput(client, work);
  const [first] = saleDays(client);
  return {
    all: losing(client).length,
    sales: saleOf(client, work),
    more,
    kept: more > 0 ? more - (taxWith(account + more) - taxWith(account)) : 0,
    invested: investedIn(plan) > 0,
    atOnce: investedIn(plan) > 0 ? Math.max(0, allAtOnce(plan)) : 0,
    held: longProfit(client.lots, first),
    free: untaxedProfit(year, client.lots, first),
  };
}
export type Chances = ReturnType<typeof chancesOf>;

/** Whether an amount is still something once it is in whole dollars. */
export const some = (cents: number) => cents >= 50;

export function answer({ sales, kept, free }: Chances): string {
  const parts = [some(sales.saved) && `save ${dollars(sales.saved)} of this year's tax`, some(kept) && `keep ${dollars(kept)} more from cash in a year`].filter((p) => typeof p === "string");
  if (parts.length) return `This client could ${list(parts)}`;
  return some(free) ? `This client could take ${dollars(free)} of profit at 0% tax` : "No tax to save and no more to earn on cash";
}

export interface Row {
  name: string;
  href: string;
  about: string;
  amount: number;
}
export function rowsFor(client: Client, { year, on, cash, move }: Decided, c: Chances): Row[] {
  const tax = yearOf(client.asOf);
  return [
    { name: "Losses", href: "#tool-losses", about: aboutLosses(c, on, tax), amount: c.sales.saved },
    {
      name: "Cash",
      href: "#tool-cash",
      about:
        cash.amount <= 0
          ? "There is no uninvested cash."
          : c.more > 0
            ? `Moving ${dollars(cash.amount)} into Treasury bills keeps this much more in the next year, after federal tax.`
            : c.more
              ? "The account pays more than Treasury bills do."
              : "The account pays as much as Treasury bills do.",
      amount: c.kept,
    },
    {
      name: "Plan",
      href: "#tool-plan",
      about: !c.invested
        ? "Nothing is invested yet."
        : some(c.atOnce)
          ? `Moving everything to the goal at once adds this much tax. The plan looks for a cheaper way by ${move.finish}.`
          : "Everything could move to the goal at once without adding tax.",
      amount: c.atOnce,
    },
    {
      name: "Profit at 0%",
      href: "#tool-losses",
      about: !c.held
        ? "Nothing held for more than a year is worth more than it cost."
        : some(c.free)
          ? `Of ${dollars(c.held)} in long-term profit, this much could be taken in ${tax} without federal tax, before any losses are sold. It still counts as income for state tax, Medicare and health insurance subsidies.`
          : hasLosses(year)
            ? "Losses already taken would cancel new profit first."
            : `With this income, long-term profit is taxed in ${tax}.`,
      amount: c.free,
    },
  ];
}
function aboutLosses({ all, sales }: Chances, on: Day, tax: number): string {
  const n = sales.sold.length;
  if (!all) return "No purchase is worth less than it cost.";
  if (!n) return `${all === 1 ? "The one losing purchase is" : `None of the ${inWords(all)} losing purchases is`} ticked for sale.`;
  const what = n < all ? `${inWords(n)} of the ${inWords(all)} losing purchases` : n === 1 ? "the one losing purchase" : n === 2 ? "both losing purchases" : `all ${inWords(n)} losing purchases`;
  const blocked = some(sales.blocked) ? ` The wash-sale rule blocks ${dollars(sales.blocked)} of the loss on that day.` : "";
  return `Selling ${what} on ${longDate(on)} ${some(sales.saved) ? "takes this much off" : "saves none of"} the tax for ${tax}.${blocked}`;
}

/** The list lets each loss wait, and the pages of the tool sell on one date, so the two do not always agree. */
export const HOW_LISTED = `${CLIENTS} invented clients with real prices, as they are before anything is changed. Here each loss waits for the first day on which no recent purchase blocks it. A client's own pages sell everything ticked on the one date chosen there, so the wash-sale rule can block part of it and the tax saved can be over $2,000 less. Cash counts here only from ${dollars(WORTH_MOVING)} more a year before tax.`;
