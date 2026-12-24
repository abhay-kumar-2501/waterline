"""Holding-period and wash-sale date arithmetic.

These are the two calendar rules everything else depends on:

* IRC 1222: a lot is long-term when held for *more than* one year. The holding
  period starts the day after acquisition, so a lot bought on 2025-03-10 first
  qualifies on 2026-03-11.
* IRC 1091: a loss is disallowed if substantially identical stock is acquired
  "within a period beginning 30 days before the date of such sale and ending 30
  days after such date". Both endpoints are inside the window, which makes it 61
  days wide. The first clear day is day 31.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
WASH_DAYS = 30


def now_ny() -> datetime:
    """The one place the clock is read, so tests can set it."""
    return datetime.now(NY)


def market_today() -> date:
    return now_ny().date()


def long_term_from(acquired: date) -> date:
    """First sale date on which a lot is long-term.

    The year is counted from the day after the purchase. Bought on 2023-02-28,
    that is 2024-03-01, not 2024-02-29 (Rev. Rul. 66-7).
    """
    start = acquired + timedelta(days=1)
    try:
        return start.replace(year=start.year + 1)
    except ValueError:  # Feb 29
        return date(start.year + 1, 3, 1)


def is_long_term(acquired: date, sold: date) -> bool:
    return sold >= long_term_from(acquired)


def in_wash_window(sale: date, purchase: date) -> bool:
    return abs((purchase - sale).days) <= WASH_DAYS


def clear_date(event: date) -> date:
    """First day on the far side of an event's wash-sale window."""
    return event + timedelta(days=WASH_DAYS + 1)


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    first = date(year, month, 1)
    return first + timedelta(days=(weekday - first.weekday()) % 7 + 7 * (n - 1))


def _easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    d, e = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    m = (32 + 2 * e + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * m) // 451
    month, day = divmod(h + m - 7 * n + 114, 31)
    return date(year, month, day + 1)


def market_holidays(year: int) -> set[date]:
    """NYSE full-day closures (regular schedule, not one-off closures)."""

    def observed(d: date) -> date | None:
        if d.weekday() == 5:
            # The NYSE does not observe a Saturday New Year's Day on the Friday.
            return None if (d.month, d.day) == (1, 1) else d - timedelta(days=1)
        return d + timedelta(days=1) if d.weekday() == 6 else d

    last_may = date(year, 5, 31)
    days = {
        observed(date(year, 1, 1)),
        _nth_weekday(year, 1, 0, 3),
        _nth_weekday(year, 2, 0, 3),
        _easter(year) - timedelta(days=2),
        last_may - timedelta(days=last_may.weekday()),
        observed(date(year, 6, 19)),
        observed(date(year, 7, 4)),
        _nth_weekday(year, 9, 0, 1),
        _nth_weekday(year, 11, 3, 4),
        observed(date(year, 12, 25)),
    }
    return {d for d in days if d}


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d not in market_holidays(d.year)


def next_trading_day(d: date) -> date:
    """d itself if the market is open, otherwise the next open day."""
    while not is_trading_day(d):
        d += timedelta(days=1)
    return d


def previous_trading_day(d: date) -> date:
    d -= timedelta(days=1)
    while not is_trading_day(d):
        d -= timedelta(days=1)
    return d


def market_close(d: date) -> time:
    """4 pm, or 1 pm on the NYSE's scheduled half days."""
    half_day = (
        (d.month, d.day) in ((7, 3), (12, 24))
        or d == _nth_weekday(d.year, 11, 3, 4) + timedelta(days=1)
    )
    return time(13) if half_day else time(16)


def market_is_open(now: datetime | None = None) -> bool:
    now = (now or now_ny()).astimezone(NY)
    return is_trading_day(now.date()) and time(9, 30) <= now.time() < market_close(now.date())


def trade_date(now: datetime | None = None) -> date:
    """The earliest day an order placed now can trade.

    Wash-sale windows and tax years run from this date, not from today. A scan
    after Friday's close describes a sale on Monday.
    """
    now = (now or now_ny()).astimezone(NY)
    day = now.date()
    if is_trading_day(day) and now.time() >= market_close(day):
        day += timedelta(days=1)
    return next_trading_day(day)


def tranche_dates(start: date, years: int) -> list[date]:
    """One execution date per tax year, each clear of the previous one's window.

    The first tranche trades on the next open day. Later tranches trade early in
    January, but never within 30 days of the tranche before, so a loss taken in
    December cannot be washed by a January purchase in the same plan.
    """
    dates = [next_trading_day(start)]
    first_year = dates[0].year
    for k in range(1, years):
        earliest = max(date(first_year + k, 1, 2), clear_date(dates[-1]))
        dates.append(next_trading_day(earliest))
    return dates
