import { Popover, Slider } from "radix-ui";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { day, iso, type Day } from "../engine/dates.ts";
import { numberIn } from "../format.ts";

interface NumProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  /** Used by Page Up and Page Down. */
  bigStep?: number;
  format: (value: number) => string;
  /** What the number is, for the slider's heading and for screen readers. */
  label: string;
  /** Numbers typed by hand are in this many units: 100 for dollars kept as cents. */
  unit?: number;
  /** What can be typed into the box: a plain number, a date, or nothing. */
  typed?: "number" | "date" | false;
}

export const inlineControl =
  "cursor-pointer font-semibold text-buoy underline decoration-buoy decoration-2 underline-offset-[5px] rounded-[2px] hover:bg-blush";

/** A number inside a sentence. Drag it sideways, use the arrow keys, or tap it for a slider and an exact value. */
export function Num({ value, onChange, min, max, step, bigStep = step * 10, format, label, unit = 1, typed = "number" }: NumProps) {
  const [open, setOpen] = useState(false);
  const drag = useRef<{ x: number; from: number } | null>(null);
  const dragged = useRef(false);
  const thumb = useRef<HTMLSpanElement>(null);
  const within = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  const set = (next: number) => within(Math.round(next / step) * step);

  const press = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button) return;
    drag.current = { x: e.clientX, from: value };
    dragged.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const pixels = e.clientX - d.x;
    // A finger is never quite still while it taps.
    if (Math.abs(pixels) > (e.pointerType === "mouse" ? 3 : 8)) dragged.current = true;
    // Crossing 400 pixels covers the whole range. A long range starts slowly, so that small changes stay small.
    const share = Math.min(1, Math.abs(pixels) / 400);
    if (dragged.current) set(d.from + Math.sign(pixels) * ((max - min) / step > 100 ? share ** 1.8 : share) * (max - min));
  };
  const release = () => (drag.current = null);
  const keys: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: bigStep, PageDown: -bigStep };
  const key = (e: KeyboardEvent) => {
    dragged.current = false;
    if (e.key === "Home") onChange(min);
    else if (e.key === "End") onChange(max);
    else if (e.key in keys) set(value + keys[e.key]);
    else return;
    e.preventDefault();
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          role="slider"
          aria-label={label}
          aria-valuemin={min / unit}
          aria-valuemax={max / unit}
          aria-valuenow={value / unit}
          aria-valuetext={format(value)}
          aria-expanded={undefined}
          className={`${inlineControl} cursor-ew-resize touch-pan-y select-none whitespace-nowrap tabular-nums`}
          onPointerDown={press}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={key}
          onClick={(e) => dragged.current && e.preventDefault()}
        >
          {format(value)}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={label}
          sideOffset={10}
          collisionPadding={16}
          onOpenAutoFocus={(e) => {
            // On a touch screen the text box would bring up the keyboard, over the slider.
            if (!window.matchMedia("(pointer: coarse)").matches) return;
            e.preventDefault();
            thumb.current?.focus();
          }}
          className="z-40 w-[320px] max-w-[calc(100vw-32px)] rounded-md border border-line bg-paper p-5 shadow-float"
        >
          <label className="flex items-baseline justify-between gap-4 text-small">
            {label}
            {typed === "number" && <Typed value={value / unit} onCommit={(v) => within(Math.round(v * unit))} onDone={() => setOpen(false)} />}
            {typed === "date" && <TypedDate value={value} min={min} max={max} onChange={onChange} onDone={() => setOpen(false)} />}
            {!typed && <span className="font-semibold text-ink">{format(value)}</span>}
          </label>
          <Slider.Root className="relative mt-4 flex h-8 touch-none select-none items-center" min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v)}>
            <Slider.Track className="h-1 grow rounded-full bg-line">
              <Slider.Range className="absolute h-1 rounded-full bg-buoy" />
            </Slider.Track>
            <Slider.Thumb ref={thumb} aria-label={label} aria-valuetext={format(value)} className="block size-6 rounded-full border-2 border-paper bg-buoy shadow-float" />
          </Slider.Root>
          <div className="mt-1 flex justify-between text-tiny text-slate">
            <span>{format(min)}</span>
            <span>{format(max)}</span>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const box = "rounded-[3px] border border-line px-2 py-1 text-body-phone font-semibold tabular-nums text-ink sm:text-small";

/** The browser's own date box. While a date is half typed it has no value, and until it is within reach nothing changes. */
function TypedDate({ value, min, max, onChange, onDone }: { value: Day; min: Day; max: Day; onChange: (value: Day) => void; onDone: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="date"
      className={box}
      min={iso(min)}
      max={iso(max)}
      value={draft ?? iso(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        const typed = day(e.target.value);
        if (typed >= min && typed <= max) onChange(typed);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        onDone();
      }}
    />
  );
}

function Typed({ value, onCommit, onDone }: { value: number; onCommit: (value: number) => void; onDone: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const typed = numberIn(draft ?? "");
    if (typed !== null) onCommit(typed);
    setDraft(null);
  };
  return (
    <input
      inputMode="decimal"
      className={`w-28 text-right ${box}`}
      value={draft ?? value.toLocaleString("en-US")}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        commit();
        onDone();
      }}
    />
  );
}
