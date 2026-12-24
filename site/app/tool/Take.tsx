import { useEffect, useState } from "react";

export const link = "font-semibold text-buoy underline decoration-2 underline-offset-[5px] hover:bg-blush";

const quoted = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

/** Takes a list of trades out of the page: as rows to paste into a spreadsheet, or as a file. */
export function Take({ rows, name }: { rows: readonly (readonly string[])[]; name: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 4000);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = () =>
    navigator.clipboard.writeText(rows.map((r) => r.join("\t")).join("\n")).then(
      () => setSaid("Copied. Paste it into a spreadsheet."),
      () => setSaid("This browser does not allow copying here."),
    );
  const save = () => {
    const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(quoted).join(",")).join("\r\n")], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <p className="flex flex-wrap gap-x-7 gap-y-2 text-small">
      <button type="button" className={link} onClick={copy}>
        Copy the trades
      </button>
      {/* Pages inside claude.ai may not save files. */}
      {!window.claude && (
        <button type="button" className={link} onClick={save}>
          Save as CSV
        </button>
      )}
      <span role="status" className="text-slate">
        {said}
      </span>
    </p>
  );
}
