import type { ComponentProps } from "react";

/** A text box exactly as wide as what is typed in it, so that it sits in a sentence like a word. */
export function Fitted({ value, ...props }: ComponentProps<"input"> & { value: string }) {
  return (
    <span className="-mr-0.5 inline-grid max-w-full overflow-hidden align-bottom">
      <span aria-hidden className="invisible col-start-1 row-start-1 min-w-[3ch] whitespace-pre pr-0.5 font-semibold">
        {value}
      </span>
      <input
        {...props}
        value={value}
        size={1}
        autoComplete="off"
        spellCheck={false}
        className="col-start-1 row-start-1 w-full min-w-0 rounded-[2px] bg-transparent p-0 font-semibold text-buoy underline decoration-buoy decoration-2 underline-offset-[5px] hover:bg-blush"
      />
    </span>
  );
}
