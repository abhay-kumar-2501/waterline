/**
 * `npm run check:plans`: has plans.py replay plans and find its own bound for them with another solver. The plan the site
 * opens with is always the first one.
 *
 *     node checks/plans.ts [how many] [seed]      plans for random settings, solved now
 *     node checks/plans.ts library [how many]     every plan in the library, and a bound for some of them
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

const { whole, pick, chance } = generator(Number(process.argv[3] ?? 20260930));
const dollars = (from: number, to: number, step: number) => whole(from / step, to / step) * step * 100;

/** Any position the reader could put the controls in. */
function settings(): PlanInput {
  const finish = whole(2026, 2031);
  const year = chance(0.4)
    ? YEAR
    : { ...YEAR, status: pick<Status>(["joint", "single", "head"]), wages: dollars(0, 900_000, 1_000), long: dollars(0, 400_000, 1_000) };
  return planFor({ finish, limit: dollars(0, 100_000, 1_000), lastWages: whole(2026, 2031), pension: dollars(0, 200_000, 5_000) }, year);
}

const exported = (input: PlanInput, plan: Plan) => ({
  ...input,
  from: iso(input.from),
  lots: input.lots.map((l) => ({ ...l, bought: iso(l.bought) })),
  recent: input.recent.map((p) => ({ ...p, day: iso(p.day) })),
  plan: { ...plan, years: plan.years.map((y) => ({ ...y, on: iso(y.on), sold: y.sold.map(({ lot, ...s }) => ({ ...s, lot: lot.id })) })) },
});

const cases = [exported(planFor(start.move), openingPlan)];
const stored = process.argv[2] === "library";
if (stored) {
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
  for (let i = 0; i < Number(process.argv[2] ?? 24); i++) {
    const input = settings();
    const started = performance.now();
    const { trades, within } = findPlan(highs, input);
    times.push(performance.now() - started);
    cases.push(exported(input, planFrom(input, trades, within)));
  }
  if (times.length) console.log(`Solved ${times.length} plans, ${Math.round(times.reduce((a, b) => a + b) / times.length)} ms each, ${Math.round(Math.max(...times))} ms at most`);
}

const file = join(mkdtempSync(join(tmpdir(), "waterline-")), "plans.json");
writeFileSync(file, JSON.stringify({ prices: market.prices, cases }));
const bounds = stored ? [process.argv[3] ?? "40"] : [];
process.exitCode = spawnSync(process.env.PYTHON ?? "python3", [join(import.meta.dirname, "plans.py"), file, ...bounds], { stdio: "inherit" }).status ?? 1;
