#!/usr/bin/env python3
"""Checks plans for moving a portfolio over several years, without using the site's planner.

    python3 plans.py plans.json [bounds]

Each plan is replayed from its share counts alone: every sale, purchase, date, cash balance and tax return is worked out
again, with the tax from independent.py, and compared to the cent with what the plan claims. Shares are whole thousandths
and prices are fractions, so nothing is lost on the way.

Then a separate model, written in dollars held rather than shares traded, is given to a different solver (SCIP). It may
use fractions of a share and trades of any size, so no real plan can do better than its answer. A plan is only as good
as it says when its own score is within the distance it claims from that answer. How much room that comparison leaves is
worked out in `room`.

The second part needs `pip install ortools`. Without it, only the replay runs. It takes a few seconds a plan, so for a long
list of plans `bounds` says how many of them, spread evenly, it should look at. WORKERS=2 keeps it to two processes.
"""

import itertools
import json
import math
import os
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
from fractions import Fraction

from independent import cents, over_a_year, solve_return

try:
    from ortools.linear_solver import pywraplp
except ImportError:
    pywraplp = None

SHARE = 1000
SMALLEST_SALE, SMALLEST_PURCHASE = 2_500_00, 1_000_00
# Funds that copy the same index and share classes of one company count as the same thing for the 30-day rule. Written down
# from the funds' own descriptions, for everything that can turn up in a check.
SAME = {ticker: line.split()[0] for line in (
    "SPY VOO IVV SPYM SPLG VFIAX FXAIX SWPPX", "VTI VTSAX", "SPSM IJR", "SPAB AGG SCHZ FXNAX", "BND VBTLX", "VEA VTMGX",
    "VXUS VTIAX", "VWO VEMAX", "QQQ QQQM", "GOOGL GOOG", "MDY IJH", "SPTL VGLT") for ticker in line.split()}
# Which fund each index fund stands in for. Only its price history is used, for funds that have none here.
LIKE = {ticker: line.split()[0] for line in (
    "SPY VOO IVV SPYM SPLG VFIAX FXAIX SWPPX VTI VTSAX FSKAX SWTSX FZROX ITOT SCHB SCHX VV IWB",
    "SPDW VEA VTMGX VXUS VTIAX IEFA EFA IXUS SCHF FSPSX FTIHX", "SPEM VWO VEMAX IEMG EEM SCHE",
    "IUSB SPAB AGG BND VBTLX SCHZ FXNAX") for ticker in line.split()}
# Days on which the New York Stock Exchange was or will be closed, from its published calendars.
CLOSED = {date.fromisoformat(d) for d in """
    2023-01-02 2023-01-16 2023-02-20 2023-04-07 2023-05-29 2023-06-19 2023-07-04 2023-09-04 2023-11-23 2023-12-25
    2024-01-01 2024-01-15 2024-02-19 2024-03-29 2024-05-27 2024-06-19 2024-07-04 2024-09-02 2024-11-28 2024-12-25
    2025-01-01 2025-01-09 2025-01-20 2025-02-17 2025-04-18 2025-05-26 2025-06-19 2025-07-04 2025-09-01 2025-11-27 2025-12-25
    2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25
    2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24
    2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25
    2029-01-01 2029-01-15 2029-02-19 2030-01-01 2030-01-21 2030-02-18 2031-01-01 2031-01-20 2031-02-17
    2032-01-01 2032-01-19 2032-02-16""".split()}
# What counts against a plan, next to a dollar in the wrong place for a year.
TAX, BONDS_TAXED, BONDS_MISSING, TRADING = 0.05, 0.011, 0.2, 0.0002
BONDS = "IUSB"
# From here on everything counts as being in the right place, and corrections may not cost any tax.
DONE = 0.999
ALLOWED = 3_000_00  # the loss that may be set against other income in a year


def group(ticker):
    return SAME.get(ticker, ticker)


def next_open(day):
    while day.weekday() > 4 or day in CLOSED:
        day += timedelta(days=1)
    return day


def blocks(bought, sold):
    """Section 1091: a loss does not count when the same thing is bought up to 30 days before or after the sale."""
    return abs((bought - sold).days) <= 30


