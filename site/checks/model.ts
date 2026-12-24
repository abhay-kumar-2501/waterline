/**
 * `npm run check:model`: the same tax returns through Tax-Calculator, the open model of federal taxes that policy
 * researchers use (https://github.com/PSLmodels/Tax-Calculator). Nobody who wrote it knows this site. It works in
 * fractions of a cent, so every figure must lie within half a cent of ours.
 *
 * It needs a Python with that package: `pip install taxcalc`, and then PYTHON=/path/to/python npm run check:model.
 *
 *     node checks/model.ts [how many] [seed]
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { taxReturn, type Return, type Tax } from "../app/engine/tax.ts";
import { generator } from "../app/random.ts";
import { madeUp } from "./returns.ts";

const COUNT = Number(process.argv[2] ?? 60_000);
const { randomReturn } = madeUp(generator(Number(process.argv[3] ?? 20260930)));
const returns: Return[] = Array.from({ length: COUNT }, randomReturn);

const dir = mkdtempSync(join(tmpdir(), "waterline-"));
writeFileSync(join(dir, "returns.json"), JSON.stringify(returns));
execFileSync(process.env.PYTHON ?? "python3", [join(import.meta.dirname, "model.py"), join(dir, "returns.json"), join(dir, "results.json")], { stdio: "inherit" });
const theirs = JSON.parse(readFileSync(join(dir, "results.json"), "utf8")) as Record<string, number[]>;

const FIGURES = { income: "Income", taxable: "Taxable income", regular: "Tax by the regular rules", minimum: "Alternative minimum tax", surtax: "Tax on investment income", total: "Tax in all" } as const satisfies Partial<Record<keyof Tax, string>>;
const ours = returns.map(taxReturn);
let wrong = 0;
for (const [key, name] of Object.entries(FIGURES)) {
  const apart = ours.map((t, i) => Math.abs(t[key as keyof typeof FIGURES] - theirs[key][i]));
  const differ = apart.flatMap((d, i) => (d > 0.501 ? [i] : []));
  wrong += differ.length;
  console.log(`${name}: ${COUNT} compared, ${differ.length} differ, at most ${Math.max(...apart.map((d) => Math.round(d * 1000) / 1000)).toFixed(3)} cents apart`);
  for (const i of differ.slice(0, 3)) console.log("  ", JSON.stringify({ return: returns[i], ours: ours[i][key as keyof typeof FIGURES], theirs: theirs[key][i] }));
}
process.exitCode = wrong ? 1 : 0;
