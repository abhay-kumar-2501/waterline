#!/usr/bin/env python3
"""Independent reference calculation of some US federal tax rules, tax year 2026.

    python3 independent.py cases.json results.json

Reads a JSON array of cases and writes a JSON array of results in the same
order. The results are compared, to the cent, with a separate implementation.
That is only worth something while the two stay independent: this file was
written from the statutes and regulations cited at each step, without sight of
the other code, and it does not follow the IRS forms and worksheets.

Taxes: income is laid out as a line, ordinary income first and the gain taxed
at the maximum rates on top. A rate table gives the rate on the next cent at
every point of the line, and a tax is rate times length, summed over the
stretch of the line it covers.

Wash sales: the shares sold at a loss and the shares acquired in the window are
laid end to end on two lines, and share number n of one line meets share number
n of the other.

Later years: two portfolios are followed, one that sells at a loss and one that
does not, and their tax bills are compared.

Money is whole cents and shares are whole thousandths of a share. Arithmetic is
exact (int and Fraction, never float), and an amount is rounded only once, to
the nearest cent with halves up. Amounts below are written dollars_cents, so
32_200_00 is $32,200.00. Section numbers are those of 26 U.S.C.
"""

import json
import sys
from datetime import date, timedelta
from fractions import Fraction
from typing import NamedTuple


def cents(amount, parts=1):
    """Round amount / parts, exact and not negative, to a cent, halves up."""
    return (2 * amount + parts) // (2 * parts)


# ---------------------------------------------------------------- 2026 figures

NO_TOP = 10**30


def rates(*bands):
    """((percent, top), ...) as ((bottom, top, percent), ...)."""
    bottoms = (0, *(top for _, top in bands))
    return tuple((bottom, top, percent)
                 for bottom, (percent, top) in zip(bottoms, bands))


class Law(NamedTuple):
    deduction: int      # s.63(c), standard deduction
    ordinary: tuple     # s.1(j)(2)
    gains: tuple        # s.1(h)(1), with the bands of s.1(j)(5)
    exemption: int      # s.55(d), alternative minimum tax exemption
    phaseout: int       # s.55(d), income above which the exemption shrinks
    surtax_above: int   # s.1411(b)


LAW = {
    "joint": Law(
        deduction=32_200_00,
        ordinary=rates((10, 24_800_00), (12, 100_800_00), (22, 211_400_00),
                       (24, 403_550_00), (32, 512_450_00), (35, 768_700_00),
                       (37, NO_TOP)),
        gains=rates((0, 98_900_00), (15, 613_700_00), (20, NO_TOP)),
        exemption=140_200_00,
        phaseout=1_000_000_00,
        surtax_above=250_000_00),
    "single": Law(
        deduction=16_100_00,
        ordinary=rates((10, 12_400_00), (12, 50_400_00), (22, 105_700_00),
                       (24, 201_775_00), (32, 256_225_00), (35, 640_600_00),
                       (37, NO_TOP)),
        gains=rates((0, 49_450_00), (15, 545_500_00), (20, NO_TOP)),
        exemption=90_100_00,
        phaseout=500_000_00,
        surtax_above=200_000_00),
    "head": Law(
        deduction=24_150_00,
        ordinary=rates((10, 17_700_00), (12, 67_450_00), (22, 105_700_00),
                       (24, 201_750_00), (32, 256_200_00), (35, 640_600_00),
                       (37, NO_TOP)),
        gains=rates((0, 66_200_00), (15, 579_600_00), (20, NO_TOP)),
        exemption=90_100_00,
        phaseout=500_000_00,
        surtax_above=200_000_00),
}

MINIMUM_RATES = rates((26, 244_500_00), (28, NO_TOP))   # s.55(b)(1)(A)
PHASEOUT_RATE = Fraction(50, 100)                       # s.55(d)
SURTAX_RATE = Fraction(38, 1000)                        # s.1411(a)(1)
LOSS_LIMIT = 3_000_00                                   # s.1211(b)(1)


# --------------------------------------------------------------------- returns

def tax(table, start, end):
    """The exact tax on the stretch of the income line from start to end."""
    percent_cents = sum(percent * (min(end, top) - max(start, bottom))
                        for bottom, top, percent in table
                        if bottom < end and start < top)
    return Fraction(percent_cents, 100)


def taxable_excess(law, income):
    """s.55(b)(1)(B), (d): minimum taxable income beyond the exemption."""
    shrunk = PHASEOUT_RATE * max(0, income - law.phaseout)
    return max(0, income - max(0, law.exemption - shrunk))


