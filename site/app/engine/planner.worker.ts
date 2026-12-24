/** Runs the solver away from the page, so nothing freezes while it thinks. */
import loadHighs from "highs";
import wasm from "highs/runtime?url";
import { findPlan, planFrom, type PlanInput } from "./plan.ts";

const solver = loadHighs({ locateFile: () => new URL(wasm, self.location.href).href });

self.onmessage = async ({ data: { id, input } }: MessageEvent<{ id: number; input: PlanInput }>) => {
  try {
    const { trades, within } = findPlan(await solver, input);
    self.postMessage({ id, plan: planFrom(input, trades, within) });
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
