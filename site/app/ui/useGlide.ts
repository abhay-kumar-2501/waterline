import { useEffect, useRef, useState } from "react";
import { usePrefersStill } from "./useMedia.ts";

/** Numbers that slide to their new values instead of jumping, so the eye can follow what changed. */
export function useGlide(target: readonly number[], milliseconds = 450): readonly number[] {
  const still = usePrefersStill();
  const [now, setNow] = useState(target);
  const shown = useRef(target);
  const key = target.join();
  useEffect(() => {
    const from = shown.current;
    const show = (values: readonly number[]) => setNow((shown.current = values));
    if (still || from.length !== target.length) return show(target);
    const started = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const done = Math.min(1, Math.max(0, (t - started) / milliseconds));
      const eased = 1 - (1 - done) ** 3;
      show(done === 1 ? target : target.map((v, i) => from[i] + (v - from[i]) * eased));
      if (done < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [key, still]);
  return now.length === target.length ? now : target;
}
