import loadHighs from "highs";
import { households } from "../app/data/samples.ts";
import { fromSample, planInput, startFor } from "../app/tool/client.ts";
import { findPlan, planFrom, allAtOnce } from "../app/engine/plan.ts";
import { WASH_DAYS } from "../app/engine/dates.ts";
import { groupOf } from "../app/engine/same.ts";
import { reasons, whyWait, medicare, heaviest, inShares } from "../app/engine/reasons.ts";
import { stages } from "../app/engine/stages.ts";
const highs = await loadHighs();
const [a, b] = process.argv.slice(2).map(Number);
const times: number[] = [];
for (const [i, h] of households().entries()) {
  if (b ? i % b !== a : i !== a) continue;
  const c = fromSample(h, i); const w = startFor(c);
  const input = planInput(c, w);
  const t = performance.now();
  try {
    const { trades, within } = findPlan(highs, input);
    const plan = planFrom(input, trades, within);
    const ms = performance.now() - t; times.push(ms);
    const bad: string[] = [];
    const bought = [...input.recent, ...plan.years.flatMap((y) => [...y.bought, ...y.retirement.bought].map((x) => ({ ...x, day: y.on })))];
    for (const y of plan.years) {
      if (y.added > input.limit) bad.push(`over ${y.added} ${input.limit}`);
      if (y.holdings.CASH < input.reserve) bad.push("cash");
      for (const s of y.sold.filter((x) => x.gain < 0)) if (bought.some((x) => groupOf(x.ticker) === groupOf(s.ticker) && Math.abs(x.day - y.on) <= WASH_DAYS)) bad.push(`wash ${s.ticker}`);
      if (Object.values(y.holdings).some((v) => v < 0)) bad.push("negative");
    }
    stages(input, plan); plan.years.forEach((_, k) => { reasons(input, plan, k); inShares(input, plan, k); }); whyWait(input); medicare(input, plan); heaviest(input, plan);
    if (bad.length || ms > 6000) console.log(i, h.code, input.lots.length, Math.round(ms), `once ${allAtOnce(input) / 100} plan ${plan.total / 100} placed ${plan.years.map((y) => y.placed.toFixed(3))}`, bad.join("; "));
  } catch (e) { console.log(i, h.code, "FAILED", (e as Error).message, (e as Error).stack?.split("\n")[1]); }
}
times.sort((x, y) => x - y);
console.log("done", times.length, Math.round(times[times.length >> 1]), Math.round(times.at(-1)!));
