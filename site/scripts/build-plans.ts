/**
 * Solves the plan for every finish, limit and last year with wages on the big moves page, so that it changes as fast as
 * a reader can drag. Only share counts are kept, and the page works out every dollar from them. `npm run plans`, about
 * half an hour.
 */
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import loadHighs from "highs";
import { PENSION, planFor } from "../app/data/example.ts";
import { FIRST, LAST, LIMITS, shelf } from "../app/engine/library.ts";
import { findPlan, pack, type Move } from "../app/engine/plan.ts";

if (isMainThread) {
  const jobs: Move[] = [];
  for (let finish = FIRST; finish <= LAST; finish++) {
    for (let lastWages = FIRST; lastWages <= finish; lastWages++) for (const limit of LIMITS) jobs.push({ finish, lastWages, limit, pension: PENSION });
  }
  const plans: Record<string, number[][]> = {};
  const started = performance.now();
  let given = 0;
  let done = 0;
  const solveSome = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url));
      const next = () => worker.postMessage(jobs[given++]);
      worker.on("error", reject);
      worker.on("message", ({ move, packed }: { move: Move; packed: number[] }) => {
        (plans[shelf(move)] ??= [])[LIMITS.indexOf(move.limit)] = packed;
        done++;
        if (done % 100 === 0) console.log(`${done} of ${jobs.length} plans, ${Math.round((performance.now() - started) / 1000)} s`);
        if (given < jobs.length) next();
        else resolve(worker.terminate());
      });
      next();
    });
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, solveSome));
  const text = JSON.stringify(Object.fromEntries(Object.entries(plans).sort()));
  writeFileSync(join(import.meta.dirname, "..", "app", "data", "plans.json"), text);
  console.log(`${done} plans, ${Math.round(text.length / 1024)} KB`);
} else {
  const highs = await loadHighs();
  parentPort!.on("message", (move: Move) => {
    const { trades, within } = findPlan(highs, planFor(move));
    parentPort!.postMessage({ move, packed: [within, ...pack(trades)] });
  });
}
