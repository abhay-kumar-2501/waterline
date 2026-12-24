/**
 * Pattern recognizers modeled on Presidio's: a pattern, an optional validator
 * and an optional context requirement. They drive the on-screen preview.
 *
 * They are not what keeps data in the browser. `extract.ts` sends only typed
 * fields it recognizes, so text these patterns miss is still never sent.
 */
export type Entity =
  | "SSN" | "TAX ID" | "EMAIL" | "PHONE" | "CARD" | "ACCOUNT" | "ADDRESS" | "BIRTH DATE" | "NAME";

export interface Span {
  start: number;
  end: number;
  entity: Entity;
}

interface Recognizer {
  entity: Entity;
  pattern: RegExp; // capture group 1, when present, is the part to hide
  valid?: (match: string) => boolean;
}

const luhn = (s: string) => {
  const d = s.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let v = +d[d.length - 1 - i];
    if (i % 2) v = v * 2 > 9 ? v * 2 - 9 : v * 2;
    sum += v;
  }
  return d.length >= 13 && sum % 10 === 0;
};

const WORD = String.raw`[A-Z][A-Za-z'’\-]+`;
const FULL = String.raw`${WORD}(?:\s+[A-Z]\.?)?(?:\s+${WORD}){1,2}`;
/** "Ann B. Lee", or a couple: "Ann & Raj Lee", "Ann Lee and Raj Lee". */
const NAME = String.raw`(?:${WORD}(?:\s+[A-Z]\.?)?(?:\s+${WORD})?\s+(?:&|and)\s+)?${FULL}`;
const STREET = "st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place|cir|circle|pkwy|ter|terrace";

const RECOGNIZERS: Recognizer[] = [
  { entity: "SSN", pattern: /\b(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}\b/g },
  { entity: "SSN", pattern: /\b(?:x{3}|\*{3})[- ]?(?:x{2}|\*{2})[- ]?\d{4}\b/gi },
  { entity: "SSN", pattern: /\b(?:ssn|social security)\D{0,12}(\d{9}|\d{4})\b/gi },
  { entity: "TAX ID", pattern: /\b(?:ein|tin|tax id)\D{0,12}(\d{2}-?\d{7})\b/gi },
  { entity: "EMAIL", pattern: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g },
  { entity: "PHONE", pattern: /(?<![\d.$,])(?:\+?1[ .-]?)?(?:\(\d{3}\)\s?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\d,])/g },
  { entity: "CARD", pattern: /\b(?:\d[ -]?){13,19}\b/g, valid: luhn },
  { entity: "BIRTH DATE", pattern: /\b(?:dob|date of birth|born)\W{0,4}(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/gi },
  { entity: "ADDRESS", pattern: new RegExp(String.raw`\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z0-9][\w'.]*\s+){1,4}(?:${STREET})\b\.?(?:,?\s*(?:apt|unit|ste|suite|#)\s*\w+)?`, "gi") },
  { entity: "ADDRESS", pattern: /\bP\.?\s?O\.?\s+Box\s+\d+/gi },
  { entity: "ADDRESS", pattern: /\b[A-Z][A-Za-z.]+(?:\s[A-Z][A-Za-z.]+){0,2},?\s+[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/g },
  { entity: "ACCOUNT", pattern: /(?:\.{3}|…|[xX*]{2,}-?)\d{3,6}\b/g },
  { entity: "ACCOUNT", pattern: /\b(?:account|acct|a\/c)\b\.?\s*(?:number|no\.?|#|num)?\s*[:#]?\s*([A-Z]{0,3}\d[\d-]{4,14})\b/gi },
  { entity: "ACCOUNT", pattern: /\b(?:[A-Z]{1,2}\d{7,9}|\d{4}-\d{4}|\d{3}-\d{5,6}|\d{8,12})\b/g },
  { entity: "NAME", pattern: new RegExp(String.raw`(?:\b(?:prepared for|owner|client|name|registration|beneficiary|trustee|advisor|fbo|household)\b\s*[:,\-]?\s*)(${NAME})`, "gi"), valid: (s) => /^[A-Z]/.test(s) },
  { entity: "NAME", pattern: new RegExp(String.raw`\b(${NAME})(?=\s+(?:TTEE|TRUST|JTWROS|JT TEN|TOD|IRA|ROTH|FAMILY|REV(?:OCABLE)?)\b)`, "g") },
  { entity: "NAME", pattern: new RegExp(String.raw`\b(${WORD})(?=\s+Family\b)`, "g") },
  { entity: "NAME", pattern: new RegExp(String.raw`\b(?:Mr|Mrs|Ms|Dr)\.?\s+(${NAME}|[A-Z][a-z]+)`, "g") },
];

const GENERIC = new Set(
  ("account individual joint trust ira roth sep simple rollover brokerage taxable tenants common living revocable irrevocable family household " +
    "community property custodial retirement plan the and for with llc inc corp tod jtwros ttee fbo utma ugma inherited beneficiary traditional").split(" "),
);

/**
 * A recognizer for names this file has already shown us in an identity column,
 * so "gift from Harold" in a notes column is covered too.
 */
export function namesIn(identities: Iterable<string>): RegExp | null {
  const words = new Set<string>();
  for (const cell of identities) {
    for (const w of cell.match(/[A-Za-z][A-Za-z'’-]{2,}/g) ?? []) if (!GENERIC.has(w.toLowerCase())) words.add(w);
  }
  return words.size ? new RegExp(String.raw`\b(?:${[...words].join("|")})\b`, "gi") : null;
}

export function findPii(text: string, known: RegExp | null = null): Span[] {
  const found: Span[] = [];
  const all: Recognizer[] = known ? [...RECOGNIZERS, { entity: "NAME", pattern: known }] : RECOGNIZERS;
  for (const r of all) {
    for (const m of text.matchAll(r.pattern)) {
      const hidden = m[1] ?? m[0];
      if (r.valid && !r.valid(hidden)) continue;
      const start = m.index + m[0].indexOf(hidden);
      found.push({ start, end: start + hidden.length, entity: r.entity });
    }
  }
  // Earlier recognizers are more specific, so on overlap the first one keeps the span.
  const kept: Span[] = [];
  for (const s of found) if (!kept.some((k) => s.start < k.end && k.start < s.end)) kept.push(s);
  return kept.sort((a, b) => a.start - b.start);
}
