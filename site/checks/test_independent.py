#!/usr/bin/env python3
"""Tests of independent.py. Run: python3 test_independent.py

Published examples first, then cases worked by hand, then thousands of random
cases against three slower ways to reach the same result: the statute copied out
subparagraph by subparagraph, shares matched one at a time, and Rev. Rul. 66-7
in its own terms.
"""

import ast
import json
import math
import random
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from fractions import Fraction
from pathlib import Path

sys.dont_write_bytecode = True  # leave no __pycache__ beside the two files

import independent
from independent import LAW, cents, over_a_year, solve, taxable_excess

SCRIPT = Path(independent.__file__).resolve()


def a_return(status, **amounts):
    """A return with the given amounts, and zero for the rest."""
    keys = ("wages", "interest", "dividends", "qualified", "short", "long",
            "carriedShort", "carriedLong")
    assert set(amounts) <= set(keys)
    return {"kind": "return", "status": status, **{key: amounts.get(key, 0) for key in keys}}


def lot(name, acquired, shares, cost, proceeds, group="M"):
    return {"id": name, "group": group, "acquired": acquired, "shares": shares * 1000,
            "cost": cost, "proceeds": proceeds}


def buy(name, day, shares, ira=False, group="M"):
    return {"id": name, "group": group, "date": day, "shares": shares * 1000, "ira": ira}


def a_sale(day, sold, bought):
    return solve({"kind": "sale", "date": day, "sold": sold, "bought": bought})


def check(result, **expected):
    actual = {key: result[key] for key in expected}
    assert actual == expected, f"{actual} is not {expected}"


# ------------------------------------------------------------------- published

# Rev. Proc. 2025-32, s.4.01: over (bottom), (base) plus (percent) of the excess.
SCHEDULES = {
    "joint": ((0, 0, 10), (24_800_00, 2_480_00, 12), (100_800_00, 11_600_00, 22),
              (211_400_00, 35_932_00, 24), (403_550_00, 82_048_00, 32),
              (512_450_00, 116_896_00, 35), (768_700_00, 206_583_50, 37)),
    "single": ((0, 0, 10), (12_400_00, 1_240_00, 12), (50_400_00, 5_800_00, 22),
               (105_700_00, 17_966_00, 24), (201_775_00, 41_024_00, 32),
               (256_225_00, 58_448_00, 35), (640_600_00, 192_979_25, 37)),
    "head": ((0, 0, 10), (17_700_00, 1_770_00, 12), (67_450_00, 7_740_00, 22),
             (105_700_00, 16_155_00, 24), (201_750_00, 39_207_00, 32),
             (256_200_00, 56_631_00, 35), (640_600_00, 191_171_00, 37)),
}
DEDUCTION = {"joint": 32_200_00, "single": 16_100_00, "head": 24_150_00}


def test_published_tax_at_the_start_of_every_bracket():
    for status, rows in SCHEDULES.items():
        for bottom, base, _ in rows:
            result = solve(a_return(status, wages=bottom + DEDUCTION[status]))
            check(result, taxable=bottom, regular=base, minimum=0, surtax=0, total=base)


def test_published_end_of_the_minimum_tax_exemption():
    """Rev. Proc. 2025-32: the exemption is gone at $1,280,400 and $680,200."""
    for status, gone in (("joint", 1_280_400_00), ("single", 680_200_00), ("head", 680_200_00)):
        law = LAW[status]
        assert taxable_excess(law, gone) == gone
        assert taxable_excess(law, gone - 1_00) == gone - 1_00 - 50
        assert taxable_excess(law, law.phaseout) == law.phaseout - law.exemption
        assert taxable_excess(law, law.exemption) == 0


