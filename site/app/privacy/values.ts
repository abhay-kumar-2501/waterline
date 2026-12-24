/** Reads single cells. Each function returns null for a blank or unreadable cell, never a guess. */
import { day, type Day } from "../engine/dates.ts";

/**
 * A number from text, in whole units of 1/10^places: "$1,234.50" with two places is 123450.
 * The digits are moved as text, so nothing passes through floating point.
 */
export function parseUnits(raw: string | undefined, places: number): number | null {
  const s = raw?.replace(/[$\s]/g, "").replace(/\u2212/g, "-") ?? "";
  // A comma stands between thousands and nowhere else, so "15.000,00" is not read as fifteen.
  const m = /^(\()?([+-])?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?(\))?$/.exec(s);
  if (!m || !(m[3] || m[4]) || Boolean(m[1]) !== Boolean(m[5])) return null;
  const decimals = (m[4] ?? "").padEnd(places + 1, "0");
  const size = Number(`${m[3].replace(/,/g, "")}${decimals.slice(0, places)}`) + (decimals[places] >= "5" ? 1 : 0);
  if (!Number.isSafeInteger(size)) return null;
  return size && (m[1] || m[2] === "-") ? -size : size;
}
export const parseCents = (raw: string | undefined) => parseUnits(raw, 2);
/** Shares in a file can run to six decimals. */
export const parseShares = (raw: string | undefined) => parseUnits(raw, 6);

/** Shares, in millionths, times a price that may have six decimals of its own, rounded only once, to the cent. */
export function valueOf(shares: number, price: string): number | null {
  const each = parseUnits(price, 6);
  return each === null ? null : Number((BigInt(each) * BigInt(shares) + 5_000_000_000n) / 10_000_000_000n);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A date in US, ISO or month-name form. */
export function parseDate(raw: string | undefined): Day | null {
  const s = raw?.trim() ?? "";
  let m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/.exec(s);
  if (m) return at(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/.exec(s);
  if (m) return at(m[3].length === 4 ? +m[3] : +m[3] > 69 ? 1900 + +m[3] : 2000 + +m[3], +m[1], +m[2]);
  m = /^([a-z]{3})[a-z]*[\s.-]+(\d{1,2})(?:st|nd|rd|th)?[,\s-]+(\d{4})/i.exec(s);
  if (m) return at(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s-](\d{4})/i.exec(s);
  return m ? at(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]) : null;
}

function at(y: number, m: number, d: number): Day | null {
  const text = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== text ? null : day(text);
}

/** The ninth character of a CUSIP is worked out from the other eight. */
export function validCusip(code: string): boolean {
  if (!/^[0-9A-Z*@#]{8}\d$/.test(code)) return false;
  let total = 0;
  for (let i = 0; i < 8; i++) {
    const c = code[i];
    const value = /\d/.test(c) ? +c : c === "*" ? 36 : c === "@" ? 37 : c === "#" ? 38 : c.charCodeAt(0) - 55;
    const v = i % 2 ? value * 2 : value;
    total += Math.floor(v / 10) + (v % 10);
  }
  return (10 - (total % 10)) % 10 === +code[8];
}

/** A ticker, or a CUSIP whose check digit is right. Interactive Brokers writes BRK B where others write BRK.B or BRK/B. */
export function parseSymbol(raw: string | undefined): string | null {
  const s = raw?.trim().replace(/^([A-Z]{1,5}) ([A-C])$/, "$1-$2").toUpperCase().replace(/\*+$/, "").replace(/[./]/g, "-") ?? "";
  return /^[A-Z]{1,5}(-[A-Z]{1,2})?$/.test(s) || validCusip(s) ? s : null;
}
