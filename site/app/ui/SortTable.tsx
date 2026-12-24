import { createSortedRowModel, rowSortingFeature, tableFeatures, useTable, type ColumnDef, type RowData } from "@tanstack/react-table";
import { Fragment, useMemo, type ReactNode } from "react";

export interface SortColumn<T> {
  id: string;
  head: string;
  value: (row: T) => number | string;
  cell: (row: T) => ReactNode;
  right?: boolean;
  /** Starts with the lowest, like a date. Other columns on the right start with the highest. */
  rising?: boolean;
  /** Left out on narrow screens. */
  wide?: boolean;
}

interface SortTableProps<T> {
  rows: readonly T[];
  columns: readonly SortColumn<T>[];
  keyOf: (row: T) => string;
  /** What a row says about itself when it is opened. */
  detail: (row: T) => ReactNode;
  open: string | null;
  onOpen: (key: string | null) => void;
  /** Rows to show before the reader asks for the rest. */
  most: number;
}

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });

/** A table that sorts by any heading, with rows that open. */
export function SortTable<T extends RowData>({ rows, columns, keyOf, detail, open, onOpen, most }: SortTableProps<T>) {
  const data = useMemo(() => [...rows], [rows]);
  const defs = useMemo(
    () => columns.map((c): ColumnDef<typeof features, T> => ({ id: c.id, accessorFn: c.value, sortDescFirst: Boolean(c.right) && !c.rising })),
    [columns],
  );
  const table = useTable({ features, data, columns: defs, getRowId: keyOf, enableSortingRemoval: false });
  const place = (c: SortColumn<T>) => `${c.right ? "text-right tabular-nums" : "text-left"} ${c.wide ? "hidden sm:table-cell" : ""}`;
  return (
    <table className="w-full text-small">
      <thead>
        <tr className="border-b border-ink align-bottom text-tiny text-slate">
          {table.getHeaderGroups()[0].headers.map((h, i) => {
            const c = columns[i];
            const sorted = h.column.getIsSorted();
            return (
              <th key={h.id} scope="col" aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined} className={`py-2 pr-4 font-normal last:pr-2 ${place(c)}`}>
                <button type="button" onClick={h.column.getToggleSortingHandler()} className={`text-buoy underline decoration-1 underline-offset-4 hover:bg-blush ${sorted ? "font-semibold" : ""}`}>
                  {c.head}
                  {sorted && <span aria-hidden>{sorted === "asc" ? " ↑" : " ↓"}</span>}
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {table.getRowModel().rows.slice(0, most).map(({ id, original: row }) => (
          <Fragment key={id}>
            <tr id={id} onClick={() => onOpen(open === id ? null : id)} className={`cursor-pointer scroll-mt-24 border-line hover:bg-mist ${open === id ? "bg-mist" : "border-b"}`}>
              {columns.map((c, i) => (
                <td key={c.id} className={`py-2.5 pr-4 align-baseline last:pr-2 ${c.right ? "whitespace-nowrap" : ""} ${place(c)}`}>
                  {i ? (
                    c.cell(row)
                  ) : (
                    <button type="button" aria-expanded={open === id} className="inline-flex items-baseline gap-2.5 pl-2 text-left font-semibold">
                      <svg viewBox="0 0 8 10" className={`h-2.5 w-2 shrink-0 text-buoy transition-transform motion-reduce:transition-none ${open === id ? "rotate-90" : ""}`} aria-hidden>
                        <path d="M1.5 1l4.5 4-4.5 4" fill="none" stroke="currentColor" strokeWidth="1.8" />
                      </svg>
                      {c.cell(row)}
                    </button>
                  )}
                </td>
              ))}
            </tr>
            {open === id && (
              <tr className="border-b border-line bg-mist">
                <td colSpan={columns.length} className="px-3 pb-7 pt-1 sm:px-7">
                  {detail(row)}
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
