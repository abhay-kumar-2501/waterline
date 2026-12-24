import { Children, isValidElement, useEffect, useRef, type ReactNode } from "react";
import { SECTIONS, whereToStart, type Place, type Section as SectionId } from "../router.ts";

/** Room at the sides, shared by everything that is not full width. */
export const frame = "mx-auto w-full max-w-page px-5 sm:px-8";

let arrived = false;
/** After following a link, moves the reader and their screen reader to the new heading. After going back, to where they were. */
export function useArrival<T extends HTMLElement>(title: string) {
  const heading = useRef<T>(null);
  useEffect(() => {
    document.title = title;
    if (!arrived) return void (arrived = true);
    heading.current?.focus({ preventScroll: true });
    return scrollDownTo(whereToStart());
  }, [title]);
  return heading;
}
/** A page is short until its pictures have been drawn, so this tries again for a moment. */
function scrollDownTo(y: number) {
  let frame = 0;
  let tries = 60;
  const go = () => {
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && tries--) frame = requestAnimationFrame(go);
  };
  go();
  return () => cancelAnimationFrame(frame);
}

export const Title = "max-w-[940px] text-balance text-display-phone font-[620] flared outline-none sm:text-display";
export const Lede = ({ children }: { children: ReactNode }) => (
  <div className="mt-6 max-w-measure space-y-4 text-lede-phone sm:text-lede">{children}</div>
);

export function Page({ id, title, lede, children }: { id: SectionId; title: ReactNode; lede: ReactNode; children: ReactNode }) {
  const here = SECTIONS.findIndex((s) => s.id === id);
  const next = SECTIONS[here + 1];
  const heading = useArrival<HTMLHeadingElement>(`${SECTIONS[here].name} | Waterline`);
  return (
    <article className={`${frame} pb-20 pt-10 sm:pb-28 sm:pt-16`}>
      <h1 ref={heading} tabIndex={-1} className={Title}>
        {title}
      </h1>
      <Lede>{lede}</Lede>
      {children}
      <Onward to={next?.id ?? "tool"} className="mt-20 sm:mt-28">
        {next?.name ?? "Now open your own file in the tool"}
      </Onward>
    </article>
  );
}

/** The way on at the foot of a page. */
export const Onward = ({ to, className = "mt-10", children }: { to: Place; className?: string; children: ReactNode }) => (
  <a href={`#${to}`} className={`group flex items-baseline justify-between gap-6 border-t-2 border-ink pt-5 ${className}`}>
    <span className="text-title-phone font-[620] flared group-hover:underline group-hover:decoration-2 group-hover:underline-offset-8 sm:text-title">{children}</span>
    <Arrow className="w-10 shrink-0 transition-transform group-hover:translate-x-1 motion-reduce:transition-none" />
  </a>
);

export const Arrow = ({ className = "" }: { className?: string }) => (
  <svg viewBox="0 0 40 16" className={className} aria-hidden>
    <path d="M0 8h37M30 1l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.4" />
  </svg>
);

/** Two columns on a wide screen: headings, words and controls on the left, and what belongs to them on the right. Both can shrink. */
export const columns = "grid grid-cols-1 gap-x-16 lg:grid-cols-[minmax(0,392px)_minmax(0,1fr)]";

/** A heading with its words beside it, and then anything that needs the full width. */
export const Section = ({ title, text, children }: { title: ReactNode; text?: ReactNode; children?: ReactNode }) => (
  <section className="mt-16 sm:mt-24">
    <div className={text ? `${columns} items-baseline gap-y-4` : ""}>
      <h2 className="max-w-[760px] text-balance text-title-phone font-[620] flared sm:text-title">{title}</h2>
      {text && <div className={words}>{text}</div>}
    </div>
    {children}
  </section>
);

const words = "max-w-measure space-y-4 text-body-phone sm:text-body";
/** Paragraphs. On a wide screen, `beside` lines them up with the words next to the heading. */
export const Prose = ({ children, beside, className = "" }: { children: ReactNode; beside?: boolean; className?: string }) => (
  <div className={`mt-4 ${words} ${beside ? "lg:ml-[456px]" : ""} ${className}`}>{children}</div>
);

/** Text in which no line ends in the middle of "30-day". */
export const Unbroken = ({ children }: { children: string }): ReactNode =>
  children.split(/(\d+-[a-z]+)/).map((part, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));

/** Short texts, each with the word it is about beside it, or above it on a phone. */
export const Terms = ({ items }: { items: readonly { about: string; text: string }[] }) => (
  <dl className="border-b border-line">
    {items.map(({ about, text }) => (
      <div key={about} className="grid gap-x-6 border-t border-line py-3 sm:grid-cols-[150px_minmax(0,1fr)]">
        <dt className="font-semibold">{about}</dt>
        <dd>
          <Unbroken>{text}</Unbroken>
        </dd>
      </div>
    ))}
  </dl>
);

/** A sentence with numbers the reader can change. */
export const Say = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <p className={`text-lede-phone !leading-[1.75] sm:text-lede ${className}`}>
    <Tied>{children}</Tied>
  </p>
);

/** Browsers may break a line between a control and the full stop after it, so the two are tied together. */
export function Tied({ children }: { children: ReactNode }): ReactNode {
  const parts = Children.toArray(children);
  const markAfter = (i: number) => (isValidElement(parts[i]) && typeof parts[i + 1] === "string" ? /^[.,:;]/.exec(parts[i + 1] as string)?.[0] : undefined);
  return parts.map((part, i) => {
    if (markAfter(i - 1)) return (part as string).slice(1);
    const mark = markAfter(i);
    return mark && isValidElement(part) ? (
      <span key={part.key} className="whitespace-nowrap">
        {part}
        {mark}
      </span>
    ) : (
      part
    );
  });
}

/** Keeps room for the longest versions of its words, so that what follows stays where it is when they change. */
export const Steady = ({ longest, children }: { longest: readonly ReactNode[]; children: ReactNode }) => (
  <div className="grid">
    {longest.map((words, i) => (
      <div key={i} aria-hidden className="invisible col-start-1 row-start-1">
        {words}
      </div>
    ))}
    <div className="col-start-1 row-start-1">{children}</div>
  </div>
);

/** Words and controls on the left, what they change on the right. */
export const Split = ({ children }: { children: ReactNode }) => <div className={`mt-8 ${columns} items-start gap-y-10`}>{children}</div>;
