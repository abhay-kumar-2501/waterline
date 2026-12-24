/** What a file shows of whose account it is: the number, or the end of it, and the words around it. All of it is only compared and never handed on. */
import { uniq, uniqBy } from "es-toolkit";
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
const SAY_NOTHING = new Set("account accounts acct brokerage number no num for of the as at in on from to through ending positions holdings transactions activity history statement period date am pm et est edt cash margin short".split(" "));
/** The words that could tell one account from another. */
function wordsOf(text: string, numbers = false): string[] {
  const rest = numbers ? text : text.replace(ENDING, " ").replace(NUMBER, (all, _, n: string) => (isDate(n) || n.replace(/\D/g, "").length < 4 ? all : " "));
  return rest.toLowerCase().split(/[^\p{L}\d]+/u).filter((word) => word && !SAY_NOTHING.has(word));
}
const inOrder = (words: readonly string[]) => uniq(words).sort().join(" ");

const ACCOUNT_WORD = /\b(?:account|acct|individual|joint|trust|jtwros|ira|roth|brokerage)\b[\s.:#(-]*(?:(?:number|no|num)\b[\s.:#(]*)?/i;
const JUST_BEFORE = new RegExp(`${ACCOUNT_WORD.source}$`, "i");
const SOMETHING_ELSE = /\b(?:clients?|customers?|households?|relationship|member|user|advisor|phone|tel|telephone|call|fax|questions?|ssn|social|tax id|zip)\b/i;
const PHONE = /^(?:1[- ])?(?:\d{3}[- ])?\d{3}[- ]\d{4}$|^1?[2-9]\d{9}$/;
/** An account number in the lines above a table. It has to stand right after a word like "account", and not look like a phone number. */
export function numberAbove(lines: readonly string[]): string | null {
  const found = lines.map((line) => line.replace(DATES, " ")).flatMap((line) => {
    const fits = (word: RegExp) => (m: RegExpExecArray) => numberIn(m[0]) && !SOMETHING_ELSE.test(line.slice(0, m.index)) && word.test(line.slice(0, m.index)) && !PHONE.test(m[0].trim());
    const endings = [...line.matchAll(ENDING)].filter(fits(ACCOUNT_WORD));
    return endings.length ? endings : [...line.matchAll(NUMBER)].filter(fits(JUST_BEFORE));
  });
  const different = uniqBy(found.map((m) => m[0]), (text) => idOf(numberIn(text)!));
  return different.length === 1 ? different[0] : null;
}

/** What stands around a list. Two lists differ when any of these differ, but not when one of them is missing. */
export interface Label {
  number: Shown | null;
  /** The words in the row, with those above the table if the number is there. */
  beside: string;
  /** Whoever the file was made for, and the household of the row, if it says so. */
  holder: string;
  household: string;
  /** All of the words, in the row and above the table. The end of a number needs them to agree too. */
  all: string;
  /** All of it with every number, to know a copy by. */
  exact: string;
}
const HOLDER = /\b(?:prepared for\b|(?:client|customer|owner|investor|name)(?: name)?(?=\s*:))[\s:]*([^,;|\d\n]+)/gi;
export function labelOf(named: string, household: string, inRow: string, above: string, fromAbove: string | null): Label {
  const plain = above.replace(DATES, " ");
  const everything = `${plain} ${household} ${named}`;
  return {
    number: numberIn(inRow) ?? (fromAbove ? numberIn(fromAbove) : null),
    beside: inOrder(wordsOf(numberIn(inRow) || !fromAbove ? named : `${plain} ${named}`)),
    holder: inOrder([...above.matchAll(HOLDER)].flatMap((m) => wordsOf(m[1]))),
    household: inOrder(wordsOf(household)),
    all: inOrder(wordsOf(everything)),
    exact: wordsOf(everything, true).join(" "),
  };
}