class Case:
    """One case, and the few things every step needs to know about it."""

    def __init__(self, case, market):
        self.case, self.market = case, market
        self.lots = {lot["id"]: {**lot, "bought": date.fromisoformat(lot["bought"])} for lot in case["lots"]}
        if len(self.lots) != len(case["lots"]):
            raise ValueError("two purchases have the same name")
        self.retirement = {}
        for h in case["retirement"]:
            self.retirement[h["ticker"]] = self.retirement.get(h["ticker"], 0) + h["shares"]
        self.recent = [(group(p["ticker"]), date.fromisoformat(p["day"])) for p in case["recent"]]
        self.job = lambda ticker: case["alike"].get(ticker, ticker)
        self.outside, self.inside = case["cash"], case.get("retirementCash", 0)
        self.worth = {i: self.value(lot["ticker"], lot["shares"]) for i, lot in self.lots.items()}
        self.invested = sum(self.worth.values()) + self.outside + self.inside - case["reserve"]
        self.invested += sum(self.value(h["ticker"], h["shares"]) for h in case["retirement"])
        self.target = {t: cents(self.invested * part, 1000) for t, part in case["goal"].items()}
        self.start = date.fromisoformat(case["from"])
        self.days = [date.fromisoformat(y["on"]) for y in case["plan"]["years"]]
        # Money in the wrong place counts until the next trading day, and for a year after the last one.
        self.spans = [(b - a).days / 365 for a, b in zip(self.days, self.days[1:])] + [1]

    def price(self, ticker):
        """Cents for a thousandth of a share, exactly: as the file says, or else the last closing price."""
        known = (self.case.get("prices") or {}).get(ticker)
        return Fraction(known["worth"], known["shares"]) if known else Fraction(self.market[ticker]["close"][-1], SHARE)

    def value(self, ticker, shares):
        exact = self.price(ticker) * shares
        return cents(exact.numerator, exact.denominator)

    def is_losing(self, i):
        return self.worth[i] < self.lots[i]["cost"]

    def base(self, year):
        """The tax return a year would have without the plan.

        Section 1212(b): what a year cannot use of its losses is a loss of the next, of its own kind. That goes on whether or not there
        is a plan, so every return is filed in turn from the year of the prices on, with nothing sold after it.
        """
        r = dict(self.case["year"])
        for now in range(self.start.year, year + 1):
            r["wages"] = self.case["pension"] if now > self.case["lastWages"] else self.case["year"]["wages"]
            if now < year:
                filed = solve_return(r)
                r |= {"short": 0, "long": 0, "carriedShort": filed["carryShort"], "carriedLong": filed["carryLong"]}
        return r

    def swing(self, ticker):
        """How much more a holding moves from quarter to quarter than the S&P 500 fund. At least 1."""
        def spread(t):
            s = self.market[t]
            worth = [None if c is None else c / f for c, f in zip(s["close"], s["factor"])]
            return statistics.stdev(math.log(b / a) for a, b in zip(worth, worth[1:]) if a and b)
        if ticker not in self.market:
            if ticker in LIKE:
                ticker = LIKE[ticker]
            elif len(ticker) == 5 and ticker.isalpha() and ticker.endswith("X"):
                return 1  # a mutual fund
            else:
                known = [spread(t) for t, s in self.market.items() if s["kind"] == "stock"]
                return max(1, statistics.median_high(known) / spread("SPY"))
        return max(1, spread(ticker) / spread("SPY"))

    def blocked_until(self, ticker):
        """The first open day on which none of the purchases known today blocks a loss."""
        on = next_open(self.start)
        while any(g == group(ticker) and blocks(d, on) for g, d in self.recent):
            on = next_open(on + timedelta(days=1))
        return on


def check_dates(c, wrong):
    """The first date waits for losses that count again this year. The others come early in January, a wash-sale window apart."""
    first = next_open(c.start)
    clear = [c.blocked_until(lot["ticker"]) for i, lot in c.lots.items() if c.is_losing(i)]
    expected = [max([first] + [d for d in clear if d.year == first.year])]
    for year in range(first.year + 1, c.case["finish"] + 1):
        expected.append(next_open(max(date(year, 1, 2), expected[0] + timedelta(days=31))))
    if c.days != expected:
        wrong(f"the dates are {', '.join(map(str, c.days))}, not {', '.join(map(str, expected))}")
    if [y["year"] for y in c.case["plan"]["years"]] != [d.year for d in c.days]:
        wrong("a date lies outside its tax year")


def whose(c, wrong):
    """The day of every single purchase, under the row of the plan it belongs to: its own, or that of the small ones it is sold with."""
    # Taxed alike: the same thing, both at a loss or neither, and over a year old on the same dates.
    alike = lambda ticker, losing, bought: (ticker, losing, tuple(over_a_year(bought, d) for d in c.days))
    days = {i: [] for i in c.lots}
    parts = {i: [0, 0, 0] for i in c.lots}
    single, together = {}, {}
    for i, lot in c.lots.items():
        if not lot.get("whole"):
            single.setdefault((lot["ticker"], lot["bought"], lot["shares"], lot["cost"]), []).append(i)
        else:
            together.setdefault(alike(lot["ticker"], c.is_losing(i), lot["bought"]), []).append(i)
    for rows in together.values():
        rows.sort(key=lambda i: c.lots[i]["bought"])
    # The oldest go into the first of the rows that are alike, until it has all its parts.
    for p in sorted(c.case["purchases"], key=lambda p: p["bought"]):
        bought = date.fromisoformat(p["bought"])
        mine = single.get((p["ticker"], bought, p["shares"], p["cost"]))
        rows = together.get(alike(p["ticker"], c.price(p["ticker"]) * p["shares"] < p["cost"], bought), [])
        i = mine.pop() if mine else next((i for i in rows if parts[i][0] < c.lots[i].get("parts", 1)), None)
        if i is None:
            wrong(f"a purchase of {p['ticker']} on {bought} is missing from the plan")
            continue
        days[i].append(bought)
        parts[i] = [a + b for a, b in zip(parts[i], (1, p["shares"], p["cost"]))]
    for i, lot in c.lots.items():
        if parts[i] != [lot.get("parts", 1), lot["shares"], lot["cost"]] or max(days[i], default=None) != lot["bought"]:
            wrong(f"{i} is not the sum of its purchases")
    return days


