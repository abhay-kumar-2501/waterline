/**
 * Finds private details in free text by their shape, the way Microsoft's Presidio does: a pattern, sometimes a sum that
 * has to come out right, sometimes a word that has to stand in front.
 */
import { CITIES, EVERYDAY, EVERYDAY_NAMES, FIRST_NAMES, FIRST_NAMES_TOO, LABELS, LONG_CITIES, NEEDS_A_CAPITAL, NOT_PEOPLE, RELATIVES, STATE_CODES, STATE_NAMES, STREET_TYPES, TITLES } from "./words.ts";

export type Private =
  | "Social Security number" | "tax ID" | "email address" | "phone number" | "card number" | "account number" | "ID number"
  | "password" | "street address" | "date of birth" | "name" | "place";

export interface Span {
  start: number;
  end: number;
  is: Private;
}

interface Pattern {
  /** Null for words that only look private, so that no later pattern takes them. */
  is: Private | null;
  /** What to look for. When there is a group in brackets, only that part is private. */
  shape: RegExp;
  valid?: (match: string) => boolean;
}

/** What one pattern has taken is blanked, so that the next one looks only at the rest. A street leaves a trace, because a town may follow. */
const BLANK = "\0";
const STREET = "\x01";

const r = String.raw;
const shape = (pattern: string, flags = "") => new RegExp(pattern, `dg${flags}`);
/** A space or a line break, but no empty line. */
const SP = r`(?:[ \t]+|[ \t]*\r?\n[ \t]*)`;

/** Accents, curly quotes and long dashes written plainly. Every character keeps its place. */
const plainly = (text: string): string => text.replace(/[^\t\n\r -~]/g, (c) => PLAIN[c] ?? c.normalize("NFD")[0]);
const PLAIN: Record<string, string> = { "‐": "-", "‑": "-", "‒": "-", "–": "-", "−": "-", "—": " ", "’": "'", "‘": "'", "“": '"', "”": '"', "\u00a0": " ", "\u202f": " ", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ß: "s", æ: "a", Æ: "A", œ: "o", ı: "i" };

/* First come the details with a shape of their own: numbers, dates, addresses and places. */

/** The last digit of a payment card is worked out from the others. Four groups of four count in any case, unless they are years. */
const isCard = (text: string): boolean => {
  const digits = text.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = +digits[digits.length - 1 - i];
    sum += i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d;
  }
  return (sum % 10 === 0 || /^(\d{4}[ -]){3}\d{4}$/.test(text)) && !/^((19|20)\d\d[ -]?)+$/.test(text);
};
/** "2025-2026" is two years, not an account. */
const isNumber = (text: string) => !(/^(19|20)\d\d-(19|20)\d\d$/.test(text) && text.slice(0, 4) <= text.slice(5));

const MONTH = r`(?:January|February|March|April|May|June|July|August|September|October|November|December|(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\b\.?)`;
const NTH = r`\d{1,2}(?:st|nd|rd|th)?`;
const DATE = r`(?:\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|${MONTH}\s+${NTH}(?:,?\s+\d{4})?(?!\d)|${NTH}(?:\s+of)?\s+${MONTH}(?:,?\s+\d{4})?|${MONTH},?\s+\d{4}|(?:19|20)\d\d|\d{1,2}/\d{1,2})`;

const CAPITAL = r`(?:(?:St|Ft|Mt|Pt|Dr|Jr|[NS][EW]|[A-Z])\.|[A-Z][A-Za-z'-]*)`;
const TOWN = r`${CAPITAL}(?:${SP}${CAPITAL}){0,3}`;
const STATE = r`(?:(?:${STATE_CODES})\b|(?:${STATE_NAMES})\b(?!${SP}[A-Z]|-))`;
const ZIP = r`\d{5}(?:-\d{4})?\b`;
const TYPE = r`(?:${STREET_TYPES}|${STREET_TYPES.toUpperCase()})\b\.?`;
const NUMBER = r`(?<![\w$.,-])\d{1,6}`;
/** What may follow a street: a direction and a flat. */
const REST = r`(?:${SP}(?:[NS][EW]?|[EW])\b\.?)?(?:,?\s*(?:(?:[Aa]pt|APT|[Aa]partment|[Uu]nit|UNIT|[Ss]te|STE|[Ss]uite|SUITE|[Ff]loor|Fl|[Rr]oom|[Ll]ot)\b\.?|#)\s*#?\s*[\w-]{1,6})?`;
const NOT_A_STREET = "shares?|units?|of|the|in|on|at|and|or|for|an?|to|from|by|with|per|percent|dollars|days?|weeks?|months?|years?|hours?|minutes?|miles?|people|times|more|less|long|short|different|other";
const NOT_A_PASSWORD = "is|was|the|an?|to|for|on|in|and|or|reset|required|wrong|protected|expired|changed|please|by|from|with|of|at|has|have|not|does|did|will|must|should|again|same|still|now|incorrect|correct|right|too|very|weak|strong|your|my|our|his|her|their|needed|missing|blank|empty|stored|saved";

