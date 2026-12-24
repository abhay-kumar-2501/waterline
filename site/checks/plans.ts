/**
 * `npm run check:plans`: has plans.py replay plans and find its own bound for them with another solver. The plan the site
 * opens with is always the first one.
 *
 *     node checks/plans.ts [how many] [seed]      plans for random settings, solved now
 *     node checks/plans.ts library [how many]     every plan in the library, and a bound for some of them
 *     node checks/plans.ts clients [how many] [seed] [bounds]    sample clients of the tool, with random goals, limits and incomes
 *     node checks/plans.ts files [how many] [seed] [bounds]      the same for made-up brokerage files
 *     node checks/plans.ts profits [how many] [seed] [bounds]    the example after any mix of profits, losses and losses carried in
 *     node checks/plans.ts small [how many] [seed]               one to three purchases, against every plan that a brute force finds
 *     node checks/plans.ts odd                                   portfolios at the edge: one share, five million, no tax allowed
 *
 * The last number says how many of those plans get a bound, 12 if it is left out. A plan that shows a problem can be made again from its
 * number and the seed.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import loadHighs from "highs";
import { start } from "../app/choices.ts";
import { PENSION, planFor, YEAR } from "../app/data/example.ts";
import market from "../app/data/market.json" with { type: "json" };
import library from "../app/data/plans.json" with { type: "json" };
import { iso } from "../app/engine/dates.ts";
import type { Status } from "../app/engine/law.ts";
import { LIMITS, lookUp } from "../app/engine/library.ts";
import { findPlan, planFrom, type Plan, type PlanInput } from "../app/engine/plan.ts";
import { openingPlan } from "../app/engine/story.ts";
import { generator } from "../app/random.ts";
import { anyFile, anyProfits, fileCase, oddCases, sampleCase, smallCase } from "./clients.ts";

const [mode, ...rest] = process.argv.slice(2);
const named = mode === "library" || mode === "clients" || mode === "files" || mode === "profits" || mode === "small" || mode === "odd";
const [count = mode === "library" ? 40 : 24, seed = 20260930, bounded = 12] = (named ? rest : process.argv.slice(2)).map(Number);
const { whole, pick, chance } = generator(seed);
const dollars = (from: number, to: number, step: number) => whole(from / step, to / step) * step * 100;

/** Any position the reader could put the controls in. */
function settings(): PlanInput {
  const finish = whole(2026, 2031);
  const year = chance(0.4)
    ? YEAR
    : { ...YEAR, status: pick<Status>(["joint", "single", "head"]), wages: dollars(0, 900_000, 1_000), long: dollars(0, 400_000, 1_000) };
  return planFor({ finish, limit: dollars(0, 100_000, 1_000), lastWages: whole(2026, 2031), pension: dollars(0, 200_000, 5_000) }, year);
}

const exported = (input: PlanInput, plan: Plan, about = "example", purchases: readonly { ticker: string; bought: number; shares: number; cost: number }[] = input.lots) => ({
  ...input,
  about,
  small: mode === "small",
  from: iso(input.from),
  lots: input.lots.map((l) => ({ ...l, bought: iso(l.bought) })),
  recent: input.recent.map((p) => ({ ...p, day: iso(p.day) })),
  // Every purchase by itself, before small ones are put together.
  purchases: purchases.map(({ ticker, bought, shares, cost }) => ({ ticker, bought: iso(bought), shares, cost })),
  plan: { ...plan, years: plan.years.map((y) => ({ ...y, on: iso(y.on), sold: y.sold.map(({ lot, ...s }) => ({ ...s, lot: lot.id })) })) },
});

const cases: ReturnType<typeof exported>[] = [];
let failed = 0;
if (mode === "library") {
  cases.push(exported(planFor(start.move), openingPlan));
  for (const shelf of Object.keys(library)) {
    const [finish, lastWages] = shelf.split(" ").map(Number);
    for (const limit of LIMITS) {
      const input = planFor({ finish, lastWages, limit, pension: PENSION });
      const plan = lookUp(library, input);
      if (!plan) throw new Error(`There is no plan for ${shelf} with a limit of ${limit / 100}`);
      cases.push(exported(input, plan));
    }
  }
} else {
  const highs = await loadHighs();
  const times: number[] = [];
  const solve = (input: PlanInput, about?: string, purchases?: Parameters<typeof exported>[3]) => {
    const started = performance.now();
    try {
      const { trades, within } = findPlan(highs, input);
      const took = performance.now() - started;
      times.push(took);
      if (took > 10_000) console.log(`${about}: ${Math.round(took / 1000)} seconds`);
      cases.push(exported(input, planFrom(input, trades, within), about, purchases));
    } catch (e) {
      failed++;
      console.log(`${about}: ${(e as Error).stack?.split("\n").slice(0, 3).join(" ")}`);
    }
  };
  if (!named) {
    cases.push(exported(planFor(start.move), openingPlan));
    for (let i = 0; i < count; i++) solve(settings());
  } else {
    const odd = mode === "odd" ? oddCases(true) : [];
    for (let i = 0; i < (odd.length || count); i++) {
      // Each has dice of its own, so that one of them can be made again without the others.
      const dice = generator(seed + i * 7_919);
      if (mode === "profits") {
        solve(planFor({ finish: dice.whole(2026, 2031), limit: dice.whole(0, 60) * 1_000_00, lastWages: dice.whole(2026, 2031), pension: PENSION }, anyProfits(dice)), `the example, number ${i} of seed ${seed}`);
        continue;
      }
      if (mode === "small") {
        solve(smallCase(dice), `small, number ${i} of seed ${seed}`);
        continue;
      }
      const { input, client, about } = odd[i] ?? (mode === "clients" ? sampleCase(seed + i, dice) : fileCase(anyFile(dice), dice));
      const shares = (n: number) => Math.round(n / 1000);
      solve(input, odd.length ? about : `${about}, number ${i} of seed ${seed}`, client.from === "example" ? undefined : client.lots.map((l) => ({ ...l, shares: shares(l.shares) })).filter((l) => l.shares > 0));
    }
  }
  if (times.length) console.log(`Solved ${times.length} plans, ${Math.round(times.reduce((a, b) => a + b) / times.length)} ms each, ${Math.round(Math.max(...times))} ms at most`);
}

const file = join(mkdtempSync(join(tmpdir(), "waterline-")), "plans.json");
writeFileSync(file, JSON.stringify({ prices: market.prices, cases }));
const bounds = mode === "library" ? [String(count)] : named && mode !== "odd" && mode !== "small" ? [String(bounded)] : [];
const { status } = spawnSync(process.env.PYTHON ?? "python3", [join(import.meta.dirname, "plans.py"), file, ...bounds], { stdio: "inherit" });
process.exitCode = failed ? 1 : (status ?? 1);
