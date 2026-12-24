import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface TipProps {
  x: number;
  y: number;
  /** Which side of the point it goes on. "above" moves below when there is no room. */
  side?: "above" | "below" | "right";
  children: ReactNode;
}

/** A small label beside whatever the reader points at. It stays inside its parent, which must be positioned. */
export function Tip({ x, y, side = "above", children }: TipProps) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = box.current!;
    const [wide, high] = [el.offsetWidth, el.offsetHeight];
    const room = (el.offsetParent as HTMLElement).clientWidth;
    const wanted = side === "right" ? (x + 12 + wide > room ? x - wide - 40 : x + 12) : x - wide / 2;
    const top = side === "right" ? y : side === "below" || y - high - 12 < -56 ? y + 12 : y - high - 12;
    setAt({ left: Math.max(4, Math.min(wanted, room - wide - 4)), top });
  }, [x, y, side, children]);
  return (
    <div ref={box} role="status" style={at} className="pointer-events-none absolute z-20 w-max max-w-[min(310px,calc(100%-8px))] rounded-[4px] bg-ink px-3.5 py-2.5 text-small text-paper shadow-float">
      {children}
    </div>
  );
}

/** A name, then one fact per line. */
export const Facts = ({ name, lines }: { name: string; lines: readonly string[] }) => (
  <>
    <span className="block font-semibold">{name}</span>
    {lines.map((l) => (
      <span key={l} className="block">
        {l}
      </span>
    ))}
  </>
);
