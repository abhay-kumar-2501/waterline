from datetime import date, datetime

import pytest

from wcc.tax import TaxProfile, harvest_value, net_year, roll_forward
from wcc.taxdates import (
    NY, clear_date, in_wash_window, is_long_term, is_trading_day, long_term_from,
    market_is_open, previous_trading_day, trade_date, tranche_dates,
)

P = TaxProfile(st_rate=0.40, lt_rate=0.20, ordinary_rate=0.35)


@pytest.mark.parametrize("acquired,first", [
    (date(2025, 3, 10), date(2026, 3, 11)),
    (date(2024, 2, 29), date(2025, 3, 1)),
    (date(2024, 2, 28), date(2025, 3, 1)),
    (date(2023, 2, 28), date(2024, 3, 1)),
])
def test_long_term_starts_after_a_full_year(acquired, first):
    assert long_term_from(acquired) == first
    assert is_long_term(acquired, first)
    assert not is_long_term(acquired, date.fromordinal(first.toordinal() - 1))


def test_wash_window_is_61_days_inclusive():
    sale = date(2026, 6, 15)
    inside = [d for d in range(-40, 41) if in_wash_window(sale, date.fromordinal(sale.toordinal() + d))]
    assert (inside[0], inside[-1], len(inside)) == (-30, 30, 61)
    assert not in_wash_window(sale, clear_date(sale))


def test_trading_calendar():
    assert not is_trading_day(date(2026, 4, 3))  # Good Friday
    assert not is_trading_day(date(2026, 7, 3))  # July 4 falls on a Saturday
    assert not is_trading_day(date(2027, 1, 1))
    assert is_trading_day(date(2021, 12, 31))  # Saturday New Year's is not moved to Friday
    assert previous_trading_day(date(2026, 12, 28)) == date(2026, 12, 24)


@pytest.mark.parametrize("now,trades_on", [
    ((2026, 6, 15, 8, 0), date(2026, 6, 15)),
    ((2026, 6, 15, 15, 59), date(2026, 6, 15)),
    ((2026, 6, 15, 16, 0), date(2026, 6, 16)),
    ((2026, 6, 18, 16, 20), date(2026, 6, 22)),  # Juneteenth, then a weekend
    ((2026, 6, 20, 12, 0), date(2026, 6, 22)),
    ((2026, 11, 27, 13, 30), date(2026, 11, 30)),  # the day after Thanksgiving closes at 1 pm
    ((2026, 12, 24, 12, 59), date(2026, 12, 24)),
    ((2026, 12, 24, 13, 0), date(2026, 12, 28)),
    ((2026, 12, 31, 16, 0), date(2027, 1, 4)),  # and so into the next tax year
])
def test_a_sale_is_dated_to_the_next_session_it_can_trade_in(now, trades_on):
    assert trade_date(datetime(*now, tzinfo=NY)) == trades_on


def test_half_days_close_early():
    assert not market_is_open(datetime(2026, 12, 24, 14, tzinfo=NY))
    assert market_is_open(datetime(2026, 12, 23, 14, tzinfo=NY))


def test_tranches_never_share_a_wash_window():
    days = tranche_dates(date(2026, 12, 23), 4)
    assert [d.year for d in days] == [2026, 2027, 2028, 2029]
    assert days[1] >= clear_date(days[0])
    assert all(is_trading_day(d) and not in_wash_window(a, d) for a, d in zip(days, days[1:]))


def test_gains_are_taxed_by_character():
    y = net_year(1000, 5000, 0, 0, P)
    assert (y.taxable_st, y.taxable_lt, y.tax) == (1000, 5000, 1400)


def test_long_term_loss_offsets_short_term_gain():
    y = net_year(10_000, -4_000, 0, 0, P)
    assert (y.taxable_st, y.taxable_lt, y.tax) == (6000, 0, 2400)


def test_excess_loss_uses_the_ordinary_cap_then_carries_with_its_character():
    y = net_year(-2_000, -10_000, 0, 0, P)
    assert y.ordinary_offset == 3000
    assert (y.carry_st, y.carry_lt) == (0, 9000)
    assert y.tax == -1050


def test_harvest_is_worth_little_without_gains_to_offset():
    v = harvest_value(20_000, 0, P)
    assert v.tax_saved == 1050 and v.carried == 17_000
    rich = TaxProfile(st_rate=0.40, lt_rate=0.20, ordinary_rate=0.35, ytd_lt=50_000)
    assert harvest_value(20_000, 0, rich).tax_saved == pytest.approx(4000)


def test_a_closed_year_leaves_only_carryforwards():
    p = TaxProfile(st_rate=0.40, lt_rate=0.20, ordinary_rate=0.35, ytd_lt=-20_000, carry_st=1_000)
    once = roll_forward(p, 1)
    assert (once.ytd_st, once.ytd_lt, once.carry_st, once.carry_lt) == (0, 0, 0, 18_000)
    assert roll_forward(p, 2).carry_lt == 15_000
    gains = roll_forward(TaxProfile(ytd_lt=50_000, carry_lt=10_000), 1)
    assert (gains.ytd_lt, gains.carry_lt) == (0, 0)
