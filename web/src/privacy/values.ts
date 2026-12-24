/** Cell parsers. Each returns null for a blank or unreadable cell, never a guess. */

export function parseNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  let s = raw.replace(/[$\s,]/g, "").replace(/\u2212/g, "-");
  if (!s || /^(-+|n\/?a|incomplete|not?tracked|unknown)$/i.test(s)) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) (sign = -1), (s = s.slice(1, -1));
  const percent = s.endsWith("%");
  if (percent) s = s.slice(0, -1);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return (sign * Number(s)) / (percent ? 100 : 1);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** ISO date, from US numeric, ISO or month-name forms. */
export function parseDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/.exec(s);
  if (m) return iso(fullYear(+m[3]), +m[1], +m[2]);
  m = /^([a-z]{3})[a-z]*[\s.-]+(\d{1,2})[,\s-]+(\d{4})/i.exec(s);
  if (m) return iso(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s-](\d{4})/i.exec(s);
  if (m) return iso(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return null;
}

const fullYear = (y: number) => (y >= 100 ? y : y > 69 ? 1900 + y : 2000 + y);

function iso(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

export function validCusip(code: string): boolean {
  if (!/^[0-9A-Z*@#]{8}[0-9]$/.test(code)) return false;
  let total = 0;
  for (let i = 0; i < 8; i++) {
    const ch = code[i];
    let v = /\d/.test(ch) ? +ch : ({ "*": 36, "@": 37, "#": 38 }[ch] ?? ch.charCodeAt(0) - 55);
    if (i % 2) v *= 2;
    total += Math.floor(v / 10) + (v % 10);
  }
  return (10 - (total % 10)) % 10 === +code[8];
}

const TICKER = /^[A-Z]{1,5}(-[A-Z]{1,2})?$/;

/** A ticker (Yahoo spelling) or a CUSIP with a valid check digit; otherwise null. */
export function parseSymbol(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase().replace(/\*+$/, "").replace(/[./]/g, "-");
  return TICKER.test(s) || validCusip(s) ? s : null;
}