const SHAPES: Pattern[] = [
  { is: "email address", shape: shape(r`(?<![\w.+%-])[\w.+%-]{1,64}@[\w-]+(?:\.[\w-]+)+`) },
  { is: "password", shape: shape(r`\b(?:password|passcode|passphrase|pin(?:\s+(?:code|number))?|cvv|cvc|(?:security|access|login|verification)\s+code)\s*(?:(?:is|was)\b\s*[:=]?|[:=#])\s*["'(]?((?!(?:${NOT_A_PASSWORD})(?:[\s.,;:!?]|$))\S*[^\s.,;:!?"')])`, "i") },
  { is: "password", shape: shape(r`\b(?:passcode|pin(?:\s+(?:code|number))?|cvv|cvc)\s+(\d{3,8})\b`, "i") },

  { is: "Social Security number", shape: shape(r`(?<![\d-])(\d{3}([- .])\d{2}\2\d{4})(?![\d-])`) },
  { is: "Social Security number", shape: shape(r`(?<!\w)[xX*•]{3}[- ]?[xX*•]{2}[- ]?\d{4}\b`) },
  { is: "Social Security number", shape: shape(r`\b(?:ssn|social(?:\s+security)?)\b\D{0,14}(\d{9}|(?!20[2-4]\d)\d{4})\b`, "i") },
  { is: "tax ID", shape: shape(r`\b(?:ein|i?tin|tax(?:payer)?\s+id)\b\D{0,14}(\d{2}-?\d{7})\b`, "i") },
  { is: "tax ID", shape: shape(r`(?<![\d-])\d{2}-\d{7}(?![\d-])`) },
  { is: "card number", shape: shape(r`(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])`), valid: isCard },

  { is: "phone number", shape: shape(r`(?<![\d$]|\d[.,-])(?:\+?1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ ./-]{1,2})\d{3}[ .-]?\d{4}(?:\s*(?:x|ext\.?|extension)\s*\d{1,6})?(?!\d|[.,]\d{3}\b|-\d)`, "i") },
  { is: "phone number", shape: shape(r`\+\d{1,3}(?:[ .-]?\(?\d{1,5}\)?){2,6}(?![\d%])`), valid: (s) => /^\D*(\d\D*){8,15}$/.test(s) },
  { is: "phone number", shape: shape(r`\b(?:call|cell|mobile|phone|tel|telephone|text|fax|reach|number(?!\s+of)|home|work)\b[^\d\n$]{0,24}((?:1[ .-]?)?\d{10}|\d{3}[ .-]?\d{4})(?!\d|[.,]\d|-\d|\s+shares)`, "i") },
  { is: "phone number", shape: shape(r`(?<![\d$-]|\d[.,])(?:1?[2-9]\d\d[2-9]\d{6}|\d{3}-\d{4})(?![\d-]|[.,]\d|\s+shares)`) },

  { is: "ID number", shape: shape(r`\b(?:passport|driver'?s?\s+licen[sc]e|licen[sc]e|member|policy|medicare|medicaid|student|employee)\b(?:\s+(?:number|no|id|num)\b\.?)*\s*(?:is\s+)?[:#-]?\s*((?=(?:[a-z-]*\d){4})[a-z0-9][a-z0-9-]{4,20})\b`, "i") },
  { is: "date of birth", shape: shape(r`\b(?:d\.?o\.?b\b\.?|date\s+of\s+birth|birth\s?dates?|birth\s?days?|born|turn(?:s|ed|ing)?\s+\d{2,3})(?:\W{0,3}(?:is|was|on|in|the|falls)\b){0,3}\W{0,4}(${DATE})`, "i") },
  { is: "date of birth", shape: shape(r`\bborn\b[^.\n]{1,40}?\s((?:19|20)\d\d)\b`, "i") },
  { is: "date of birth", shape: shape(r`(${DATE})(?=\W{1,3}(?:is|was)\s+(?:his|her|my|their|our|the\s+client's|\w+'s)\s+(?:birthday|date\s+of\s+birth|birth\s?date|dob))`, "i") },

  { is: "street address", shape: shape(r`(?:${NUMBER}(?:-\d{1,4})?[A-Z]?|\b(?:One|Two|Three))${SP}(?:Broadway\b|(?:(?:${CAPITAL}|\d{1,3}(?:st|nd|rd|th))${SP}){1,4}?(?:${TYPE}|Broadway\b)(?!${SP}${TYPE}))${REST}`) },
  { is: "street address", shape: shape(r`${NUMBER}\s+(?:(?!(?:${NOT_A_STREET})\s)[a-z0-9][a-z0-9'.-]*\s+){1,3}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|circle|parkway|pkwy|terrace|trail|highway|hwy)\b\.?`) },
  { is: "street address", shape: shape(r`\b[Pp]\.?\s?[Oo]\.?\s+(?:[Bb]ox|BOX)\s+\d+${REST}`) },
  { is: "street address", shape: shape(r`\b(?:[Ll]iv(?:e|es|ing)|[Rr]esid(?:e|es|ing)|[Aa]ddress(?:\s+is)?|[Mm]ail\s+\w+\s+to)\W{1,3}(?:at\s+)?(\d{1,6}${SP}${TOWN})`) },
  { is: "street address", shape: shape(r`\b(?:on|at|off|near|along|to|from)\s+((?!(?:Wall|Main|High|Google|Supreme|Tax|District)\s)${CAPITAL}(?:${SP}${CAPITAL}){0,2}?${SP}(?:Street|Avenue|Road|Lane|Boulevard|Drive|Court)\b)`) },

  { is: "place", shape: shape(r`${STREET},?${SP}((?:${TOWN}|[A-Z][A-Za-z.' -]{1,32}?),?${SP}${STATE}(?:,?${SP}${ZIP})?)`) },
  { is: "place", shape: shape(r`${STREET},${SP}(${TOWN})(?=\s*(?:[.,;:!?)"']|$))`) },
  { is: null, shape: shape(r`\b(?:${NOT_PEOPLE})`) },
  { is: "place", shape: shape(r`\b(?!(?:${STATE_NAMES}),${SP}(?:${STATE_NAMES})\b)${TOWN}(?:,${SP}${STATE}(?:,?${SP}${ZIP})?|${SP}(?:${STATE_CODES}),?${SP}${ZIP})`) },
  { is: "place", shape: shape(r`\bzip(?:\s+code)?\W{0,3}(?:is\s+)?(${ZIP})`, "i") },
  { is: "place", shape: shape(r`(?<![\d-])\d{5}-\d{4}(?![\d-])`) },
  { is: "place", shape: shape(r`\b(?:${LONG_CITIES})\b`) },
  { is: "place", shape: shape(r`\b(?:[Ii]n|[Ff]rom|to|[Nn]ear|[Aa]t|around|outside|of|through|via|leaving|visiting|for|between|and)\s+(?:downtown\s+)?((?:${CITIES})\b)(?!${SP}[A-Z&]|-\w)`) },
  { is: "place", shape: shape(r`\b(?:liv(?:e|es|ed|ing)|mov(?:e|es|ed|ing)|born|based|grew\s+up|house|home|office)\s+(?:in|to|near)\s+((?:${CITIES})\b)`, "i") },
  { is: "place", shape: shape(r`\b(?:[Ll]iv(?:e|es|ed|ing)|[Rr]esid(?:e|es|ed|ing)|[Bb]orn|[Rr]aised|[Gg]rew\s+up|[Bb]ased|[Ss]ettled|[Rr]etir(?:e|es|ed|ing)|[Hh]ome|[Hh]ouse|[Aa]partment|[Cc]ondo|[Cc]abin|[Cc]ottage|[Pp]roperty|[Ff]arm|[Rr]anch)\s+(?:in|near|outside)\s+(?!(?:${STATE_NAMES}|${MONTH}|The|This|That)\b)(${TOWN})`) },

  { is: "account number", shape: shape(r`(?:\.{3}|…|[xX*•]{2,}[ -]?)\d{3,6}\b`) },
  { is: "account number", shape: shape(r`\b(?:account|acct|a\/c)\b\.?\s*(?:number|no\.?|#|num)?\s*(?:is\s*)?[:#]?\s*([A-Z]{0,3}\d[\d-]{4,16})\b`, "i") },
  { is: "account number", shape: shape(r`\b(?:account|acct|card|number|phone|visa|mastercard|amex)\b[^.\n\d]{0,30}\b(?:ending|ends|ended)(?:\s+(?:in|with))?\W{1,3}(\d{3,6})\b`, "i") },
  { is: "account number", shape: shape(r`\blast\s+(?:four|4)\b[^.\n\d]{0,30}(\d{4})\b`, "i") },
  { is: "account number", shape: shape(r`\b(?:number|num\b|no\.)\s*(?:(?:is|was)\s+)?[:#=]?\s*([A-Z]{0,3}\d[\d-]{4,16})\b(?![.,]\d|\s*(?:shares|units|dollars)\b)`, "i"), valid: isNumber },
  { is: "account number", shape: shape(r`(?<![\w$-]|\d[.,]|(?:CUSIP|ISIN)\W{0,3})(?:[A-Z]{1,3}\d{6,12}|\d{8,17}|\d{2,3}-\d{5,6}|\d{4}-\d{4}|\d{3,6}(?:-\d{3,7}){2,4})(?![\w-]|[.,]\d|\s*(?:shares|units|dollars)\b)`), valid: isNumber },
];

