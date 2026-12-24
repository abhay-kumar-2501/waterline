import { Select } from "radix-ui";
import { inlineControl } from "./Num.tsx";

interface ChoiceProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  label: string;
  /** `inside` is how a name is written in the middle of a sentence, when that is different. */
  options: readonly { value: T; name: string; inside?: string; detail?: string }[];
}

/** Kept in one piece, unless it is longer than a whole line. */
const look = `${inlineControl} inline-block max-w-full whitespace-normal text-left`;
const Chevron = () => (
  <svg viewBox="0 0 10 6" className="ml-1.5 inline h-1.5 w-2.5 align-middle" aria-hidden>
    <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);
/** Takes up the room of a `Choice` without being one. */
export const ChoiceShape = ({ name }: { name: string }) => (
  <span className={look}>
    {name}
    <Chevron />
  </span>
);

/** A word or phrase inside a sentence that opens a short list. */
export function Choice<T extends string>({ value, onChange, label, options }: ChoiceProps<T>) {
  const chosen = options.find((o) => o.value === value);
  return (
    <Select.Root value={value} onValueChange={(v) => onChange(v as T)}>
      <Select.Trigger aria-label={label} className={look}>
        <Select.Value>{chosen?.inside ?? chosen?.name}</Select.Value>
        <Chevron />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={8} collisionPadding={16} className="z-40 max-h-[min(420px,var(--radix-select-content-available-height))] overflow-hidden rounded-md border border-line bg-paper shadow-float">
          <Select.Viewport className="p-1.5">
            {options.map((o) => (
              <Select.Item key={o.value} value={o.value} textValue={o.name} className="cursor-pointer rounded-[3px] px-3 py-2 text-small outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold data-[state=checked]:text-buoy">
                <Select.ItemText className="flex items-baseline justify-between gap-8">
                  {o.name}
                  {o.detail && <span className="font-normal text-slate"> {o.detail}</span>}
                </Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
