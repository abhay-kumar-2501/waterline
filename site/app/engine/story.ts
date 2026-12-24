/** The family's headline results, worked out once and quoted wherever a page mentions another page's finding. */
import { CASH, CASH_RATE, CASH_SINCE, LOTS, planFor, RECENT, REINVESTED, worthToday, YEAR } from "../data/family.ts";
import largestCompany from "../data/largest.json" with { type: "json" };
import opening from "../data/plan.json" with { type: "json" };
import { start } from "../choices.ts";
import { billRate, idleCash } from "./cash.ts";
import { sum } from "./exact.ts";
import { harvest } from "./harvest.ts";
import { DATES, TODAY } from "./market.ts";
import { allAtOnce, planFrom, unpack } from "./plan.ts";

/** The plan for the choices the site opens with. Its trades were solved when the site was built, and every dollar is worked out here. */
const move = planFor(start.move);
const [within, ...trades] = opening;
export const openingPlan = planFrom(move, unpack(move, trades), within);

export const losers = LOTS.filter((l) => worthToday(l) < l.cost);
export const gain = sum(LOTS, (l) => worthToday(l) - l.cost);
export const today = harvest(YEAR, losers, TODAY, [...RECENT, ...REINVESTED]);
const since = DATES.indexOf(CASH_SINCE);
export const idle = idleCash(CASH, since, CASH_RATE);
/** What bills paid a year, on average, while their cash was waiting. */
export const usualRate = idle.quarters.reduce((all, _, i) => all + billRate(since + i), 0) / idle.quarters.length;
export const atOnce = allAtOnce(move);

/** The company they own most of once their funds are opened, found when the site was built so that the first page need not load every fund. */
export const largest = largestCompany;
