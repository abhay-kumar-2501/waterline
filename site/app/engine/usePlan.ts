import { useEffect, useState } from "react";
import { start } from "../choices.ts";
import { planFor } from "../data/family.ts";
import { lookUp, type Library } from "./library.ts";
import type { Plan, PlanInput } from "./plan.ts";
import { openingPlan } from "./story.ts";

type Reply = { id: number; plan?: Plan; error?: string };

let worker: Worker | undefined;
let last = 0;
function solve(input: PlanInput, done: (reply: Reply) => void): void {
  worker ??= new Worker(new URL("./planner.worker.ts", import.meta.url), { type: "module" });
  const id = ++last;
  worker.onmessage = ({ data }: MessageEvent<Reply>) => data.id === last && done(data);
  worker.onerror = () => done({ id, error: "The solver could not start in this browser." });
  worker.postMessage({ id, input });
}

const keyOf = ({ finish, limit, lastWages, pension, year }: PlanInput) => JSON.stringify([finish, limit, lastWages, pension, year]);
const opening = planFor(start.move);
const known = new Map<string, Plan>([[keyOf(opening), openingPlan]]);
let library: Library | undefined;

/** A plan that needs no waiting: one worked out before, or one from the library. */
function ready(input: PlanInput): Plan | undefined {
  const key = keyOf(input);
  const plan = known.get(key) ?? (library && lookUp(library, input));
  if (plan) known.set(key, plan);
  return plan;
}

/**
 * The best plan for the reader's choices, and what it was made for. For the family's own income it comes from the
 * library. For any other it is solved here, and the previous plan stays on show until that is done.
 */
export function usePlan(input: PlanInput) {
  const key = keyOf(input);
  const [shown, setShown] = useState({ input: opening, plan: openingPlan });
  const [failed, setFailed] = useState<{ key: string; error: string }>();
  const [, setLoaded] = useState(library !== undefined);
  const plan = ready(input);

  useEffect(() => {
    if (!library)
      void import("../data/plans.json").then((file) => {
        library = file.default;
        setLoaded(true);
      });
  }, []);

  useEffect(() => {
    if (plan) return setShown({ input, plan });
    let stale = false;
    // Wait for the reader to stop dragging before starting to solve.
    const timer = setTimeout(
      () =>
        solve(input, ({ plan, error }) => {
          if (plan) known.set(key, plan);
          if (stale) return;
          if (plan) setShown({ input, plan });
          else setFailed({ key, error: error ?? "No plan was found." });
        }),
      180,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, plan]);

  const error = failed?.key === key ? failed.error : undefined;
  return plan ? { input, plan, busy: false, error: undefined } : { ...shown, busy: !error, error };
}