def replay(c, problems):
    """Walks through the plan, date by date. Returns what the bound is compared with, the plan's own score, and what is left."""
    case, plan = c.case, c.case["plan"]
    wrong = problems.append
    check_dates(c, wrong)
    dates = whose(c, wrong)
    left = {i: lot["shares"] for i, lot in c.lots.items()}
    unpaid = {i: lot["cost"] for i, lot in c.lots.items()}  # cost of the shares still held
    inside = dict(c.retirement)
    outside_funds = dict.fromkeys(case["goal"], 0)
    inside_funds = dict.fromkeys(case["goal"], 0)
    cash, inside_cash = c.outside, c.inside
    carried = (0, 0)
    score = total = placed = 0
    swings = {}
    # Every purchase that somebody knows of or that the plan makes, in any account, for the 30-day rule.
    purchases = c.recent + [(group(b["ticker"]), on) for y, on in zip(plan["years"], c.days) for b in y["bought"] + y["retirement"]["bought"]]

    def check_size(name, what, ticker, shares, before):
        """A sale is worth the trouble, or it is all there was to begin with. Parts of a share go with the last whole one."""
        after = before - shares
        if not 0 < shares <= before:
            wrong(f"{name}: {shares} thousandths of {what} sold, out of {before}")
        if after and (shares % SHARE or after < SHARE):
            wrong(f"{name}: part of a share of {what} sold or left alone")
        # Brokers and the solver both want round numbers for very large holdings.
        if after and before > 100_000 * SHARE and shares % (10 * SHARE):
            wrong(f"{name}: an odd number of {what} sold out of a very large holding")
        return after

    for y, on, span in zip(plan["years"], c.days, c.spans):
        name = str(on)
        short = long = traded = 0
        lost = []
        for s in y["sold"]:
            i, shares = s["lot"], s["shares"]
            lot, ticker = c.lots[i], c.lots[i]["ticker"]
            after = check_size(name, i, ticker, shares, left[i])
            if lot.get("whole") and after:
                wrong(f"{name}: small purchases {i} are split")
            value = c.value(ticker, shares)
            # Part of a purchase takes its part of the cost, to the cent, and the last part takes what is left.
            cost = cents(lot["cost"] * shares, lot["shares"]) if after else unpaid[i]
            first_sale = left[i] == lot["shares"]
            left[i] = after
            unpaid[i] -= cost
            gain = value - cost
            if (value, gain) != (s["value"], s["gain"]) or s["ticker"] != ticker:
                wrong(f"{name}: {i} brings {value} and gains {gain}, not {s['value']} and {s['gain']}")
            if value < SMALLEST_SALE and (after or not first_sale):
                wrong(f"{name}: a sale of {i} for only {value}")
            if 0 < c.value(ticker, after) < SMALLEST_SALE:
                wrong(f"{name}: only {c.value(ticker, after)} of {i} left")
            # Rounding a part to the cent can turn no profit at all into a cent of it either way.
            losing = c.is_losing(i)
            if gain < -1 and not losing or gain > 1 and losing:
                wrong(f"{name}: {i} gains {gain}, which it cannot")
            if over_a_year(lot["bought"], on):
                long += gain
            else:
                short += gain
            if losing:
                lost.append(i)
            cash += value
            traded += value
        for i in lost:
            near = [d for g, d in purchases if g == group(c.lots[i]["ticker"]) and blocks(d, on)]
            # Other shares of it bought lately block the loss too, unless they are gone by that evening. Then the blocked loss, which goes
            # into their cost, counts right away after all.
            near += [d for j, all_dates in dates.items() if j != i and left[j] and group(c.lots[j]["ticker"]) == group(c.lots[i]["ticker"]) for d in all_dates if blocks(d, on)]
            if near:
                wrong(f"{name}: the loss on {i} is blocked by a purchase on {near[0]}")
        for s in y["retirement"]["sold"]:
            t = s["ticker"]
            inside_cash += s["value"]
            if 0 < s["value"] < SMALLEST_SALE and inside[t] != c.retirement[t]:
                wrong(f"{name}: a sale of {t} for only {s['value']} in a retirement account")
            inside[t] = check_size(name, f"{t} in a retirement account", t, s["shares"], inside[t])
            if 0 < c.value(t, inside[t]) < SMALLEST_SALE:
                wrong(f"{name}: only {c.value(t, inside[t])} of {t} left in a retirement account")
        for bought, funds in ((y["bought"], outside_funds), (y["retirement"]["bought"], inside_funds)):
            for b in bought:
                if b["ticker"] not in case["goal"]:
                    wrong(f"{name}: {b['ticker']} is bought, but is not in the goal")
                    continue
                funds[b["ticker"]] += b["shares"]
                if b["shares"] <= 0 or b["shares"] % SHARE:
                    wrong(f"{name}: {b['shares']} thousandths of {b['ticker']} bought")
                # A goal that is worth less than that may be bought at once.
                if b["value"] < min(SMALLEST_PURCHASE, c.target[b["ticker"]]):
                    wrong(f"{name}: only {b['value']} of {b['ticker']} bought")
        cash -= sum(b["value"] for b in y["bought"])
        inside_cash -= sum(b["value"] for b in y["retirement"]["bought"])
        for t in y["bought"] + y["retirement"]["sold"] + y["retirement"]["bought"]:
            if t["value"] != c.value(t["ticker"], t["shares"]):
                wrong(f"{name}: a trade in {t['ticker']} does not add up")
            traded += t["value"]
        here, there = [{b["ticker"] for b in part["bought"]} for part in (y, y["retirement"])]
        again = ({c.lots[s["lot"]]["ticker"] for s in y["sold"]} & (here | there)) | ({s["ticker"] for s in y["retirement"]["sold"]} & there)
        if again:
            wrong(f"{name}: {', '.join(sorted(again))} sold and bought back on the same day")
        if any(c.job(s["ticker"]) in there for s in y["retirement"]["sold"]):
            wrong(f"{name}: a fund swapped for another with the same job in a retirement account, for nothing")
        if cash < case["reserve"]:
            wrong(f"{name}: {cash} left in cash, and {case['reserve']} should stay")
        if inside_cash < 0:
            wrong(f"{name}: {-inside_cash} more spent in retirement accounts than was there")

        base = c.base(on.year)
        filed = {**base, "short": base["short"] + short, "long": base["long"] + long}
        if on != c.days[0]:
            filed |= {"carriedShort": carried[0], "carriedLong": carried[1]}
        result, without = solve_return(filed), solve_return(base)["total"]
        # Once everything is in place, corrections may not add to what the year would cost with no trades in it.
        idle = solve_return({**filed, "short": base["short"], "long": base["long"]})["total"]
        carried = result["carryShort"], result["carryLong"]
        added = result["total"] - without
        total += added
        limit = min(case["limit"], max(0, idle - without)) if placed > DONE else case["limit"]
        if added > limit:
            wrong(f"{name}: {added} of tax is over the limit of {limit}")
        if added != y["added"] or result != y["tax"]:
            wrong(f"{name}: the tax added is {added}, not {y['added']}")

        count = {}
        for i, n in left.items():
            count[c.lots[i]["ticker"]] = count.get(c.lots[i]["ticker"], 0) + n
        for funds in (inside, outside_funds, inside_funds):
            for t, n in funds.items():
                count[t] = count.get(t, 0) + n
        held = {"CASH": cash + inside_cash} | {t: c.value(t, n) for t, n in count.items() if n}
        if held != y["holdings"]:
            wrong(f"{name}: holdings differ")
        doing = {}
        for t, v in held.items():
            doing[c.job(t)] = doing.get(c.job(t), 0) + v
        over = {t: max(0, v - c.target.get(t, 0)) for t, v in doing.items() if t != "CASH"}
        placed = 1 - (sum(over.values()) + max(0, held["CASH"] - case["reserve"])) / c.invested if c.invested > 0 else 1
        if y["placed"] is None or abs(placed - y["placed"]) > 1e-9:
            wrong(f"{name}: {placed:.6f} in place, not {y['placed']}")

        for t in over:
            swings.setdefault(t, c.swing(t))
        bonds = sum(c.value(c.lots[i]["ticker"], n) for i, n in left.items() if c.job(c.lots[i]["ticker"]) == BONDS)
        bonds += c.value(BONDS, outside_funds[BONDS]) if BONDS in outside_funds else 0
        missing = max(0, c.target.get(BONDS, 0) - doing.get(BONDS, 0))
        score += span * (held["CASH"] + sum(v * swings[t] for t, v in over.items()) + BONDS_TAXED * bonds + BONDS_MISSING * missing)
        score += TAX * tax_for(base, result["netShort"], result["netLong"]) + TRADING * traded
    if total != plan["total"]:
        wrong(f"the total tax is {total}, not {plan['total']}")
    return score / 100


