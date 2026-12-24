import { isEqual, pick } from "es-toolkit";
import { choose, useChoices, type Choices } from "../choices.ts";

/** Puts the example's own numbers back. It keeps its room when there is nothing to put back, so that nothing jumps. */
export function Reset({ to }: { to: Partial<Choices> }) {
  const now = pick(useChoices(), Object.keys(to) as (keyof Choices)[]);
  return (
    <button
      type="button"
      onClick={() => choose(to)}
      className={`whitespace-nowrap text-small font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush ${isEqual(now, to) ? "invisible" : ""}`}
    >
      Back to the example's numbers
    </button>
  );
}