def test_investment_income_regulation():
    """Treas. Reg. 1.1411-4(h) Example 1: a $40,000 loss and a $10,000 gain, wages
    of $300,000 and interest of $5,000; then a $30,000 gain in Year 2."""
    for term, carried in (("short", "carriedShort"), ("long", "carriedLong")):
        carry = "carryShort" if term == "short" else "carryLong"
        others = dict(wages=300_000_00, interest=5_000_00)
        year_1 = solve(a_return("single", **others, **{term: 10_000_00 - 40_000_00}))
        check(year_1, againstIncome=3_000_00, income=302_000_00, **{carry: 27_000_00})
        assert year_1["carryShort"] + year_1["carryLong"] == 27_000_00
        assert year_1["surtax"] == 76_00            # 3.8% of 5,000 - 3,000
        year_2 = solve(a_return("single", **others, **{term: 30_000_00, carried: 27_000_00}))
        assert year_2["netShort"] + year_2["netLong"] == 3_000_00
        check(year_2, againstIncome=0, carryShort=0, carryLong=0, income=308_000_00)
        assert year_2["surtax"] == 304_00           # 3.8% of 5,000 + 3,000


def test_capital_loss_publication():
    """IRS Pub. 550 and 544, the Sampsons: a joint return with a $7,000 loss deducts
    $3,000 and carries $4,000; with a $2,000 loss it carries nothing."""
    for taxable in (26_000_00, 2_000_00):
        for term, carry in (("short", "carryShort"), ("long", "carryLong")):
            wages = taxable + 3_000_00 + DEDUCTION["joint"]
            check(solve(a_return("joint", wages=wages, **{term: -7_000_00})),
                  taxable=taxable, againstIncome=3_000_00, **{carry: 4_000_00})
            check(solve(a_return("joint", wages=wages, **{term: -2_000_00})),
                  againstIncome=2_000_00, carryShort=0, carryLong=0)


def test_wash_sale_publication():
    """IRS Pub. 550, Wash Sales."""
    result = a_sale("2026-06-01", [lot("X", "2026-01-05", 100, 1_000_00, 750_00)],
                    [buy("new", "2026-06-20", 100)])
    check(result["sold"][0], gain=-250_00, disallowed=250_00, counts=0)
    assert result["basis"] == [{"id": "new", "shares": 100_000, "added": 250_00, "lost": 0}]

    # Less stock bought than sold.
    result = a_sale("2024-01-04", [lot("Sep", "2023-09-24", 100, 5_000_00, 4_000_00)],
                    [buy("Dec 21", "2023-12-21", 50), buy("Dec 28", "2023-12-28", 25)])
    assert result["sold"] == [{"id": "Sep", "long": False, "gain": -1_000_00,
                               "disallowed": 750_00, "counts": -250_00}]
    assert result["basis"] == [
        {"id": "Dec 21", "shares": 50_000, "added": 500_00, "lost": 0},
        {"id": "Dec 28", "shares": 25_000, "added": 250_00, "lost": 0}]

    # More stock bought than sold, on each of four days after the sale.
    result = a_sale("2024-02-01", [lot("Sep", "2023-09-24", 100, 5_000_00, 4_000_00)],
                    [buy(f"Feb {day}", f"2024-02-{day}", 50) for day in (15, 13, 12, 14)])
    check(result["sold"][0], disallowed=1_000_00, counts=0)
    assert result["basis"] == [
        {"id": "Feb 12", "shares": 50_000, "added": 500_00, "lost": 0},
        {"id": "Feb 13", "shares": 50_000, "added": 500_00, "lost": 0}]


