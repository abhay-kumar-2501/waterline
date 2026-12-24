/** Calendar rules. A Day is a whole number of days since January 1, 1970. */
export type Day = number;

const MS = 86_400_000;
export const day = (iso: string): Day => Date.parse(`${iso}T00:00:00Z`) / MS;
export const iso = (d: Day): string => new Date(d * MS).toISOString().slice(0, 10);
export const yearOf = (d: Day): number => new Date(d * MS).getUTCFullYear();
const ymd = (y: number, m: number, d: number): Day => Date.UTC(y, m - 1, d) / MS;
const weekday = (d: Day): number => new Date(d * MS).getUTCDay();

/** A loss is blocked by a purchase up to this many days before or after the sale (section 1091). */
export const WASH_DAYS = 30;

/**
 * First day a sale counts as long-term: held for more than one year (section 1222), counting from the day
 * after the purchase. Bought on February 28, 2023, that is March 1, 2024, not February 29 (Rev. Rul. 66-7).
 */
export function longTermFrom(bought: Day): Day {
  const start = new Date((bought + 1) * MS);
  return ymd(start.getUTCFullYear() + 1, start.getUTCMonth() + 1, start.getUTCDate());
}

export const inWashWindow = (sale: Day, purchase: Day): boolean => Math.abs(purchase - sale) <= WASH_DAYS;

const nth = (y: number, m: number, wd: number, n: number): Day => {
  const first = ymd(y, m, 1);
  return first + ((wd - weekday(first) + 7) % 7) + 7 * (n - 1);
};

function easter(y: number): Day {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const m = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = Math.floor((a + 11 * h + 22 * m) / 451);
  const p = h + m - 7 * n + 114;
  return ymd(y, Math.floor(p / 31), (p % 31) + 1);
}

/** New York Stock Exchange full-day holidays. */
const holidays = new Map<number, Set<Day>>();
function holidaysIn(y: number): Set<Day> {
  const known = holidays.get(y);
  if (known) return known;
  const observed = (d: Day) => (weekday(d) === 6 ? d - 1 : weekday(d) === 0 ? d + 1 : d);
  const newYear = ymd(y, 1, 1);
  const lastOfMay = ymd(y, 5, 31);
  const set = new Set<Day>([
    // A Saturday New Year's Day is not made up on the Friday before.
    ...(weekday(newYear) === 6 ? [] : [observed(newYear)]),
    nth(y, 1, 1, 3),
    nth(y, 2, 1, 3),
    easter(y) - 2,
    lastOfMay - ((weekday(lastOfMay) + 6) % 7),
    ...(y < 2022 ? [] : [observed(ymd(y, 6, 19))]),
    observed(ymd(y, 7, 4)),
    nth(y, 9, 1, 1),
    nth(y, 11, 4, 4),
    observed(ymd(y, 12, 25)),
    // Closed for President Carter's funeral.
    ...(y === 2025 ? [ymd(y, 1, 9)] : []),
  ]);
  holidays.set(y, set);
  return set;
}

export const isTradingDay = (d: Day): boolean => weekday(d) % 6 !== 0 && !holidaysIn(yearOf(d)).has(d);

/** The day itself if the market is open, otherwise the next open day. */
export function tradingDayFrom(d: Day): Day {
  let next = d;
  while (!isTradingDay(next)) next++;
  return next;
}

/** The day itself if the market was open, otherwise the last open day before it. */
export function tradingDayTo(d: Day): Day {
  let last = d;
  while (!isTradingDay(last)) last--;
  return last;
}

/** Moves from one day to another, between two open days. Weekends and holidays are passed over in the direction it is going. */
export function moveTo(to: Day, from: Day, [first, last]: readonly [Day, Day]): Day {
  const d = Math.min(last, Math.max(first, Math.round(to)));
  return d < from ? tradingDayTo(d) : tradingDayFrom(d);
}