def solve_return(case):
    law = LAW[case["status"]]
    interest, dividends = case["interest"], case["dividends"]
    qualified = case["qualified"]
    if not 0 <= qualified <= dividends:
        raise ValueError("qualified dividends must be a part of the dividends")
    if case["carriedShort"] < 0 or case["carriedLong"] < 0:
        raise ValueError("a loss carried in must be given as a positive amount")

    # s.1212(b)(1): a loss carried in is a loss of this year, of its own kind.
    # s.1222(5) to (8): short-term and long-term results are netted apart.
    net_short = case["short"] - case["carriedShort"]
    net_long = case["long"] - case["carriedLong"]
    net = net_short + net_long

    # s.1211(b): beyond the gains, losses are allowed up to $3,000 a year.
    allowed = min(LOSS_LIMIT, max(0, -net))

    # s.62, s.63(b). "balance" is taxable income before it is floored at zero:
    # negative when the deductions are more than the gross income.
    net_gain = max(0, net)
    income = case["wages"] + interest + dividends + net_gain - allowed
    balance = income - law.deduction
    taxable = max(0, balance)

    # s.1212(b)(2): the loss allowed counts as a short-term gain when the
    # carryovers are worked out, but only up to "adjusted taxable income":
    # taxable income, negative if need be, with the allowed loss added back (the
    # s.151 deduction, also added back, is zero here). So a loss that had no
    # income to reduce is carried on. This is read as never less than zero, and
    # as holding for net losses of $3,000 or less as well, though s.1222(10)
    # taken to the letter would leave those no "net capital loss" to carry.
    used = min(allowed, max(0, balance + allowed))
    short_side = net_short + used
    carry_short = max(0, -short_side - max(0, net_long))
    carry_long = max(0, -net_long - max(0, short_side))

    # s.1222(11), s.1(h)(3) and (11): net capital gain is net long-term gain
    # beyond net short-term loss, and qualified dividends are added to it.
    gain = max(0, max(0, net_long) - max(0, -net_short)) + qualified

    # s.1(h)(1): the gain sits on top of the line, over the ordinary income. The
    # tax is never more than the ordinary rates give on the whole line.
    base = max(0, taxable - gain)
    regular = min(tax(law.ordinary, 0, taxable),
                  tax(law.ordinary, 0, base) + tax(law.gains, base, taxable))

    # s.55(b): the same split, with 26% and 28% as the ordinary rates and no
    # standard deduction (s.56(b)(1)), so minimum taxable income is AGI. For the
    # 0% and 15% bands, s.55(b)(3)(B) and (C) point back to the room the regular
    # tax finds in them. The gain therefore keeps its place on the regular line,
    # from "base" up, while the 26% and 28% bands start from zero. (The statute
    # also ends that room at regular taxable income. With no deduction but the
    # standard one that never cuts anything off; the tests check it.)
    excess = taxable_excess(law, income)
    excess_gain = min(gain, excess)
    tentative = min(tax(MINIMUM_RATES, 0, excess),
                    tax(MINIMUM_RATES, 0, excess - excess_gain)
                    + tax(law.gains, base, base + excess_gain))
    minimum = max(0, tentative - regular)

    # s.1411(a)(1), (c)(1); Reg. 1.1411-4(d), (f)(4): the loss allowed against
    # other income comes off interest and dividends, down to zero at most.
    investment = max(0, interest + dividends + net_gain - allowed)
    surtax = SURTAX_RATE * min(investment, max(0, income - law.surtax_above))

    return {
        "netShort": net_short,
        "netLong": net_long,
        "againstIncome": allowed,
        "carryShort": carry_short,
        "carryLong": carry_long,
        "income": income,
        "taxable": taxable,
        "regular": cents(regular),
        "minimum": cents(minimum),
        "surtax": cents(surtax),
        "total": cents(regular + minimum + surtax),
    }


# ----------------------------------------------------------------------- sales

def over_a_year(acquired, sold):
    """s.1222: held for more than one year (Rev. Rul. 66-7, Rev. Rul. 70-598).

    The count starts on the day after the acquisition, and the year is over when
    that date comes round again. A count that starts on February 29 has no such
    date the next year, and compared this way it is over on March 1.
    """
    first = acquired + timedelta(days=1)
    return ((sold.year, sold.month, sold.day)
            >= (first.year + 1, first.month, first.day))


def end_to_end(items, order):
    """Lay out the shares of items, in order, on one line for each group.

    Returns {group: [(start, end, index of the item), ...]}.
    """
    lines = {}
    for index in order:
        line = lines.setdefault(items[index]["group"], [])
        start = line[-1][1] if line else 0
        line.append((start, start + items[index]["shares"], index))
    return lines


