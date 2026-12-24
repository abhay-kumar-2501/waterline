import { Dialog } from "radix-ui";
import { useState } from "react";
import { mark } from "../design.ts";
import { SECTIONS, type Place } from "../router.ts";
import { Arrow } from "./Page.tsx";

const middle = mark.box / 2;
export const Mark = ({ className = "size-7" }: { className?: string }) => (
  <svg viewBox={`0 0 ${mark.box} ${mark.box}`} className={className} fill="none" stroke="currentColor" strokeWidth={mark.thick} aria-hidden>
    <circle cx={middle} cy={middle} r={mark.radius} />
    <path d={`M1 ${middle}h${mark.box - 2}`} />
  </svg>
);

export function Header({ place }: { place: Place }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-30 bg-paper">
      <div className="mx-auto flex h-16 max-w-page items-center justify-between px-5 sm:px-8">
        <a href="#home" className="flex items-center gap-2.5 text-heading font-[680] flared">
          <Mark /> Waterline
        </a>
        <nav aria-label="Sections" className="hidden gap-7 text-small md:flex md:max-lg:gap-5">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} aria-current={place === s.id ? "page" : undefined} className="border-b-2 border-transparent py-1 text-slate hover:text-ink aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink">
              {s.name}
            </a>
          ))}
        </nav>
        <a href="#tool" className="ml-auto mr-5 whitespace-nowrap text-small font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush max-[359px]:mr-3 md:ml-0 md:mr-0 md:pb-0.5">
          Open <span className="max-[359px]:hidden">the </span>tool
        </a>
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger className="-mr-2 px-2 py-2 text-small font-semibold md:hidden">Menu</Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 overflow-auto bg-abyss px-5 pb-10 text-paper">
              <div className="flex h-16 items-center justify-between">
                <Dialog.Title className="flex items-center gap-2.5 text-heading font-[680] flared">
                  <Mark /> Waterline
                </Dialog.Title>
                <Dialog.Close className="-mr-2 px-2 py-2 text-small font-semibold">Close</Dialog.Close>
              </div>
              <nav aria-label="Sections" className="mt-6 flex flex-col">
                {[{ id: "home", name: "Overview" }, ...SECTIONS].map((s) => (
                  <a key={s.id} href={`#${s.id}`} onClick={() => setOpen(false)} aria-current={place === s.id ? "page" : undefined} className="border-t border-paper/20 py-4 text-title-phone font-[620] flared aria-[current=page]:text-sand">
                    {s.name}
                  </a>
                ))}
              </nav>
              <a href="#tool" onClick={() => setOpen(false)} className="mt-6 flex items-center justify-between border-t-2 border-paper pt-6 text-title-phone font-[620] flared underline decoration-2 underline-offset-8">
                Open the tool <Arrow className="w-10 shrink-0" />
              </a>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </header>
  );
}
