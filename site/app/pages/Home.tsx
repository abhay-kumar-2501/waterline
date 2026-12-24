import { capital, dollars, inWords, percent, times } from "../format.ts";
import { start } from "../choices.ts";
import { wealth } from "../data/example.ts";
import { atOnce, idle, largest, losers, openingPlan, today, usualRate } from "../engine/story.ts";
import type { Section as SectionId } from "../router.ts";
import { Opening } from "../scene/Opening.tsx";
import { Arrow, frame, Onward, Section } from "../ui/Page.tsx";

const FINDINGS: { id: SectionId; name: string; finding: string; why: string }[] = [
  {
    id: "tax-losses",
    name: "Tax losses",
    finding: `Selling ${inWords(losers.length)} losing purchases saves ${dollars(today.saved)} of this year's tax`,
    why: "A loss cancels the tax on a profit, and the money moves straight into a related fund. Some or all of the tax may only be postponed, and the page shows how much.",
  },
  {
    id: "idle-cash",
    name: "Idle cash",
    finding: `${dollars(idle.bills - idle.account)} of interest has slipped away since 2023`,
    why: `The brokerage pays almost nothing on uninvested money. Lent to the US government, it would have earned ${percent(usualRate, 1)} a year on average.`,
  },
  {
    id: "big-moves",
    name: "Big moves",
    finding: `Spreading the money out costs ${dollars(atOnce)} in tax today, or ${dollars(openingPlan.total)} if it takes until ${start.move.finish}`,
    why: "Too much of it sits in a few companies. Set the most tax to pay in a year, and see what to sell when, down to the share. The losses and the cash above are already part of the plan.",
  },
  {
    id: "inside-the-funds",
    name: "Inside the funds",
    finding: `${largest.name} turns up ${times(largest.ways)}, and it is ${percent(largest.total / wealth)} of everything`,
    why: `Once in shares, and ${times(largest.ways - 1)} inside funds, where it sits among many others. No statement adds that up. This page opens 29 funds, company by company.`,
  },
  {
    id: "privacy",
    name: "Privacy",
    finding: "Waterline was never told whose money this is",
    why: "It has no need to know. Watch it take the personal details out of a brokerage statement, and see how little is kept.",
  },
];

export function Home() {
  return (
    <>
      <Opening />
      <section className={`${frame} pb-24 pt-20 sm:pt-28`}>
        <h2 className="text-balance text-title-phone font-[620] flared sm:text-title">What Waterline found, page by page</h2>
        <ul className="mt-8">
          {FINDINGS.map((f) => (
            <li key={f.id} className="border-t border-line last:border-b">
              <a href={`#${f.id}`} className="group grid gap-x-10 gap-y-1.5 py-6 md:grid-cols-[130px_minmax(0,1.3fr)_minmax(0,1fr)_40px] md:items-baseline">
                <span className="flex items-center justify-between text-small text-slate">
                  {f.name}
                  <Arrow className="w-8 text-ink md:hidden" />
                </span>
                <span className="text-heading font-[620] flared group-hover:underline group-hover:decoration-2 group-hover:underline-offset-[6px]">{capital(f.finding)}</span>
                <span className="text-small text-slate md:text-ink">{f.why}</span>
                <Arrow className="hidden w-10 self-center transition-transform group-hover:translate-x-1 motion-reduce:transition-none md:block" />
              </a>
            </li>
          ))}
        </ul>
        <Section
          title="These pages explain. The tool does the work"
          text={
            <p>
              Open a brokerage file, or one of 150 sample clients. Decide which losses to take, where the cash should go and how to make a
              whole move over several years, then take the list of trades away.
            </p>
          }
        />
        <Onward to="tool">Open the tool</Onward>
      </section>
    </>
  );
}
