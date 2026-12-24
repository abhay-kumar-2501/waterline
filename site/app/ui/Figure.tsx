import { useState, type ReactNode } from "react";

interface FigureProps {
  title: string;
  /** How to read the picture. It always comes first, and gives way to the table with it. */
  note?: ReactNode;
  children: ReactNode;
  /** The same numbers as rows. */
  table?: ReactNode;
  /** Something to do to the picture, next to its title. */
  action?: { name: string; onClick: () => void };
}

const button = "shrink-0 text-small font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush";

export function Figure({ title, note, children, table, action }: FigureProps) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="min-w-0">
      <figcaption>
        <div className="flex flex-wrap items-baseline gap-x-7 gap-y-2">
          <span className="mr-auto text-heading font-[620] flared">{title}</span>
          {(action || table) && (
            <span className="flex flex-wrap gap-x-7 gap-y-2">
              {action && !asTable && (
                <button type="button" onClick={action.onClick} className={button}>
                  {action.name}
                </button>
              )}
              {table && (
                <button type="button" onClick={() => setAsTable(!asTable)} className={button}>
                  {asTable ? "See the chart" : "See the numbers"}
                </button>
              )}
            </span>
          )}
        </div>
        {note && !asTable && <p className="mt-1.5 max-w-measure text-small text-slate">{note}</p>}
      </figcaption>
      <div className="mt-5">{asTable ? table : children}</div>
    </figure>
  );
}
