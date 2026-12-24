const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

const minus = (s: string) => s.replace("-", "\u2212");
export const money = (n: number) => minus(usd0.format(Math.round(n) || 0));
export const price = (n: number) => usd2.format(n);
export const short = (n: number) => minus(Math.abs(n) < 1000 ? usd0.format(n || 0) : compact.format(n));
export const pct = (n: number, digits = 1) => minus(`${(n * 100).toFixed(digits)}%`);
export const num = (n: number) => count.format(n);
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** "Jan 24", or with the year when it is not the current one. */
export function day(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const sameYear = y === new Date().getFullYear();
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(!sameYear && { year: "numeric" }) });
}
/** From the text, because `new Date("2027-01-01")` is still 2026 in New York. */
export const year = (iso: string) => Number(iso.slice(0, 4));
export function clock(iso: string): string {
  const t = new Date(iso);
  const time = t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return t.toDateString() === new Date().toDateString() ? time : `${t.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}
export const KIND: Record<string, string> = {
  taxable: "Taxable", ira: "IRA", roth: "Roth IRA", other_deferred: "Other tax-deferred",
};
/** Hashes are long; the first six characters are enough to tell accounts apart on screen. */
export const tag = (id: string) => id.slice(0, 8);