def tax_on(base, gain):
    """The tax a long-term gain adds on top of a year's other income."""
    alone = {**base, "short": 0, "long": 0, "carriedShort": 0, "carriedLong": 0}
    return solve_return({**alone, "long": gain})["total"] - solve_return(alone)["total"]


def tax_for(base, short, long):
    """The tax that a year's sales add on top of its other income when they come to a profit, with each side after losses carried in."""
    if short + long <= 0:
        return 0
    alone = {**base, "short": 0, "long": 0, "carriedShort": 0, "carriedLong": 0}
    return solve_return({**alone, "short": short, "long": long})["total"] - solve_return(alone)["total"]


def bound(c):
    """The best score any plan could have, in dollars, from SCIP's own proof."""
    # With hundreds of millions of dollars its arithmetic now and then breaks down. The same model without presolve is another way in.
    for settings in ("", "presolving/maxrounds = 0\n", "presolving/maxrounds = 0\nseparating/maxrounds = 0\nseparating/maxroundsroot = 0\n"):
        best = attempt(c, settings)
        if best is not None:
            return best
    raise RuntimeError("SCIP found no answer")


def attempt(c, settings):
    case, n = c.case, len(c.days)
    s = pywraplp.Solver.CreateSolver("SCIP")
    s.SetSolverSpecificParametersAsString("limits/gap = 1e-7\n" + settings)
    s.set_time_limit(int(os.environ.get("SECONDS_EACH", 20)) * 1000)
    amount = lambda most=s.infinity(): s.NumVar(0, most, "")
    falling = lambda first: [amount(first) for _ in range(n)]
    costs = []

    # Dollars still held of each purchase, and dollars bought so far of each fund, after each date.
    # Small purchases that the planner puts together can be sold one by one here, because its claim is about every other plan.
    lots = {i: {**p, "bought": date.fromisoformat(p["bought"])} for i, p in enumerate(case["purchases"])}
    losing = {i: c.value(lot["ticker"], lot["shares"]) < lot["cost"] for i, lot in lots.items()}
    # Something worth nothing gets a value too small to matter, so that its loss can still be taken.
    worth_of = {i: float(c.price(lot["ticker"]) * lot["shares"]) / 100 or 0.01 for i, lot in lots.items()}
    profit_in = {i: 1 - lot["cost"] / 100 / worth_of[i] for i, lot in lots.items()}
    kept = {}
    for i, lot in lots.items():
        kept[i] = falling(worth_of[i])
        for k, on in enumerate(c.days):
            before = kept[i][k - 1] if k else worth_of[i]
            s.Add(kept[i][k] <= before)
            blocked = any(g == group(lot["ticker"]) and blocks(d, on) for g, d in c.recent)
            if blocked and losing[i]:
                s.Add(kept[i][k] == before)
    held_inside = {t: float(c.price(t) * shares) / 100 for t, shares in c.retirement.items()}
    inside = {t: falling(worth) for t, worth in held_inside.items()}
    for t in inside:
        for k in range(1, n):
            s.Add(inside[t][k] <= inside[t][k - 1])
    # Dollars cannot buy something without a price.
    buying = lambda: {t: [amount() if c.price(t) else amount(0) for _ in range(n)] for t in case["goal"]}
    outside_bought, inside_bought = buying(), buying()
    for bought in (*outside_bought.values(), *inside_bought.values()):
        for k in range(1, n):
            s.Add(bought[k] >= bought[k - 1])

    all_outside, all_inside = sum(worth_of.values()), sum(held_inside.values())
    # No year can bring more profit than there is, and no year can hand on more losses.
    profits = sum(max(0, worth_of[i] * 100 - lot["cost"]) for i, lot in lots.items())
    losses = sum(max(0, lot["cost"] - worth_of[i] * 100) for i, lot in lots.items())

    carry = 0
    for k, on in enumerate(c.days):
        cash = c.outside / 100 + all_outside - sum(v[k] for v in kept.values()) - sum(v[k] for v in outside_bought.values())
        inside_cash = c.inside / 100 + all_inside - sum(v[k] for v in inside.values()) - sum(v[k] for v in inside_bought.values())
        s.Add(cash >= case["reserve"] / 100)
        s.Add(inside_cash >= 0)
        costs.append(c.spans[k] * (cash + inside_cash))

        # Gains net against losses, then up to $3,000 of what is left over, and the rest waits for next year. Without
        # income to set them against, less than $3,000 is used up (section 1212(b)(2)).
        base = c.base(on.year)
        # What the first year brings by itself. Later years only have what this model carries into them.
        own_short, own_long = (base["short"] - base["carriedShort"], base["long"] - base["carriedLong"]) if k == 0 else (0, 0)
        already = own_short + own_long
        net = already / 100 - carry
        young = own_short / 100 - carry  # the short-term side, if all that is carried in were short-term
        possible = max(0, own_short)
        for i, lot in lots.items():
            sold = (kept[i][k - 1] if k else worth_of[i]) - kept[i][k]
            net += profit_in[i] * sold
            if not over_a_year(lot["bought"], on):
                young += profit_in[i] * sold
                possible += math.ceil(max(0, worth_of[i] * 100 - lot["cost"]))
        highest = math.ceil(max(0, already) + profits)
        most = most_net(base, case["limit"], 0, highest)
        lines = tax_lines(base, max(0, most))
        alone = solve_return({**base, "short": 0, "long": 0, "carriedShort": 0, "carriedLong": 0})
        deduction = solve_return({**base, "wages": 10**9, "short": 0, "long": 0, "carriedShort": 0, "carriedLong": 0})
        room = alone["income"] - (deduction["income"] - deduction["taxable"])
        usable = min(ALLOWED, max(0, room)) / 100
        losses += max(0, -already)
        # A loss from before the plan lowers the year's tax. Selling at a profit may not undo more of that than the limit allows.
        gain, used, carry = amount(max(0, most) / 100), s.NumVar(min(usable, max(0, -most) / 100), usable, ""), amount()
        s.Add(gain - used - carry == net)
        up, waiting = s.BoolVar(""), s.BoolVar("")
        s.Add(gain <= max(0, most) / 100 * up)
        s.Add(used <= usable * (1 - up))
        s.Add(carry <= (losses / 100 + 1) * waiting)
        s.Add(used >= usable * waiting)
        s.Add(up + waiting <= 1)
        tax = amount()
        for slope, start in lines:
            s.Add(tax >= slope * gain + start)
        costs.append(TAX * tax)
        if possible:
            # A net profit is taxed like wages as far as it is short-term: s.1222(5) and (11), s.1(h)(1). That part is the short-term side, or
            # the whole net profit where long-term losses take some of it away. The more of it there is, the less profit fits the limit.
            fits = lambda o: most_net(base, case["limit"], o, highest) >= o
            low, high = 0, possible + 1
            while high - low > 1:
                middle = (low + high) // 2
                low, high = (middle, high) if fits(middle) else (low, middle)
            wages, all_of_it = amount(low / 100), s.BoolVar("")
            s.Add(wages >= young - (possible / 100 + 1) * all_of_it)
            s.Add(wages >= gain - (max(0, most) / 100 + 1) * (1 - all_of_it))
            if most > 0:
                for slope, start in around(lambda o: most_net(base, case["limit"], o, highest), low, 1):
                    s.Add(gain <= slope * wages + (start + 100) / 100)
            for slope, start in around(lambda o: tax_for(base, o, 0), low, -1):
                s.Add(tax >= slope * wages + (start - 100) / 100)

        for t in {c.job(t) for t in {lot["ticker"] for lot in lots.values()} | set(c.retirement)} | set(case["goal"]):
            held = sum(v[k] for i, v in kept.items() if c.job(lots[i]["ticker"]) == t)
            if t in case["goal"]:
                held += outside_bought[t][k]
            if t == BONDS:
                costs.append(c.spans[k] * BONDS_TAXED * held)
            if t in case["goal"]:
                held += inside_bought[t][k]
            held += sum(v[k] for i, v in inside.items() if c.job(i) == t)
            over = amount()
            s.Add(over >= held - c.target.get(t, 0) / 100)
            costs.append(c.spans[k] * c.swing(t) * over)
            if t == BONDS and t in case["goal"]:
                missing = amount()
                s.Add(missing >= c.target[t] / 100 - held)
                costs.append(c.spans[k] * BONDS_MISSING * missing)
    # Everything that is sold or bought costs a little.
    traded = all_outside + all_inside - sum(v[-1] for v in (*kept.values(), *inside.values()))
    traded += sum(v[-1] for v in (*outside_bought.values(), *inside_bought.values()))
    s.Minimize(sum(costs) + TRADING * traded)
    status = s.Solve()
    if status not in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        return None
    return s.Objective().BestBound()


