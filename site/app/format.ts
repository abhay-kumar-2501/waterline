import type { Day } from "./engine/dates.ts";

const whole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const plain = new Intl.NumberFormat("en-US");
const minus = (s: string) => s.replace("-", "\u2212");

/** Cents as whole dollars, or with the cents when they matter. A loss of $12,105.50 is as big as a profit of $12,105.50. */
export const dollars = (cents: number): string => minus(whole.format(Math.sign(cents) * Math.round(Math.abs(cents) / 100) || 0));
export const dollarsAndCents = (cents: number): string => minus(exact.format(cents / 100));
export const count = (n: number): string => plain.format(n);

/** Reads back an amount someone typed: "$1,250", "1250.50", "-46,100" or "(46,100)". Null when there is no number in it. */
export function numberIn(text: string): number | null {
  const digits = text.replace(/[^\d.]/g, "");
  const n = Number(digits);
  if (!/\d/.test(digits) || !Number.isFinite(n)) return null;
  return n && /^[\s$]*[-\u2212\u2013(]/.test(text) ? -n : n;
}

/** Shares come in thousandths. */
export const shares = (thousandths: number): string => plain.format(thousandths / 1000);
export const percent = (fraction: number, digits = 0): string =>
  minus(fraction.toLocaleString("en-US", { style: "percent", minimumFractionDigits: digits, maximumFractionDigits: digits }));
/** Tax rates come in thousandths. */
export const rate = (thousandths: number): string => `${Number((thousandths / 10).toFixed(1))}%`;

const date = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
  return (day: Day) => f.format(day * 86_400_000);
};
export const longDate = date({ year: "numeric", month: "long", day: "numeric" });
export const shortDate = date({ year: "numeric", month: "short", day: "numeric" });
export const monthDay = date({ month: "long", day: "numeric" });
export const shortMonthDay = date({ month: "short", day: "numeric" });
export const monthYear = date({ year: "numeric", month: "long" });

export const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);
export const uncapital = (s: string): string => s[0].toLowerCase() + s.slice(1);
const isFundName = (name: string) => / fund$/.test(name);
/** A holding's name after "the": "technology fund", but "S&P 500 fund" and "Vanguard overseas fund". */
export const mid = (name: string): string => (isFundName(name) && !/^(S&P|US|Vanguard|VanEck|iShares|Fidelity|Schwab|Nasdaq|Russell)\b/.test(name) ? uncapital(name) : name);
/** A holding inside a sentence: "the technology fund", "the S&P 500 fund", "another overseas fund", "Nike". */
export const inText = (name: string): string => (!isFundName(name) ? name : name.startsWith("Another ") ? uncapital(name) : `the ${mid(name)}`);

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** Small counts read better as words. */
export const inWords = (n: number): string => words[n] ?? count(n);
const often = ["never", "once", "twice"];
/** How often: "twice", "three times". */
export const times = (n: number): string => often[n] ?? `${inWords(n)} times`;
export const plural = (n: number, one: string, many = `${one}s`): string => `${inWords(n)} ${n === 1 ? one : many}`;
export const list = (items: readonly string[]): string => new Intl.ListFormat("en-GB").format(items);
