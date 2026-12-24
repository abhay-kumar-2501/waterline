import type { ReactNode } from "react";

interface Column<T> {
  head: ReactNode;
  cell: (row: T) => ReactNode;
  /** Numbers line up on the right. */
  right?: boolean;
  /** Left out on narrow screens. */
  wide?: boolean;
  className?: string;
}

interface TableProps<T> {
  rows: readonly T[];
  columns: readonly Column<T>[];
  keyOf: (row: T) => string;
  foot?: ReactNode;
  /** The name of a table that is wider than its place. It scrolls sideways, and its first column stays in view. */
  scrolls?: string;
}

/** A plain table: hairlines, aligned numbers, nothing else. */
export function Table<T>({ rows, columns, keyOf, foot, scrolls }: TableProps<T>) {
  const lastOnPhones = columns.findLastIndex((c) => !c.wide);
  const place = (c: Column<T>, i: number) =>
    `${c.right ? "text-right tabular-nums" : "text-left"} ${c.wide ? "hidden sm:table-cell" : ""} ${i === lastOnPhones ? "pr-0 sm:pr-4" : "pr-4"} last:pr-0 ${c.className ?? ""}`;
  return (
    <div {...(scrolls && { role: "region", "aria-label": scrolls, tabIndex: 0 })} className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-small">
        <thead>
          <tr className="align-bottom text-tiny text-slate">
            {columns.map((c, i) => (
              <th key={i} scope="col" className={`border-b border-ink py-2 font-normal ${scrolls && !i ? "sticky left-0 bg-paper" : ""} ${place(c, i)}`}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={keyOf(row)}>
              {columns.map((c, i) => (
                <td key={i} className={`border-b border-line py-2.5 align-baseline ${c.right ? "whitespace-nowrap" : ""} ${scrolls && !i ? "sticky left-0 bg-paper" : ""} ${place(c, i)}`}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && <tfoot>{foot}</tfoot>}
      </table>
    </div>
  );
}