def most_net(base, limit, short, highest):
    """The most, in cents, that a year's profits can exceed its losses by within the limit, when `short` of it is short-term.

    Below zero, how far the losses must be ahead.
    """
    alone = {**base, "carriedShort": 0, "carriedLong": 0}
    most_tax = limit + solve_return(base)["total"]
    fits = lambda net: solve_return({**alone, "short": short, "long": net - short})["total"] <= most_tax
    low, high = -ALLOWED - 1, highest + 1
    while high - low > 1:
        middle = (low + high) // 2
        low, high = (middle, high) if fits(middle) else (low, middle)
    return low


def around(curve, end, side):
    """Lines that a curve from 0 to `end` stays below (side 1) or above (side -1), as slopes and cents at 0.

    Taxes run straight between corners. Halving finds each corner to within a dollar, and the caller allows for that dollar.
    """
    seen = {}
    at = lambda x: seen[x] if x in seen else seen.setdefault(x, curve(x))
    waiting = [(0, end)]
    while waiting:
        a, b = waiting.pop()
        middles = [a + (b - a) * part // 7 for part in (2, 4, 5)]
        if b - a > 100 and any(abs((at(m) - at(a)) * (b - a) - (at(b) - at(a)) * (m - a)) > 3 * (b - a) for m in middles):
            waiting += [(a, (a + b) // 2), ((a + b) // 2, b)]
        at(a), at(b)
    corners = []
    for point in sorted(seen.items()):
        while len(corners) > 1 and side * (slope(corners[-1], point) - slope(corners[-2], corners[-1])) >= 0:
            corners.pop()
        corners.append(point)
    if len(corners) == 1:
        return [(0, corners[0][1])]
    return [(slope(a, b), a[1] - slope(a, b) * a[0]) for a, b in zip(corners, corners[1:])]


def tax_lines(base, high):
    """The tax on a long-term gain of up to `high` cents as straight lines, none of them ever above it."""
    # The corners of the curve seen from below. Where rates fall again further up, this cuts across the hump, so it is
    # never above the real tax. The points on either side of a corner are close enough that what is lost is cents. Every
    # rate has its last corner below $2,000,000 of income.
    grid = sorted({min(high, g) for g in range(0, min(high, 2_000_000_00) + 500_00, 500_00)} | {high})
    corners = []
    for g in grid:
        new = (g, tax_on(base, g))
        while len(corners) > 1 and slope(corners[-2], corners[-1]) >= slope(corners[-1], new):
            corners.pop()
        corners.append(new)
    pairs = list(zip(corners, corners[1:])) or [((0, 0), (1, 0))]
    return [(slope(a, b), (a[1] - slope(a, b) * a[0]) / 100) for a, b in pairs]


def slope(a, b):
    return (b[1] - a[1]) / (b[0] - a[0])


def brute_force(c):
    """The best score among real plans for a small portfolio, found by trying them: whole shares, real tax returns, no solver."""
    case, n = c.case, len(c.days)
    lots = list(c.lots.values())
    bases = [c.base(d.year) for d in c.days]
    without = [solve_return(b)["total"] for b in bases]
    swings = {}
    may = [[not (c.is_losing(lot["id"]) and any(g == group(lot["ticker"]) and blocks(d, on) for g, d in c.recent)) for on in c.days] for lot in lots]

    def score(parts, order):
        """What a plan scores that sells these parts of each purchase, in hundredths, and buys the goal's funds in this order. None if it breaks a rule."""
        left = [lot["shares"] for lot in lots]
        funds = dict.fromkeys(case["goal"], 0)
        cash, points, lost = c.outside, 0, {}
        for k, on in enumerate(c.days):
            sides, traded, gone = [0, 0], 0, set()
            for i, lot in enumerate(lots):
                if not parts[i][k] or not left[i]:
                    continue
                if not may[i][k]:
                    return None
                count = lot["shares"] * parts[i][k] // 100 // SHARE * SHARE
                shares = left[i] if lot.get("whole") or left[i] - count < SHARE else count
                value = c.value(lot["ticker"], shares)
                gain = value - cents(lot["cost"] * shares, lot["shares"])
                sides[over_a_year(lot["bought"], on)] += gain
                left[i] -= shares
                cash += value
                traded += value
                gone.add(group(lot["ticker"]))
                if gain < 0:
                    lost[group(lot["ticker"])] = on
            base = bases[k]
            filed = {**base, "short": base["short"] + sides[0], "long": base["long"] + sides[1]}
            if k:
                filed |= {"carriedShort": result["carryShort"], "carriedLong": result["carryLong"]}
            result = solve_return(filed)
            if result["total"] - without[k] > case["limit"]:
                return None
            held = {}
            for lot, shares in zip(lots, left):
                held[c.job(lot["ticker"])] = held.get(c.job(lot["ticker"]), 0) + c.value(lot["ticker"], shares)
            for t, shares in funds.items():
                held[t] = held.get(t, 0) + c.value(t, shares)
            for t in order:
                if group(t) in gone or group(t) in lost and blocks(lost[group(t)], on) or not c.price(t):
                    continue
                shares = int(max(0, min(c.target[t] - held[t], cash - case["reserve"])) / c.price(t)) // SHARE * SHARE
                funds[t] += shares
                held[t] += c.value(t, shares)
                cash -= c.value(t, shares)
                traded += c.value(t, shares)
            for t in held:
                swings.setdefault(t, c.swing(t))
            over = sum(swings[t] * max(0, v - c.target.get(t, 0)) for t, v in held.items())
            missing = max(0, c.target.get(BONDS, 0) - held.get(BONDS, 0))
            points += c.spans[k] * (cash + over + BONDS_TAXED * held.get(BONDS, 0) + BONDS_MISSING * missing)
            points += TAX * tax_for(base, result["netShort"], result["netLong"]) + TRADING * traded
        return points / 100

    goal = sorted(case["goal"], key=lambda t: t != BONDS)
    orders = [goal, goal[::-1]]
    once = [tuple(size if j == k else 0 for j in range(n)) for k in range(n) for size in (50, 100)]
    halves = [tuple(50 if j in pair else 0 for j in range(n)) for pair in itertools.combinations(range(n), 2)]
    schedules = [(0,) * n, *once, *halves]
    tried = [(value, parts, order) for parts in itertools.product(schedules, repeat=len(lots)) for order in orders if (value := score(parts, order)) is not None]
    if not tried:
        return math.inf
    # Then from the best ones a few shares more or fewer, as long as that helps.
    tried.sort(key=lambda x: x[0])
    best = tried[0][0]
    for value, parts, order in tried[:4]:
        for step in (20, 7, 2, 1):
            better = True
            while better:
                better = False
                for i, k, by in itertools.product(range(len(lots)), range(n), (step, -step)):
                    row = list(parts[i])
                    row[k] += by
                    if not 0 <= row[k] <= 100 or sum(row) > 100:
                        continue
                    other = (*parts[:i], tuple(row), *parts[i + 1:])
                    found = score(other, order)
                    if found is not None and found < value - 0.01:
                        value, parts, better = found, other, True
        best = min(best, value)
    return best


def room(c, best):
    """How far the comparison with the bound can be off without anything being wrong, in dollars."""
    return 2 + 1e-5 * abs(best)


def examine(job):
    """Everything wrong with one plan and, if a bound is wanted, how far it is from the best one and how far it says it is."""
    case, market, bounded = job
    problems = []
    try:
        c = Case(case, market)
        score = replay(c, problems)
        if not bounded:
            return problems, None
        best, claimed = bound(c), case["plan"]["within"] / 100
    except Exception as error:  # one bad case should not hide the others
        return problems + [f"{type(error).__name__}: {error}"], None
    if score - best > claimed + room(c, best):
        problems.append(f"it claims to be within ${claimed:,.0f} of the best, but SCIP finds ${score - best:,.0f}")
    if case.get("small"):
        # Real plans, so none of them may beat what the plan claims, nor SCIP's bound.
        real = brute_force(c)
        if score - real > claimed + room(c, best):
            problems.append(f"it claims to be within ${claimed:,.0f} of the best, but a plan is ${score - real:,.0f} better")
        if real < best - room(c, best):
            problems.append(f"a plan scores ${best - real:,.0f} better than SCIP says is possible")
    if score < best - room(c, best):
        problems.append(f"it scores ${best - score:,.0f} better than SCIP says is possible")
    return problems, (score - best, claimed)


def main(arguments):
    if len(arguments) not in (1, 2):
        sys.exit("usage: python3 plans.py plans.json [bounds]")
    with open(arguments[0], encoding="utf-8") as file:
        data = json.load(file)
    cases = data["cases"]
    every = max(1, len(cases) // max(1, int(arguments[1]))) if len(arguments) == 2 else 1
    wanted = arguments[1:] != ["0"]
    jobs = [(case, data["prices"], bool(pywraplp) and wanted and number % every == 0) for number, case in enumerate(cases)]
    failed, distances = 0, []
    with ProcessPoolExecutor(int(os.environ.get("WORKERS", 0)) or None) as pool:
        for number, (problems, distance) in enumerate(pool.map(examine, jobs, chunksize=1 if every == 1 else 8)):
            if distance:
                distances.append(distance)
            if problems:
                failed += 1
                case = cases[number]
                about = {k: case[k] for k in ("finish", "lastWages", "limit")} | {k: case["year"][k] for k in ("status", "wages", "long")}
                print(f"Case {number}, {case['about']} {about}", *problems[:6], sep="\n  ")
    print(f"Plans: {len(cases)} replayed, {failed} with a problem")
    if distances:
        gaps = [real for real, _ in distances]
        print(f"Distance of {len(gaps)} from the best possible, by SCIP: ${max(0, gaps[0]):,.0f} for the first plan, ${statistics.median(gaps):,.0f} for the middle one, ${max(gaps):,.0f} at most")
        print(f"The two solvers' bounds are at most ${max(abs(claimed - real) for real, claimed in distances):,.2f} apart")
    elif not pywraplp:
        print("ortools is not installed, so the bound was not checked")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
