/**
 * `npm run check:bonds`: how much of each bond fund's money is in the very same loans as its stand-in's, from the four
 * funds' own public reports. The Tax losses page says about half, in both pairs, and says how long the loans run.
 */
import { link, report, type Filing } from "../scripts/sec.ts";

const REPORTS = {
  SPAB: link("1064642", "0001410368-26-123683"),
  IUSB: link("1100663", "0002071691-26-023085"),
  SPTL: link("1064642", "0001410368-26-123662"),
  TLT: link("1100663", "0002071691-26-024225"),
};

function weights({ holdings }: Filing): Map<string, number> {
  const out = new Map<string, number>();
  for (const { id, weight } of holdings) if (id) out.set(id, (out.get(id) ?? 0) + weight);
  return out;
}
/** The smaller weight of every loan that both hold, added up. */
function shared(a: Filing, b: Filing): number {
  const other = weights(b);
  return [...weights(a)].reduce((s, [id, w]) => s + Math.min(w, other.get(id) ?? 0), 0);
}
/** The part of a fund lent for at least this many years after its report. */
function longer({ asOf, holdings }: Filing, years: number): number {
  const from = `${Number(asOf.slice(0, 4)) + years}${asOf.slice(4)}`;
  return holdings.reduce((s, h) => s + (h.matures && h.matures >= from ? h.weight : 0), 0);
}

const [spab, iusb, sptl, tlt] = await Promise.all(Object.values(REPORTS).map(report));
const percent = (n: number) => `${(100 * n).toFixed(1)}%`;
const facts: [what: string, value: number, holds: boolean][] = [
  [`SPAB (${spab.asOf}) and IUSB (${iusb.asOf}) in the same loans`, shared(spab, iusb), Math.abs(shared(spab, iusb) - 0.5) < 0.05],
  [`SPTL (${sptl.asOf}) and TLT (${tlt.asOf}) in the same loans`, shared(sptl, tlt), Math.abs(shared(sptl, tlt) - 0.5) < 0.05],
  ["SPTL lent for nearly ten years and longer", longer(sptl, 9), longer(sptl, 9) > 0.98],
  ["TLT lent for nearly twenty years and longer", longer(tlt, 19), longer(tlt, 19) > 0.98],
];
for (const [what, value, holds] of facts) console.log(`${holds ? "holds" : "FAILS"}  ${what}: ${percent(value)}`);
process.exitCode = facts.every(([, , holds]) => holds) ? 0 : 1;