def test_wash_sale_regulations():
    """Treas. Reg. 1.1091-1(h) Examples 1 to 3 and 1.1091-2(a) Examples 1 and 2:
    (sold on, acquired on, shares, cost, proceeds,
    [(replacement bought on, shares, price, basis in the end)])."""
    for day, acquired, shares, cost, proceeds, purchases in (
            ("1955-01-03", "1954-12-01", 100, 10_000_00, 9_000_00,
             [("1954-12-15", 100, 9_000_00, 10_000_00)]),
            ("1955-01-03", "1954-09-21", 100, 5_000_00, 4_000_00,
             [("1954-12-21", 50, 2_750_00, 3_250_00), ("1954-12-27", 25, 1_125_00, 1_375_00)]),
            ("1956-02-01", "1954-09-15", 100, 5_000_00, 4_000_00,
             [("1956-02-15", 50, 2_000_00, 2_500_00), ("1956-02-16", 50, 2_000_00, 2_500_00),
              ("1956-02-17", 50, 2_000_00, 2_000_00), ("1956-02-18", 50, 2_000_00, 2_000_00)]),
            ("1955-01-15", "1935-01-01", 1, 100_00, 80_00, [("1955-02-01", 1, 90_00, 110_00)]),
            ("1955-01-15", "1935-01-01", 1, 100_00, 80_00, [("1955-02-01", 1, 70_00, 90_00)])):
        result = a_sale(day, [lot("old", acquired, shares, cost, proceeds)],
                        [buy(when, when, count) for when, count, _, _ in purchases])
        added = {entry["id"]: entry["added"] for entry in result["basis"]}
        for when, _, price, basis in purchases:
            assert price + added.get(when, 0) == basis
        assert result["sold"][0]["disallowed"] == sum(added.values())


def test_ira_ruling():
    """Rev. Rul. 2008-5: the IRA's purchase disallows the loss and adds no basis."""
    result = a_sale("2007-12-20", [lot("X", "2007-01-10", 100, 1_000_00, 600_00)],
                    [buy("IRA", "2007-12-21", 100, ira=True)])
    check(result["sold"][0], disallowed=400_00, counts=0)
    assert result["basis"] == [{"id": "IRA", "shares": 100_000, "added": 0, "lost": 400_00}]


