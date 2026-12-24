import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { Fitted } from "./Fitted.tsx";

interface FinderProps {
  /** Everything that can be found. The position in the list is what gets picked. */
  names: readonly string[];
  /** Other words each one goes by, separated by spaces. They only count when they are typed in full. */
  also: (index: number) => string;
  /** A few words that tell two equal names apart. */
  detail: (index: number) => string;
  value: number;
  onChange: (index: number) => void;
  label: string;
}

/** A word in a sentence that you can type over, with suggestions from a long list. */
export function Finder({ names, also, detail, value, onChange, label }: FinderProps) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const lower = useMemo(() => names.map((n) => n.toLowerCase()), [names]);
  const found = useMemo(() => {
    const q = typed?.trim().toLowerCase();
    if (!q) return [];
    const exact: number[] = [];
    const starts: number[] = [];
    const contains: number[] = [];
    for (let i = 0; i < lower.length; i++) {
      if (also(i).toLowerCase().split(" ").includes(q)) exact.push(i);
      else if (lower[i].startsWith(q)) starts.push(i);
      else if (lower[i].includes(q)) contains.push(i);
    }
    return [...exact, ...starts, ...contains].slice(0, 8);
  }, [typed, lower, also]);

  const pick = (i: number) => {
    onChange(i);
    setTyped(null);
    setAt(0);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") setAt(Math.min(found.length - 1, at + 1));
    else if (e.key === "ArrowUp") setAt(Math.max(0, at - 1));
    else if (e.key === "Enter" && found.length) {
      pick(found[at]);
      e.currentTarget.blur();
    } else if (e.key === "Escape") setTyped(null);
    else return;
    e.preventDefault();
  };
  const shown = typed ?? names[value];
  return (
    <span className="relative inline-block">
      <Fitted
        role="combobox"
        aria-label={label}
        aria-expanded={found.length > 0}
        aria-controls={id}
        aria-activedescendant={found.length ? `${id}-${at}` : undefined}
        value={shown}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setTyped(e.target.value);
          setAt(0);
        }}
        onBlur={() => setTyped(null)}
        onKeyDown={key}
      />
      {typed !== null && typed.trim() !== "" && (
        <span id={id} role="listbox" aria-label={label} className="absolute block left-0 top-full z-40 mt-2 w-[320px] max-w-[86vw] rounded-md border border-line bg-paper p-1.5 text-small leading-[22px] shadow-float">
          {found.map((i, n) => (
            <span
              key={i}
              id={`${id}-${n}`}
              role="option"
              aria-selected={n === at}
              onPointerDown={(e) => {
                e.preventDefault();
                pick(i);
              }}
              onPointerEnter={() => setAt(n)}
              className={`flex cursor-pointer items-baseline justify-between gap-6 rounded-[3px] px-3 py-2 ${n === at ? "bg-mist" : ""}`}
            >
              <span>
                {names[i]} <span className="text-slate">{also(i)}</span>
              </span>{" "}
              <span className="shrink-0 text-slate">{detail(i)}</span>
            </span>
          ))}
          {!found.length && <span className="block px-3 py-2 text-slate">None of the funds holds a company by that name.</span>}
        </span>
      )}
    </span>
  );
}