/* Then come the names, which have no shape. Every word is looked up once, and a mark of its kind takes the place of its first letter. */

/** A first name that is hardly ever anything else, with a capital and in small letters. */
const SURE = "\uE000";
const SURE_SMALL = "\uE001";
/** A first name that is also a word, a place or a firm. With a capital it needs a surname behind it, in small letters a word such as "hi" in front. */
const MAYBE = "\uE002";
const MAYBE_SMALL = "\uE003";

const inSmall = (words: readonly string[]) => words.map((w) => w.toLowerCase());
const FIRST = new Set(inSmall(FIRST_NAMES));
const FIRST_TOO = new Set(inSmall(FIRST_NAMES_TOO));
const CAPITAL_ONLY = new Set(inSmall([...NEEDS_A_CAPITAL]));
/** Words after which even "May" or "Will" is a name. */
const ANNOUNCING = new Set([...RELATIVES, ...LABELS, ...TITLES, "hi", "hello", "hey", "dear", "named", "called", "call", "with", "is", "am", "i", "for", "by", "and"]);
const COMMON = new Set([...EVERYDAY, ...ANNOUNCING]);

/** Everyday words lose their capital, so that only words that could be names still have one. */
function marked(text: string): string {
  let before = "";
  let named = false;
  return text.replace(/[A-Za-z][A-Za-z'-]*(?!\.(?<=\b[A-Z]\.))/g, (word) => {
    const small = word.toLowerCase();
    const stem = small.replace(/['-].*$/, "");
    const capital = word[0] !== small[0];
    const everyday = word === "IRA" || small.endsWith("'t") || COMMON.has(stem) || COMMON.has(small);
    const expected = named || ANNOUNCING.has(before);
    before = stem;
    named = capital && (!everyday || (expected && EVERYDAY_NAMES.has(stem)));
    if (everyday) return named ? word : small;
    if (FIRST.has(stem)) {
      const mark = capital ? (word === word.toUpperCase() ? MAYBE : SURE) : stem.length > 3 && !CAPITAL_ONLY.has(stem) ? SURE_SMALL : MAYBE_SMALL;
      return mark + word.slice(1);
    }
    return capital && FIRST_TOO.has(stem) ? MAYBE + word.slice(1) : word;
  });
}

const START = `(?<![\\w${SURE}-${MAYBE_SMALL}])`;
/** The rest of a word, without the 's of "Ann's". */
const TAIL = r`(?:[A-Za-z-]|'(?!s(?![A-Za-z])))*[A-Za-z]`;
const WORD = `[A-Z${SURE}${SURE_SMALL}${MAYBE}]${TAIL}`;
const FIRST_NAME = `[${SURE}${SURE_SMALL}]${TAIL}`;
const MIDDLE = r`(?:${SP}[A-Z]\.?(?=\s|$))?`;
const LAST = r`${SP}(?:(?:de|la|las|los|del|della|di|da|dos|das|du|van|von|der|den|ter|bin|ibn|al|el|le|St\.)${SP}){0,2}${WORD}`;
const SUFFIX = r`(?:,?${SP}(?:Jr|Sr|II|III|IV|MD|PhD|Esq|CPA|CFP)\b\.?)?`;
/** One word or more: "Ann", "Ann B. Lee". */
const ANY = r`${WORD}${MIDDLE}(?:${LAST}){0,2}${SUFFIX}`;
/** Two words or more, or a couple: "Ann Lee", "Ann & Raj Lee". */
const FULL = r`(?:${WORD}${MIDDLE}(?:${LAST})?${SP}(?:&|and)${SP})?${WORD}${MIDDLE}(?:${LAST}){1,2}${SUFFIX}`;
const SEVERAL = r`${ANY}(?:(?:,|,?\s+(?:and|&))\s+${ANY})*`;
/** The gap between a word such as "owner" and what it announces. */
const GAP = r`\s*[:,=#(-]?\s*["'(]?`;
const RELATIVE = RELATIVES.join("|");
const LABEL = r`prepared\s+for|signed\s+by|${LABELS.join("|")}`;
const TITLE = TITLES.join("|");
const GREETING = r`hi|hello|hey|dear|good\s+(?:morning|afternoon|evening)`;
const NOT_A_SURNAME = "on|in|not|the|an?|at|listed|spelled|misspelled|wrong|right|correct|incorrect|also|still|now|already|and|missing|back|when|if|after|before|later|tomorrow|today|tonight|asap|please|maybe|anytime|any|as|again|soon|by|to|for|with|from|about|this|that|next|first|whenever|once|or|but|so|because|until|unless|immediately|directly|calling|speaking|writing|asking|wondering|sending|following|checking|returning|here|there|i|i'm|i've|i'd|you|we|she|he|they|it's|is|was|are|am|be|been|has|had|have|said|says|can|could|would|will|should|may|might|do|did|does|let|just|thanks|thank|got|get|want|wants|need|needs|hope|sorry|good|who|which|what|where|why|how|of|my|your|our|their|his|her|its|it|old|too";
const SMALL_SURNAME = r`(?:\s+(?!(?:${NOT_A_SURNAME})(?![\w']))[a-z][a-z'-]{2,})?`;

const NAMES: Pattern[] = [
  { is: "place", shape: shape(r`${START}(?:St\.?${SP})?${WORD}(?:'s)?(?:${SP}(?:of|[A-Z${SURE}${MAYBE}][A-Za-z'.-]*)){0,3}${SP}(?:School|Academy|University|College|Hospital|(?:Medical|medical)${SP}Center|Clinic|Church|Cathedral|Synagogue|Temple|Mosque|Hospice)\b`) },
  { is: "place", shape: shape(r`\b(?:University|College)${SP}of${SP}${ANY}`) },
  { is: "name", shape: shape(r`${START}(?:this\s+is|i\s+am|i'm|it'?s|${GREETING}|thanks|name\s+is|${RELATIVE})[,\s]\s*([${SURE_SMALL}${MAYBE_SMALL}][a-z'-]*[a-z]${SMALL_SURNAME})`) },
  { is: "name", shape: shape(r`${START}(?:${LABEL})\b(?:\s+(?:is|was))?${GAP}(${FULL})`) },
  { is: "name", shape: shape(r`${START}(?:${LABEL})\s*[:=]\s*(${ANY})`) },
  { is: "name", shape: shape(r`${START}(?:${TITLE})\b\.?${SP}(?:(?:and|&)${SP}(?:${TITLE})\b\.?${SP})?(${ANY})`) },
  { is: "name", shape: shape(r`${START}(?:${RELATIVE})\b(?:\s+(?:is|was|are|named|called))?${GAP}(${SEVERAL})`) },
  { is: "name", shape: shape(r`${START}(?:i\s+am|i'm|this\s+is|my\s+name\s+is|my\s+name's|call\s+me|named|known\s+as|goes\s+by|(?:spoke|speak|speaking|talked|talk|met|meet|meeting|call|lunch)\s+(?:with|to))\s+(${SEVERAL})`) },
  { is: "name", shape: shape(r`${START}(?:my\s+name\s+is|my\s+name's|call\s+me|by\s+the\s+name\s+of)\s+((?!(?:${NOT_A_SURNAME})(?![\w']))[a-z][a-z'-]+${SMALL_SURNAME})`) },
  { is: "name", shape: shape(r`${START}(?:${GREETING}),?\s+(${ANY}(?:${SP}(?:and|&)${SP}${ANY})?)`) },
  { is: "name", shape: shape(r`${START}(?:thanks|thank\s+you|best(?:\s+wishes)?|regards|sincerely|cheers|yours(?:\s+truly)?|love|warmly|talk\s+soon)\s*[,!.-]?\s*(?:\n\s*|(?<=,\s*))(${ANY})(?=\s*(?:$|\n|[.,!(]))`) },
  { is: "name", shape: shape(r`${START}(${FULL})(?=${SP}(?:ttee|trust|jtwros|jt\s+ten|TOD|ira|roth|family|rev|revocable|living)\b)`) },
  { is: "name", shape: shape(r`${START}(${WORD})(?=(?:'s)?${SP}(?:family|household|estate)\b)`) },
  { is: "name", shape: shape(r`${START}the\s+(${WORD}s)(?=\s+(?:are|were|have|had|want|wanted|own|owned|live|lived|moved|will|would|asked|called|sold|bought|retire|retired|both|also|out|into|in|at|on|about)\b)`) },
  { is: "name", shape: shape(r`${START}(${FULL})(?=${SP}(?:called|phoned|emailed|texted|wants|asked|lives|was\s+born|turns|passed\s+away|died|and\s+(?:his|her)\s))`) },
  { is: "name", shape: shape(r`${START}(${WORD})(?='s\s+(?:${RELATIVE}|birthday|wedding|funeral|college|school|tuition|account|ira|roth|trust|estate|house|address|phone|email|statement|portfolio)\b)`) },
  { is: "name", shape: shape(r`(?:^|[:\t"|])[ \t]*(${WORD},${SP}${FIRST_NAME}${MIDDLE})(?=[ \t]*(?:$|["\t|;]))`, "m") },
  { is: "name", shape: shape(r`${FIRST_NAME}(?:${SP}(?:&|and)${SP}(?:${FIRST_NAME}|${WORD}(?=${SP}${WORD})))?${MIDDLE}(?:${LAST}){0,2}${SUFFIX}`) },
  { is: "name", shape: shape(r`${MAYBE}${TAIL}(?:${SP}(?:&|and)${SP}${MAYBE}${TAIL})?${MIDDLE}(?:${LAST}){1,2}${SUFFIX}`) },
  { is: "name", shape: shape(r`(?<![\w.]|(?:[Cc]lass|[Ss]eries|[Ss]chedule|[Pp]art|[Pp]lan|[Tt]ier|[Gg]rade)\s)(?!U\.\s?[SK]\.)(?:[A-Z]\.\s?){1,2}${WORD}(?:${LAST})?`) },
];

export function findPrivate(text: string): Span[] {
  const found: Span[] = [];
  let left = plainly(text);
  const take = ({ is, shape, valid }: Pattern) => {
    for (const m of left.matchAll(shape)) {
      const [start, end] = (m.indices![1] ?? m.indices![0])!;
      if (valid && !valid(m[1] ?? m[0])) continue;
      if (is) found.push({ start, end, is });
      left = left.slice(0, start) + (is === "street address" ? STREET : BLANK).repeat(end - start) + left.slice(end);
    }
  };
  SHAPES.forEach(take);
  left = marked(left);
  NAMES.forEach(take);
  return found.sort((a, b) => a.start - b.start);
}