def test_holding_period_ruling():
    """Rev. Rul. 66-7, for a year: an asset acquired on the last day of a month is
    long-term from the first day of the 13th month after it; any other is from the
    day after the same date of the next year."""
    acquired = date(2019, 1, 1)
    while acquired < date(2034, 1, 1):
        next_day = acquired + timedelta(days=1)
        if next_day.day == 1:
            first = date(acquired.year + 1 + acquired.month // 12, acquired.month % 12 + 1, 1)
        else:
            first = date(acquired.year + 1, acquired.month, acquired.day) + timedelta(days=1)
        assert not over_a_year(acquired, first - timedelta(days=1)), acquired
        assert over_a_year(acquired, first), acquired
        acquired = next_day
    for bought, sold, long in (("2023-02-28", "2024-02-29", False), ("2023-02-28", "2024-03-01", True),
                               ("2024-02-28", "2025-02-28", False), ("2024-02-28", "2025-03-01", True),
                               ("2024-02-29", "2025-02-28", False), ("2024-02-29", "2025-03-01", True),
                               ("2025-07-15", "2026-07-15", False), ("2025-07-15", "2026-07-16", True),
                               ("2025-12-31", "2026-12-31", False), ("2025-12-31", "2027-01-01", True)):
        assert a_sale(sold, [lot("a", bought, 1, 0, 1)], [])["sold"][0]["long"] is long


# -------------------------------------------------------------- worked by hand

def test_maximum_rates():
    # The 0% band exactly full, then $1 over at 15%, by either kind of gain.
    for extra in (0, 1_00):
        room = 98_900_00 + extra
        for gain in (dict(long=room), dict(dividends=room, qualified=room)):
            check(solve(a_return("joint", wages=32_200_00, **gain)), regular=extra * 15 // 100)
    # $1,900 between the end of the 0% band and the end of the 12% bracket: 15%
    # would give 11,372 + 285, so the ordinary tax of 11,600 is the limit.
    check(solve(a_return("joint", wages=131_100_00, long=1_900_00)), regular=11_600_00)
    # Short-term gain, and dividends that are not qualified, are ordinary income.
    check(solve(a_return("joint", wages=32_200_00, short=50_000_00, dividends=50_800_00)),
          regular=11_600_00)
    # A net short-term loss comes off the gain: 98,900 of 100,000 is left at 0%.
    check(solve(a_return("joint", wages=32_200_00, long=100_000_00, short=-1_100_00)), regular=0)


def test_minimum_tax():
    # Taxable income 1,167,800: 167,800 ordinary, 1,000,000 gain above it.
    #   regular  11,600 + 22% of 67,000 = 26,340
    #            15% of (613,700 - 167,800) + 20% of (1,167,800 - 613,700) = 177,705
    #   minimum  exemption 140,200 - 100,000 = 40,200, excess 1,159,800
    #            26% of 159,800 = 41,548, plus the same 177,705
    #   surtax   3.8% of (1,200,000 - 250,000)
    check(solve(a_return("joint", wages=200_000_00, long=1_000_000_00)),
          regular=204_045_00, minimum=15_208_00, surtax=36_100_00, total=255_353_00)
    # More gain than taxable income, and no exemption left.
    #   regular  15% of 514,800 + 20% of (1,977,800 - 613,700) = 350,040
    #   minimum  26% of 10,000 + 15% of 514,800 + 20% of (2,000,000 - 613,700) = 357,080
    check(solve(a_return("joint", wages=10_000_00, long=2_000_000_00)),
          regular=350_040_00, minimum=7_040_00, surtax=66_880_00, total=423_960_00)


def test_carryovers():
    for amounts, allowed, short, long in (
            (dict(short=-5_000_00, long=-4_000_00), 3_000_00, 2_000_00, 4_000_00),
            (dict(short=-1_000_00, long=-8_000_00), 3_000_00, 0, 6_000_00),
            (dict(short=2_000_00, long=-10_000_00), 3_000_00, 0, 5_000_00),
            (dict(short=-10_000_00, long=4_000_00), 3_000_00, 3_000_00, 0),
            (dict(short=1_000_00, carriedShort=9_000_00, long=500_00, carriedLong=700_00),
             3_000_00, 5_000_00, 200_00),
            (dict(short=5_000_00, long=-5_000_00), 0, 0, 0)):
        check(solve(a_return("joint", wages=100_000_00, **amounts)),
              againstIncome=allowed, carryShort=short, carryLong=long)
    # Taxable income of $1,000 before the loss: only $1,000 of it is used up.
    check(solve(a_return("joint", wages=33_200_00, short=-10_000_00)),
          income=30_200_00, taxable=0, againstIncome=3_000_00, carryShort=9_000_00)
    # Below zero before the loss: none is (IRS information letter 2009-0201).
    check(solve(a_return("joint", short=-10_000_00)), income=-3_000_00, taxable=0,
          againstIncome=3_000_00, carryShort=10_000_00, total=0)
    # The same for a loss within the $3,000.
    check(solve(a_return("single", wages=16_600_00, short=-400_00, long=-1_600_00)),
          againstIncome=2_000_00, carryShort=0, carryLong=1_500_00)


def test_surtax():
    # The loss allowed cannot take investment income below zero.
    check(solve(a_return("single", wages=300_000_00, interest=1_000_00, long=-9_000_00)), surtax=0)
    # The lesser of investment income and income above the threshold.
    check(solve(a_return("joint", wages=249_000_00, interest=1_000_00)), surtax=0)
    check(solve(a_return("joint", wages=249_000_00, interest=1_100_00)), surtax=3_80)
    check(solve(a_return("joint", wages=251_000_00, interest=1_100_00)), surtax=41_80)


def test_rounding():
    halves = range(6)
    assert [cents(Fraction(n, 2)) for n in halves] == [0, 1, 1, 2, 2, 3]
    assert [cents(n, 2) for n in halves] == [0, 1, 1, 2, 2, 3]
    assert cents(Fraction(1499, 1000)) == cents(1499, 1000) == 1
    assert cents(Fraction(1501, 1000)) == cents(1501, 1000) == 2
    # 37% of 50 cents is 18.5 and 3.8% of $2.50 is 9.5: each rounds up, but the
    # total is exactly 28 cents above the base tax of the bracket.
    check(solve(a_return("joint", wages=800_898_00, interest=2_50)), taxable=768_700_50,
          regular=206_583_69, minimum=0, surtax=10, total=206_583_78)
    # A loss of $1.00 over three purchases of a third each, and of 1 cent over two.
    result = a_sale("2026-05-01", [lot("a", "2026-01-01", 3, 1_00, 0)],
                    [buy(name, "2026-05-02", 1) for name in "xyz"])
    assert [entry["added"] for entry in result["basis"]] == [33, 34, 33]
    result = a_sale("2026-05-01", [lot("a", "2026-01-01", 2, 1, 0)],
                    [buy(name, "2026-05-02", 1) for name in "xy"])
    assert [entry["added"] for entry in result["basis"]] == [1, 0]
    assert result["sold"][0]["disallowed"] == 1


def test_wash_sale_order():
    # The window: 30 days each way, both ends included, and the day of the sale.
    days = ("2026-02-12", "2026-02-13", "2026-03-15", "2026-04-14", "2026-04-15")
    result = a_sale("2026-03-15", [lot("a", "2025-01-01", 10, 10_00, 0)],
                    [buy(day, day, 1) for day in days])
    assert [entry["id"] for entry in result["basis"]] == list(days[1:4])
    # Loss lots by their own acquisition date, gains and break-even lots never,
    # each group on its own, and ties in the order of the input.
    result = a_sale("2026-03-15", [
        lot("late", "2025-06-01", 10, 200_00, 100_00), lot("gain", "2024-01-01", 10, 1_00, 100_00),
        lot("early", "2025-01-01", 10, 300_00, 100_00), lot("even", "2024-01-01", 10, 1_00, 1_00),
        lot("tie", "2025-01-01", 10, 400_00, 100_00), lot("other", "2020-01-01", 1, 2_00, 1_00, "N"),
    ], [
        buy("b", "2026-03-20", 5, ira=True), buy("c", "2026-03-20", 8), buy("a", "2026-03-01", 3),
        buy("n", "2026-03-10", 4, group="N"), buy("unrelated", "2026-03-10", 4, group="O"),
    ])
    assert [entry["id"] for entry in result["sold"]] == ["late", "gain", "early", "even", "tie", "other"]
    assert [entry["disallowed"] for entry in result["sold"]] == [0, 0, 200_00, 0, 180_00, 1_00]
    assert [entry["long"] for entry in result["sold"]] == [False, True, True, True, True, True]
    assert result["basis"] == [
        {"id": "a", "shares": 3_000, "added": 60_00, "lost": 0},
        {"id": "n", "shares": 1_000, "added": 1_00, "lost": 0},
        {"id": "b", "shares": 5_000, "added": 0, "lost": 100_00},
        {"id": "c", "shares": 8_000, "added": 40_00 + 180_00, "lost": 0}]


# ------------------------------------------------------ against other methods

def nearest(amount):
    return math.floor(amount + Fraction(1, 2))


def by_schedule(status, amount):
    bottom, base, percent = [row for row in SCHEDULES[status] if row[0] <= amount][-1]
    return base + Fraction(percent, 100) * (amount - bottom)


def by_the_statute(case):
    """The return in the order and the words of the statute."""
    status = case["status"]
    zero_top, fifteen_top = {"joint": (98_900_00, 613_700_00), "single": (49_450_00, 545_500_00),
                             "head": (66_200_00, 579_600_00)}[status]
    exemption, phaseout, threshold = ((140_200_00, 1_000_000_00, 250_000_00) if status == "joint"
                                      else (90_100_00, 500_000_00, 200_000_00))
    # s.1222(5) to (8), with the carryovers of s.1212(b)(1)
    short = case["short"] - case["carriedShort"]
    long = case["long"] - case["carriedLong"]
    short_gain, short_loss = max(short, 0), max(-short, 0)
    long_gain, long_loss = max(long, 0), max(-long, 0)
    # s.1211(b): losses to the extent of the gains, plus $3,000 or the excess
    gains, losses = short_gain + long_gain, short_loss + long_loss
    allowed = min(3_000_00, losses - gains) if losses > gains else 0
    deductible = min(losses, gains) + allowed
    gross = case["wages"] + case["interest"] + case["dividends"] + gains
    agi = gross - deductible
    negative_or_not = agi - DEDUCTION[status]
    # s.1212(b)(2), and what it uses up: short-term losses first
    treated_as_gain = max(min(allowed, negative_or_not + allowed), 0)
    left_short = max(short_loss - long_gain, 0)
    left_long = max(long_loss - short_gain, 0)
    off_short = min(treated_as_gain, left_short)
    # s.1(h)(1), with no 25% or 28% gain: net capital gain and adjusted net
    # capital gain are the same amount
    ti = max(negative_or_not, 0)
    ncg = max(long_gain - short_loss, 0) + case["qualified"]
    a = max(ti - ncg, 0)
    excess_b = max(min(ti, zero_top) - max(ti - ncg, 0), 0)
    b = min(ncg, ti, excess_b)
    excess_c = max(min(ti, fifteen_top) - (a + b), 0)
    c = min(min(ncg, ti) - b, excess_c)
    d = min(ncg, ti) - (b + c)
    regular = min(by_schedule(status, ti),
                  by_schedule(status, a) + Fraction(15 * c + 20 * d, 100))
    # s.55(b)(1), (b)(3) and (d)
    exemption = max(exemption - Fraction(max(agi - phaseout, 0), 2), 0)
    te = max(agi - exemption, 0)

    def first_sentence(amount):
        return Fraction(26, 100) * amount + Fraction(2, 100) * max(amount - 244_500_00, 0)

    b = min(ncg, te, excess_b)
    c = min(min(ncg, te) - b, excess_c)
    d = min(ncg, te) - (b + c)
    tentative = min(first_sentence(te), first_sentence(te - min(te, ncg))
                    + Fraction(15, 100) * c + Fraction(20, 100) * d)
    minimum = max(tentative - regular, 0)
    # s.1411(a)(1), (c)(1)
    net_investment = case["interest"] + case["dividends"] + max(gains - losses, 0) - allowed
    surtax = Fraction(38, 1000) * min(max(net_investment, 0), max(agi - threshold, 0))
    return {
        "netShort": short, "netLong": long, "againstIncome": allowed,
        "carryShort": left_short - off_short, "carryLong": left_long - (treated_as_gain - off_short),
        "income": agi, "taxable": ti, "regular": nearest(regular), "minimum": nearest(minimum),
        "surtax": nearest(surtax), "total": nearest(regular + minimum + surtax)}


def random_return(rng):
    def amount(top):
        return rng.choice((0, rng.randrange(1, 10_00), rng.randrange(top), rng.randrange(top)))

    size = rng.choice((4_000_00, 60_000_00, 700_000_00, 3_000_000_00))
    dividends = amount(size)
    case = a_return(
        rng.choice(("joint", "single", "head")), wages=amount(size), interest=amount(size // 4),
        dividends=dividends, qualified=rng.choice((0, dividends, rng.randrange(dividends + 1))),
        short=rng.choice((1, -1)) * amount(size), long=rng.choice((1, -1)) * amount(size),
        carriedShort=rng.choice((0, 0, amount(size))), carriedLong=rng.choice((0, 0, amount(size))))
    if rng.randrange(2):
        # Move the wages so that an income lands on a threshold, or a cent off it.
        law = LAW[case["status"]]
        tops = [top for table in (law.ordinary, law.gains) for _, top, _ in table[:-1]]
        target = rng.choice([0, *(top + law.deduction for top in (0, *tops)), law.exemption, law.phaseout,
                             law.phaseout + 2 * law.exemption, law.surtax_above, law.exemption + 244_500_00])
        case["wages"] = max(0, case["wages"] + target + rng.randrange(-1, 2) - solve(case)["income"])
    return case


def test_returns_against_the_statute():
    rng = random.Random(1212)
    seen = dict.fromkeys(("minimum", "surtax", "capped", "partly used", "small loss carried"), 0)
    for _ in range(30_000):
        case = random_return(rng)
        result, expected = solve(case), by_the_statute(case)
        assert result == expected, (case, result, expected)
        assert all(type(value) is int for value in result.values())
        loss = max(0, -result["netShort"] - result["netLong"])
        used = loss - result["carryShort"] - result["carryLong"]
        assert 0 <= used <= result["againstIncome"]
        ordinary = nearest(by_schedule(case["status"], result["taxable"]))
        gain = case["qualified"] or result["netLong"] > 0
        seen["minimum"] += result["minimum"] > 0
        seen["surtax"] += result["surtax"] > 0
        seen["capped"] += bool(gain) and 0 < result["regular"] == ordinary
        seen["partly used"] += 0 < used < result["againstIncome"]
        seen["small loss carried"] += loss <= 3_000_00 and used < loss
    assert min(seen.values()) > 100, seen


def one_share_at_a_time(case):
    """Reg. 1.1091-1 with a queue of single shares (here, thousandths of one)."""
    day = date.fromisoformat(case["date"])
    in_order = sorted(range(len(case["bought"])),
                      key=lambda j: (date.fromisoformat(case["bought"][j]["date"]), j))
    queues, taken = {}, {}
    for j in in_order:
        purchase = case["bought"][j]
        came = date.fromisoformat(purchase["date"])
        if day - timedelta(days=30) <= came <= day + timedelta(days=30):
            queues.setdefault(purchase["group"], []).extend([j] * purchase["shares"])
    disallowed = {}
    for i in sorted(range(len(case["sold"])), key=lambda i: (case["sold"][i]["acquired"], i)):
        sold, sofar = case["sold"][i], 0
        queue, loss = queues.get(sold["group"], []), sold["cost"] - sold["proceeds"]
        for count in range(1, sold["shares"] + 1 if loss > 0 else 1):
            if queue:
                upto = nearest(Fraction(loss * count, sold["shares"]))
                shares, part = taken.get(queue[0], (0, 0))
                taken[queue.pop(0)] = (shares + 1, part + upto - sofar)
                sofar = upto
        disallowed[i] = sofar
    return {
        "sold": [{
            "id": sold["id"],
            "long": over_a_year(date.fromisoformat(sold["acquired"]), day),
            "gain": sold["proceeds"] - sold["cost"],
            "disallowed": disallowed[i],
            "counts": sold["proceeds"] - sold["cost"] + disallowed[i],
        } for i, sold in enumerate(case["sold"])],
        "basis": [{
            "id": case["bought"][j]["id"],
            "shares": taken[j][0],
            "added": 0 if case["bought"][j]["ira"] else taken[j][1],
            "lost": taken[j][1] if case["bought"][j]["ira"] else 0,
        } for j in in_order if j in taken]}


def random_sale(rng):
    day = date(2026, 1, 1) + timedelta(days=rng.randrange(365))
    top = rng.choice((5, 1_000, 5_000_00))

    def ago(most):
        return (day - timedelta(days=rng.randrange(most))).isoformat()

    return {
        "kind": "sale", "date": day.isoformat(),
        "sold": [{"id": f"s{i}", "group": rng.choice("AAB"), "acquired": ago(rng.choice((4, 800))),
                  "shares": rng.randrange(1, 40), "cost": rng.randrange(top), "proceeds": rng.randrange(top)}
                 for i in range(rng.randrange(1, 7))],
        "bought": [{"id": f"b{j}", "group": rng.choice("AAB"),
                    "date": (day + timedelta(days=rng.choice((-31, -30, 0, 30, 31, rng.randrange(-40, 41))))
                             ).isoformat(),
                    "shares": rng.randrange(1, 40), "ira": rng.randrange(10) < 3}
                   for j in range(rng.randrange(7))]}


def test_sales_one_share_at_a_time():
    rng = random.Random(1091)
    split = 0
    for _ in range(10_000):
        case = random_sale(rng)
        result, expected = solve(case), one_share_at_a_time(case)
        assert result == expected, (case, result, expected)
        assert (sum(entry["disallowed"] for entry in result["sold"])
                == sum(entry["added"] + entry["lost"] for entry in result["basis"]))
        split += any(0 < entry["disallowed"] < -entry["gain"] for entry in result["sold"])
    assert split > 1_000


# -------------------------------------------------------------- the file itself

def test_later_year():
    """Married, $150,000 of wages and a $10,000 long-term profit; a lot with a $12,000 loss."""
    now = a_return("joint", wages=150_000_00, long=10_000_00)
    lots = [lot("a", "2020-01-02", 100, 20_000_00, 8_000_00)]

    def later(bought, year, worth=25_000_00):
        sale = {"kind": "sale", "date": "2026-10-01", "sold": lots, "bought": bought}
        return solve({"kind": "later", "now": now, "sale": sale, "later": year, "worth": worth})

    # The loss saves 15% of 10,000 and 22% of the 2,000 left over: 1,500 + 440. Later
    # 12,000 more profit is taxed at 15%, or at nothing under the standard deduction.
    working, retired = a_return("joint", wages=150_000_00), a_return("joint", wages=5_000_00)
    check(later([], working), saved=1_940_00, owed=1_800_00)
    check(later([], retired), saved=1_940_00, owed=0)

    # 40 of the 100 shares are bought back: 4,800 of the loss is blocked, and 7,200
    # counts. In an IRA it is gone. In an ordinary account it comes off the later profit.
    check(later([buy("b", "2026-10-05", 40, ira=True)], working), saved=1_080_00, owed=1_800_00)
    check(later([buy("b", "2026-10-05", 40)], working), saved=1_080_00, owed=1_080_00)

    # Without the 10,000 profit only 3,000 of the loss is used, at 22%. The other
    # 9,000 is carried and cancels all but 3,000 of the extra profit.
    now = a_return("joint", wages=150_000_00)
    check(later([], working), saved=660_00, owed=450_00)


def test_command_line():
    rng = random.Random(1)
    cases = [rng.choice((random_return, random_sale))(rng) for _ in range(200)]
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, "cases.json"), Path(folder, "results.json")
        command = [sys.executable, str(SCRIPT), str(source), str(target)]
        source.write_text(json.dumps(cases), encoding="utf-8")
        subprocess.run(command, check=True)
        assert json.loads(target.read_text(encoding="utf-8")) == [solve(case) for case in cases]
        target.unlink()
        source.write_text(json.dumps([a_return("joint", wages=12345)]).replace("12345", "123.45"),
                          encoding="utf-8")
        refused = subprocess.run(command, capture_output=True, text=True)
        assert refused.returncode != 0 and "123.45 is not a whole number" in refused.stderr
        assert not target.exists()


def test_no_floats():
    """No float literal, no true division and no round() in either file."""
    for file in (SCRIPT, Path(__file__)):
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
            assert not isinstance(node, ast.Div)
            assert not (isinstance(node, ast.Constant) and type(node.value) is float)
            assert not (isinstance(node, ast.Name) and node.id == "round")


if __name__ == "__main__":
    tests = [(name, test) for name, test in globals().items() if name.startswith("test_")]
    for name, test in tests:
        test()
        print("ok", name)
    print(f"{len(tests)} tests passed")
