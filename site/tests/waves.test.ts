import { range } from "es-toolkit";
import { describe, expect, it } from "vitest";
import { crests, heightAt, outline, reachOf, rows } from "../app/scene/waves.ts";

describe("the waves behind the blocks", () => {
  const places = range(0, 3000, 7);
  const times = range(0, 600, 13);
  it.each([320, 390, 1240, 2560])("stay between what was paid and the horizon, %s pixels wide", (width) => {
    const reach = reachOf(width);
    for (const row of rows(reach)) {
      const heights = times.flatMap((t) => places.map((x) => heightAt(row, x, t)));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...heights)).toBeLessThanOrEqual(reach + 1e-9);
    }
    // Each row lies further back than the one before it.
    const lows = rows(reach).map((r) => r.low);
    expect(lows).toEqual(lows.toSorted((a, b) => a - b));
  });
  it("are the same on the graphics card as in the flat version", () => {
    // The shader's functions are close enough to JavaScript to run here.
    const code = crests.replace(/float (\w+)\(float (\w+)\)/g, "function $1($2)").replace(/float h =/g, "const h =");
    const inShader = new Function("reach", "time", "x", `const { sin, sqrt } = Math; ${code}; return [${rows(1).map((_, i) => `crest${i}(x)`)}];`) as (...at: number[]) => number[];
    for (const x of [0, 131, 977]) for (const t of [0, 4.2]) rows(66).forEach((row, i) => expect(inShader(66, t, x)[i]).toBeCloseTo(heightAt(row, x, t), 2));
  });
  it("cover the whole width", () => {
    const xs = outline(rows(66)[0], 1003).split("L").map((p) => Number(p.split(" ")[0]));
    expect([xs[0] <= 0, xs.at(-1)! >= 1003]).toEqual([true, true]);
  });
});
