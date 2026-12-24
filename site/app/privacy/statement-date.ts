/** Finds the day a statement describes, in the lines around its tables and in the name of the file. */
import type { Day } from "../engine/dates.ts";
import { parseDate } from "./values.ts";

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE = String.raw`(?:\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})|${MONTH}[ -]\d{1,2}(?:st|nd|rd|th)?,?[ -]\d{4}|\d{1,2}[ -]${MONTH}[ -]\d{4})(?!\d)`;
/** "04:00 PM ET, " can stand between the words and the date. */
const CLOCK = String.raw`(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\s*(?:E[SD]?T)?,?\s*)?`;
const TO = String.raw`\s*(?:to|through|thru|[-\u2013\u2014])\s*`;
const after = (words: string) => new RegExp(String.raw`\b(?:${words})[\s:,]*${CLOCK}(${DATE})`, "i");

const AS_OF = after("as of|cob(?: date)?|close of business|(?:holdings|positions|valued) on");
/** The first day of a period often leaves the year out: "September 1 - September 30, 2026". */
const PERIOD = new RegExp(String.raw`(?:${DATE}|\b${MONTH} \d{1,2})${TO}(${DATE})`, "i");
const WITHIN_A_MONTH = new RegExp(String.raw`\b(${MONTH}) \d{1,2}${TO}(\d{1,2},? \d{4})`, "i");
const STATEMENT = after("statement(?: date| for| of)?|period|quarter|month|ending(?: on)?|ended(?: on)?");
const NOTHING_ELSE = new RegExp(`^${DATE}$`, "i");
const MADE = after("(?:downloaded|generated|exported|printed)(?: at| on)?");

/**
 * What the lines say the holdings are as of. Failing that, the end of the period, the date of the statement, and the day
 * the file was made. Above the first table, a line that is nothing but a date counts as well.
 */
export function dateIn(lines: readonly string[], top = false): Day | null {
  const text = lines.join(" ");
  const month = WITHIN_A_MONTH.exec(text);
  return (
    parseDate(AS_OF.exec(text)?.[1]) ??
    parseDate(PERIOD.exec(text)?.[1]) ??
    parseDate(month ? `${month[1]} ${month[2]}` : undefined) ??
    parseDate(STATEMENT.exec(text)?.[1]) ??
    parseDate(top ? lines.find((line) => NOTHING_ELSE.test(line.trim())) : undefined) ??
    parseDate(MADE.exec(text)?.[1])
  );
}

/** "Portfolio_Positions_Sep-30-2026.csv" and "Individual-Positions-2026-09-30-160512.csv". */
export const dateInName = (name: string): Day | null => parseDate(new RegExp(String.raw`(?<!\d)${DATE}`, "i").exec(name.replace(/_/g, " "))?.[0]);
