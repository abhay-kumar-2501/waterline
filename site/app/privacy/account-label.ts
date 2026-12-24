/** What a file shows of whose account it is: the number, or the end of it, and the words beside it. Both are only compared and never handed on. */
import { uniq } from "es-toolkit";
import { parseDate } from "./values.ts";

/** All of an account number, or only its ending. */
export interface Shown {
  whole: boolean;
  digits: string;
  letters: string;
}
/** "...1111", "XXXX1111", "x1111" and "ending in 1111". */
const ENDING = /(?:\.{2,}|…|[x*•]{2,}|(?<![a-z\d])[x*•](?=\d{3,5}(?!\d))|\bend(?:ing|s)(?: in| with)?(?![a-z]))[\s.…x*•-]*(\d[\d-]*\d)(?![\d/])/gi;
const NUMBER = /(?<![a-z\d.,/$])([a-z]{0,3})(\d+(?:[ -]\d+)*)(?![a-z\d/]|[.,]\d)/gi;
/** "05-12-2019", "20190512", "05-2019", "2019" and "2019-21". */
const isDate = (text: string): boolean =>
  /^((19|20)\d\d([ -](19|20)?\d\d)?|(0?[1-9]|1[0-2])[ -](19|20)\d\d)$/.test(text) ||
  [text.replace(/ /g, "-"), text.replace(/^((?:19|20)\d\d)(\d\d)(\d\d)$/, "$1-$2-$3"), text.replace(/^(\d\d)(\d\d)((?:19|20)\d\d)$/, "$1-$2-$3")].some((t) => t.includes("-") && parseDate(t) !== null);

export function numberIn(text: string): Shown | null {
  const endings = [...text.matchAll(ENDING)].map((m) => m[1]).filter((t) => !isDate(t));
  const others = endings.length ? [] : [...text.matchAll(NUMBER)].filter((m) => !isDate(m[2]) && m[2].replace(/\D/g, "").length > 3);
  // Two numbers leave open which one it is.
  if (endings.length + others.length !== 1) return null;
  const digits = (endings[0] ?? others[0][2]).replace(/\D/g, "");
  if (digits.length < 3) return null;
  const whole = !endings.length && digits.length >= 6;
  return { whole, digits: whole ? digits.replace(/^0+/, "") : digits, letters: whole ? others[0][1].toUpperCase() : "" };
}
export const idOf = ({ letters, digits }: Shown): string => letters + digits;

const DATES = /(?<!\b(?:dtd|dated|u\/a)\s*)(?:\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[ -]\d{1,2}(?:st|nd|rd|th)?(?:,?[ -]\d{4})?\b|\b\d{1,2}:\d\d(?::\d\d)?\b)|-?\$?[\d,]+\.\d\d\b/gi;
/** Words that say nothing about whose account it is. */
const SAY_NOTHING = new Set("account accounts acct brokerage number no num for of the as at in on from to through ending positions holdings transactions activity history statement period date am pm et est edt".split(" "));
/** The words beside a list that could tell it from others, in one order. `above` is the text over the table. */
export const wordsIn = (above: string, beside: string): string =>
  uniq(`${above.replace(DATES, " ")} ${beside}`.replace(ENDING, " ").replace(NUMBER, (all, _, n: string) => (isDate(n) || n.replace(/\D/g, "").length < 4 ? all : " ")).toLowerCase().split(/[^\p{L}\d]+/u))
    .filter((word) => word && !SAY_NOTHING.has(word)).sort().join(" ");
