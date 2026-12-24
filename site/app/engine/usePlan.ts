import { isEqual } from "es-toolkit";
import { useEffect, useState } from "react";
import { start } from "../choices.ts";
import { planFor } from "../data/example.ts";
import { lookUp, type Library } from "./library.ts";
import type { Plan, PlanInput } from "./plan.ts";
import { openingPlan } from "./story.ts";

/** What findPlan answers when nothing keeps every promise. Any other error means that the solver did not work. */
export const NO_PLAN = "No plan was found.";

type Reply = { id: number; plan?: Plan; error?: string };

let worker: Worker | undefined;
let last = 0;
let working = false;
function wake(): Worker {
  if (worker) return worker;
  const fresh = new Worker(new URL("./planner.worker.ts", import.meta.url), { type: "module" });
  // One that could not load is not kept, so the next question starts another.
  fresh.onerror = () => worker === fresh && drop();
  return (worker = fresh);
}
function drop(): void {
  worker?.terminate();
  worker = undefined;
}
/** The library of plans, once it is there. Without a connection it never comes, and everything is solved here. */
const fetchLibrary = () =>
  import("../data/plans.json").then(
    (file) => void (library = file.default),
    () => {},
  );
/** Fetches the solver ahead of time, so that a plan can be made with the network switched off. */
export function prepareSolver(): void {
  wake();
  void fetchLibrary();
}
/** Solves away from the page. A question that nobody waits for any more is dropped, so the next one starts at once. */
function solve(input: PlanInput, done: (reply: Reply) => void): void {
  if (working) drop();
  const solver = wake();
  working = true;
  const id = ++last;
  const finish = (reply: Reply) => {
    if (reply.id !== last) return;
    working = false;
    // After any other error the solver itself may be broken.
    if (reply.error && reply.error !== NO_PLAN) drop();
    done(reply);
  };
  solver.onmessage = ({ data }: MessageEvent<Reply>) => finish(data);
  solver.onerror = () => finish({ id, error: "The solver could not start in this browser." });
  solver.postMessage({ id, input });
}

const keyOf = (input: PlanInput) => JSON.stringify(input);
const opening = planFor(start.move);
const known = new Map<string, Plan>([[keyOf(opening), openingPlan]]);
let library: Library | undefined;

/** The library only knows the example portfolio with its own goal. */
const isExample = ({ finish, limit, lastWages, pension, year, ...rest }: PlanInput) => isEqual({ ...rest, finish, limit, lastWages, pension, year }, planFor({ finish, limit, lastWages, pension }, year));

/** A plan that needs no waiting: one worked out before, or one from the library. */
function ready(input: PlanInput, key: string): Plan | undefined {
  const plan = known.get(key) ?? (library && isExample(input) ? lookUp(library, input) : undefined);
  if (plan) known.set(key, plan);
  return plan;
}

interface Shown {
  input: PlanInput;
  plan: Plan;
}
interface Solving {
  busy: boolean;
  error?: string;
}

/**
 * The best plan for some choices, and what it was made for. For the example's own income it comes from the library. For
 * anything else it is solved here, and the previous plan for the same portfolio stays on show until that is done.
 */
export function usePlan(input: PlanInput): Partial<Shown> & Solving {
  const key = keyOf(input);
  const [shown, setShown] = useState<Shown>();
  const [failed, setFailed] = useState<{ key: string; error: string }>();
  const [loaded, setLoaded] = useState(library !== undefined);
  const plan = ready(input, key);

  useEffect(() => {
    if (!library)
      void fetchLibrary().then(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (plan) return setShown({ input, plan });
    // The library may have the answer in a moment.
    if (!loaded && isExample(input)) return;
    let stale = false;
    // Wait for the reader to stop dragging before starting to solve.
    const timer = setTimeout(
      () =>
        solve(input, ({ plan, error }) => {
          if (plan) known.set(key, plan);
          if (stale) return;
          if (plan) setShown({ input, plan });
          else setFailed({ key, error: error ?? NO_PLAN });
        }),
      180,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, plan, loaded]);

  if (plan) return { input, plan, busy: false };
  const error = failed?.key === key ? failed.error : undefined;
  return { ...(shown && isEqual(shown.input.lots, input.lots) ? shown : {}), busy: !error, error };
}

/** The same for the website, which opens with a plan that was solved when the site was built. */
export function useExamplePlan(input: PlanInput): Shown & Solving {
  return { input: opening, plan: openingPlan, ...usePlan(input) };
}
