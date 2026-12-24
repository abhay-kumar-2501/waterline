/** Works out ahead of time what the first pages quote: the plan the site opens with, and the largest company in the example's funds. `npm run plan`. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import loadHighs from "highs";
import { start } from "../app/choices.ts";
import { HOLDINGS, planFor } from "../app/data/example.ts";
import { companyName, lookThrough } from "../app/engine/funds.ts";
import { findPlan, pack, planFrom } from "../app/engine/plan.ts";

const save = (name: string, value: unknown) => writeFileSync(join(import.meta.dirname, "..", "app", "data", name), JSON.stringify(value));

const input = planFor(start.move);
const { trades, within } = findPlan(await loadHighs(), input);
save("plan.json", [within, ...pack(trades)]);
const [{ company, total, through }] = lookThrough(HOLDINGS);
save("largest.json", { name: companyName(company), total, ways: through.length });
console.log(`Tax added ${planFrom(input, trades, within).total / 100}, within $${Math.round(within / 100)} of the best possible`);
