import { mapValues } from "es-toolkit";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { prepareSolver } from "../engine/usePlan.ts";
import { dollars, shortDate } from "../format.ts";
import { prepare as prepareReader } from "../privacy/read-file.ts";
import { TOOL, type ToolPlace } from "../router.ts";
import { Mark } from "../ui/Header.tsx";
import { frame, useArrival } from "../ui/Page.tsx";
import { total } from "./client.ts";
import { priceDays, warnings } from "./reading.ts";
import { useDesk } from "./store.ts";

const FILES: Record<ToolPlace, () => Promise<{ default: React.ComponentType }>> = {
  tool: () => import("./Clients.tsx"),
  "tool-losses": () => import("./Losses.tsx"),
  "tool-cash": () => import("./Cash.tsx"),
  "tool-plan": () => import("./Plan.tsx"),
  "tool-funds": () => import("./Funds.tsx"),
};
const PAGES = mapValues(FILES, (file) => lazy(file));

/** Fetches every page of the tool, the solver and what reads a PDF, so that all of it works with the network switched off before a file is opened. */
function prepare(): void {
  prepareSolver();
  for (const load of [prepareReader, ...Object.values(FILES)]) load().catch(() => {});
}

/** The tool has a frame of its own: a dark bar with its pages, and the open client under it on every one of them. */
export default function Tool({ place }: { place: ToolPlace }) {
  const { client, reset } = useDesk();
  const Current = PAGES[place];
  const { how } = TOOL.find((t) => t.id === place)!;
  const header = useRef<HTMLElement>(null);
  useEffect(prepare, []);
  // Whatever the keyboard or a link brings into view stops below the part of the header that stays.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const read = () => (root.style.scrollPaddingTop = `${header.current!.offsetHeight + parseFloat(getComputedStyle(header.current!).top) + 16}px`);
    const watch = new ResizeObserver(read);
    watch.observe(header.current!);
    return () => {
      watch.disconnect();
      root.style.scrollPaddingTop = "";
    };
  }, []);
  return (
    <>
      {/* On a small screen the row with the name scrolls away, and the pages and the client stay. */}
      <header ref={header} className="sticky -top-14 z-30 md:top-0">
        <div className="bg-abyss text-paper">
          <div className={`${frame} flex flex-wrap items-center gap-x-9 md:h-16 md:flex-nowrap`}>
            <a href="#tool" className="flex h-14 items-center gap-2.5 text-heading font-[680] flared md:h-auto">
              <Mark /> Waterline
            </a>
            <a href={`#${how}`} className="ml-auto text-small text-shoal underline decoration-1 underline-offset-[5px] hover:text-paper md:order-last">
              How it works
            </a>
            <nav aria-label="Tool" className="-mx-1 flex w-full justify-between text-small sm:justify-start sm:gap-7 md:w-auto">
              {TOOL.map((t) => (
                <a key={t.id} href={`#${t.id}`} aria-current={place === t.id ? "page" : undefined} className="border-b-[3px] border-transparent px-1 pb-2 pt-1 text-shoal hover:text-paper aria-[current=page]:border-sand aria-[current=page]:font-semibold aria-[current=page]:text-paper md:py-[17px]">
                  {t.name}
                </a>
              ))}
            </nav>
          </div>
        </div>
        <div className="border-b border-line bg-mist">
          <div className={`${frame} flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2 text-small sm:gap-x-5`}>
            <span className="font-semibold">{client.name}</span>
            <span className="hidden tabular-nums text-slate sm:inline">
              {dollars(total(client))} in all accounts, at prices from {priceDays(client, shortDate)}
            </span>
            <span className="ml-auto flex gap-x-4 sm:gap-x-5">
              {reset && (
                <button type="button" onClick={reset} className="font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush">
                  Undo<span className="max-sm:sr-only"> changes</span>
                </button>
              )}
              {place !== "tool" && (
                <a href="#tool" className="font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush">
                  Switch<span className="max-sm:sr-only"> client</span>
                </a>
              )}
            </span>
          </div>
        </div>
      </header>
      <main className="min-h-[80vh] text-pretty">
        <Suspense fallback={null}>
          <Current key={client.id} />
        </Suspense>
      </main>
    </>
  );
}

/** One page of the tool: its name, its answer in a line, what makes the answer uncertain unless the page says it in its `notes`, and then the work. */
export function Bench({ place, answer, notes = "", children }: { place: ToolPlace; answer: ReactNode; notes?: string; children: ReactNode }) {
  const { name } = TOOL.find((t) => t.id === place)!;
  const heading = useArrival<HTMLHeadingElement>(`${name} | Waterline tool`);
  const { client } = useDesk();
  return (
    <article className={`${frame} pb-24 pt-8 sm:pt-10`}>
      <h1 ref={heading} tabIndex={-1} className="max-w-[900px] text-balance text-title-phone font-[620] flared outline-none sm:text-title">
        {answer}
      </h1>
      {/* The page about the client shows them itself. */}
      {place !== "tool" &&
        warnings(client)
          .filter((text) => !notes.includes(text))
          .map((text) => (
            <p key={text} className="mt-4 max-w-measure text-small">
              {text}
            </p>
          ))}
      {children}
    </article>
  );
}

/** What can be changed on the left, what comes of it on the right. */
export const Work = ({ fields, children }: { fields: ReactNode; children: ReactNode }) => (
  <div className="mt-8 grid grid-cols-1 items-start gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,350px)_minmax(0,1fr)]">
    <div className="gap-x-14 gap-y-9 sm:max-lg:grid sm:max-lg:grid-cols-2 sm:max-lg:items-start sm:max-lg:[&>*]:!mt-0">{fields}</div>
    <div className="min-w-0 space-y-12">{children}</div>
  </div>
);

/** A heading over something that takes the full width. */
export const Part = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => (
  <section className="mt-14">
    <h2 className="text-heading font-[620] flared">{title}</h2>
    {note && <p className="mt-1.5 max-w-measure text-small text-slate">{note}</p>}
    <div className="mt-4">{children}</div>
  </section>
);