def solve_sale(case):
    day = date.fromisoformat(case["date"])
    sold, bought = case["sold"], case["bought"]
    if any(lot["shares"] <= 0 for lot in sold) or any(b["shares"] < 0 for b in bought):
        raise ValueError("share counts must be positive")
    acquired = [date.fromisoformat(lot["acquired"]) for lot in sold]
    arrived = [date.fromisoformat(b["date"]) for b in bought]
    gains = [lot["proceeds"] - lot["cost"] for lot in sold]

    # s.1091(a): only losses, and only acquisitions from 30 days before the sale
    # to 30 days after it. Reg. 1.1091-1(b), (c), (d): each side is taken in the
    # order of acquisition. sorted() leaves ties in the order of the input.
    losses = sorted((i for i, gain in enumerate(gains) if gain < 0),
                    key=acquired.__getitem__)
    window = sorted((j for j, came in enumerate(arrived)
                     if abs((came - day).days) <= 30),
                    key=arrived.__getitem__)

    # Reg. 1.1091-1(c), (d), (e): share for share, each acquired share used once.
    # A part of a lot's loss is the difference between the rounded loss up to its
    # end and up to its start, so the parts add up to the rounded whole.
    disallowed = [0] * len(sold)
    matched = [0] * len(bought)
    moved = [0] * len(bought)
    replacements = end_to_end(bought, window)
    for group, lots in end_to_end(sold, losses).items():
        for lot_start, lot_end, i in lots:
            for came_start, came_end, j in replacements.get(group, ()):
                start, end = max(lot_start, came_start), min(lot_end, came_end)
                if start < end:
                    loss, shares = -gains[i], sold[i]["shares"]
                    part = (cents(loss * (end - lot_start), shares)
                            - cents(loss * (start - lot_start), shares))
                    disallowed[i] += part
                    moved[j] += part
                    matched[j] += end - start

    # s.1091(d): the disallowed loss goes into the basis of the new shares. If an
    # IRA acquired them it does not, and it is lost (Rev. Rul. 2008-5).
    return {
        "sold": [{
            "id": lot["id"],
            "long": over_a_year(acquired[i], day),
            "gain": gains[i],
            "disallowed": disallowed[i],
            "counts": gains[i] + disallowed[i],
        } for i, lot in enumerate(sold)],
        "basis": [{
            "id": bought[j]["id"],
            "shares": matched[j],
            "added": 0 if bought[j]["ira"] else moved[j],
            "lost": moved[j] if bought[j]["ira"] else 0,
        } for j in window if matched[j]],
    }


# --------------------------------------------------------------- a later year

def solve_later(case):
    """What selling at a loss now does to this year's tax, and to a later year's.

    Two portfolios are followed that differ in one thing. The first keeps its
    shares until the later year. The second sells them now, puts the same money
    into new shares the same day, and sells those in the later year. So its cost
    is what the old shares sold for, with every loss that s.1091(d) moved into a
    purchase on top, and any loss its own year could not use is carried along
    (s.1212(b)). In the later year all shares are worth the same to both.
    """
    now, sale, later = case["now"], case["sale"], case["later"]
    outcome = solve_sale(sale)
    counts = {True: 0, False: 0}
    for lot in outcome["sold"]:
        counts[lot["long"]] += lot["counts"]
    this_year = solve_return({**now, "short": now["short"] + counts[False],
                              "long": now["long"] + counts[True]})

    old_cost = sum(lot["cost"] for lot in sale["sold"])
    new_cost = (sum(lot["proceeds"] for lot in sale["sold"])
                + sum(bought["added"] for bought in outcome["basis"]))
    keeps = {**later, "long": later["long"] + case["worth"] - old_cost}
    swaps = {**later, "long": later["long"] + case["worth"] - new_cost,
             "carriedShort": later["carriedShort"] + this_year["carryShort"],
             "carriedLong": later["carriedLong"] + this_year["carryLong"]}
    return {
        "saved": solve_return(now)["total"] - this_year["total"],
        "owed": solve_return(swaps)["total"] - solve_return(keeps)["total"],
    }


# ---------------------------------------------------------------- command line

SOLVERS = {"return": solve_return, "sale": solve_sale, "later": solve_later}


def solve(case):
    return SOLVERS[case["kind"]](case)


def refuse(number):
    raise ValueError(f"{number} is not a whole number")


def main(arguments):
    if len(arguments) != 2:
        sys.exit("usage: python3 independent.py cases.json results.json")
    with open(arguments[0], encoding="utf-8") as file:
        cases = json.load(file, parse_float=refuse, parse_constant=refuse)
    results = []
    for number, case in enumerate(cases):
        try:
            results.append(solve(case))
        except Exception as error:
            raise ValueError(f"case {number} of the input cannot be solved") from error
    with open(arguments[1], "w", encoding="utf-8") as file:
        json.dump(results, file, separators=(",", ":"))
        file.write("\n")


if __name__ == "__main__":
    main(sys.argv[1:])
