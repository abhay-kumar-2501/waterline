import { useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";

/**
 * Lets a reader point at, tap or arrow through the parts of a chart.
 * `at` turns a position inside the element into a part's number, or null for empty space.
 */
export function usePick(count: number, at: (x: number, y: number) => number | null) {
  const [picked, setPicked] = useState<number | null>(null);
  const point = (e: PointerEvent<HTMLElement | SVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setPicked(at(e.clientX - box.left, e.clientY - box.top));
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === "Escape") return setPicked(null);
    if (!step || !count) return;
    e.preventDefault();
    setPicked((p) => (p === null ? (step > 0 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, p + step))));
  };
  return {
    picked: picked !== null && picked < count ? picked : null,
    props: {
      tabIndex: 0,
      onPointerMove: point,
      onPointerDown: point,
      onPointerLeave: (e: PointerEvent) => e.pointerType === "mouse" && setPicked(null),
      onKeyDown: key,
      // A slider inside the chart can lose the focus too, and that changes nothing here.
      onBlur: (e: FocusEvent) => e.target === e.currentTarget && setPicked(null),
    },
  };
}
