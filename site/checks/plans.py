#!/usr/bin/env python3
"""Checks plans for moving a portfolio over several years, without using the site's planner.

    python3 plans.py plans.json [bounds]

Each plan is replayed from its share counts alone: every sale, purchase, date, cash balance and tax return is worked out
again, with the tax from independent.py, and compared to the cent with what the plan claims.

Then a separate model, written in dollars held rather than shares traded, is given to a different solver (SCIP). It may
use fractions of a share and trades of any size, so no real plan can do better than its answer. A plan is only as good
as it says when its own score is within the distance it claims from that answer.

The second part needs `pip install ortools`. Without it, only the replay runs. It takes a few seconds a plan, so for a long
list of plans `bounds` says how many of them, spread evenly, it should look at.
"""

import json
import math
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from datetime import date

from independent import cents, over_a_year, solve_return

try:
    from ortools.linear_solver import pywraplp
except ImportError:
    pywraplp = None

SMALLEST_SALE, SMALLEST_PURCHASE = 2_500_00, 1_000_00
SAME = {"VOO": "SPY", "IVV": "SPY", "SPYM": "SPY", "IJR": "SPSM", "AGG": "SPAB", "GOOG": "GOOGL"}
# What counts against a plan, next to a dollar in the wrong place for a year.
TAX, BONDS_TAXED, BONDS_MISSING, TRADING = 0.05, 0.011, 0.2, 0.0002
BONDS = "IUSB"
# From here on everything counts as being in the right place, and corrections may not cost any tax.
DONE = 0.999


def group(ticker):
    return SAME.get(ticker, ticker)


class Family:
    """One case, and the few things every step needs to know about it."""

    def __init__(self, case, prices):
        self.case, self.prices = case, prices
        self.price = {t: s["close"][-1] for t, s in prices.items()}  # cents a share
        self.lots = {lot["id"]: {**lot, "shares": lot["shares"] // 1000, "bought": date.fromisoformat(lot["bought"])} for lot in case["lots"]}
        self.retirement = {h["ticker"]: h["shares"] // 1000 for h in case["retirement"]}
        self.recent = [(group(p["ticker"]), date.fromisoformat(p["day"])) for p in case["recent"]]
        self.job = lambda ticker: case["alike"].get(ticker, ticker)
        value = sum(self.price[lot["ticker"]] * lot["shares"] for lot in self.lots.values())
        value += sum(self.price[t] * n for t, n in self.retirement.items())
        self.invested = value + case["cash"] - case["reserve"]
        self.target = {t: cents(self.invested * part, 1000) for t, part in case["goal"].items()}
        self.start = date.fromisoformat(case["from"])
        self.days = [date.fromisoformat(y["on"]) for y in case["plan"]["years"]]
        # Money in the wrong place counts until the next trading day, and for a year after the last one.
        self.spans = [(b - a).days / 365 for a, b in zip(self.days, self.days[1:])] + [1]

    def base(self, year):
        """The tax return a year would have without the plan."""
        first = year == self.start.year
        r = dict(self.case["year"])
        if year > self.case["lastWages"]:
            r["wages"] = self.case["pension"]
        if not first:
            r.update(short=0, long=0, carriedShort=0, carriedLong=0)
        return r

    def swing(self, ticker):
        """How much more a holding moves from quarter to quarter than the S&P 500 fund. At least 1."""
        def spread(t):
            s = self.prices[t]
            worth = [None if c is None else c / f for c, f in zip(s["close"], s["factor"])]
            return statistics.stdev(math.log(b / a) for a, b in zip(worth, worth[1:]) if a and b)
        return max(1, spread(ticker) / spread("SPY"))


def replay(f, problems):
    """Walks through the plan, date by date. Returns what the bound is compared with: the plan's own score."""
    case, plan, price = f.case, f.case["plan"], f.price
    wrong = lambda what: problems.append(what)
    left = {i: lot["shares"] for i, lot in f.lots.items()}
    unpaid = {i: lot["cost"] for i, lot in f.lots.items()}  # cost of the shares still held
    inside = dict(f.retirement)
    outside_funds = dict.fromkeys(case["goal"], 0)
    inside_funds = dict.fromkeys(case["goal"], 0)
    cash, inside_cash = case["cash"], 0
    carried = (0, 0)
    score = total = placed = 0
    swings = {}

    # Every purchase in any account, for the 30-day rule.
    purchases = f.recent + [(group(lot["ticker"]), lot["bought"]) for lot in f.lots.values()]
    for y, on in zip(plan["years"], f.days):
        purchases += [(group(b["ticker"]), on) for b in y["bought"] + y["retirement"]["bought"]]

    if [y["year"] for y in plan["years"]] != list(range(f.start.year, case["finish"] + 1)):
        wrong("the years do not run from this one to the last one wanted")
    for y, on, span in zip(plan["years"], f.days, f.spans):
        name = str(on)
        if on.year != y["year"] or on < f.start or on.weekday() > 4:
            wrong(f"{name} is not a day in {y['year']} on which they could trade")
        short = long = traded = 0
        for s in y["sold"]:
            lot, shares = f.lots[s["lot"]], s["shares"] // 1000
            if s["shares"] != shares * 1000 or not 0 < shares <= left[s["lot"]]:
                wrong(f"{name}: impossible number of shares of {s['lot']}")
            value = price[lot["ticker"]] * shares
            # Part of a purchase takes its part of the cost, to the cent, and the last part takes what is left.
            cost = unpaid[s["lot"]] if shares == left[s["lot"]] else cents(lot["cost"] * shares, lot["shares"])
            left[s["lot"]] -= shares
            unpaid[s["lot"]] -= cost
            gain = value - cost
            if (value, gain) != (s["value"], s["gain"]):
                wrong(f"{name}: {s['lot']} brings {value} and gains {gain}, not {s['value']} and {s['gain']}")
            for size, what in ((value, "sale"), (price[lot["ticker"]] * left[s["lot"]], "remainder")):
                if 0 < size < SMALLEST_SALE and shares + left[s["lot"]] != lot["shares"] or 0 < size < SMALLEST_SALE and left[s["lot"]]:
                    wrong(f"{name}: a {what} of {s['lot']} for only {size}")
            if over_a_year(lot["bought"], on):
                long += gain
            else:
                short += gain
                if gain > 0:
                    wrong(f"{name}: a short-term gain on {s['lot']}")
            if gain < 0:
                near = [d for g, d in purchases if g == group(lot["ticker"]) and abs((d - on).days) <= 30]
                if near:
                    wrong(f"{name}: the loss on {s['lot']} is blocked by a purchase on {near[0]}")
            cash += value
            traded += value
        for b in y["bought"]:
            cash -= price[b["ticker"]] * (b["shares"] // 1000)
            outside_funds[b["ticker"]] += b["shares"] // 1000
        for s in y["retirement"]["sold"]:
            inside_cash += price[s["ticker"]] * (s["shares"] // 1000)
            inside[s["ticker"]] -= s["shares"] // 1000
            if inside[s["ticker"]] < 0:
                wrong(f"{name}: more {s['ticker']} sold in a retirement account than there was")
        for b in y["retirement"]["bought"]:
            inside_cash -= price[b["ticker"]] * (b["shares"] // 1000)
            inside_funds[b["ticker"]] += b["shares"] // 1000
        for t in y["bought"] + y["retirement"]["sold"] + y["retirement"]["bought"]:
            if t["shares"] % 1000 or t["shares"] <= 0 or t["value"] != price[t["ticker"]] * t["shares"] // 1000:
                wrong(f"{name}: a trade in {t['ticker']} does not add up")
            traded += t["value"]
        if any(b["value"] < SMALLEST_PURCHASE for b in y["bought"] + y["retirement"]["bought"]):
            wrong(f"{name}: a purchase that is too small")
        here, there = [{b["ticker"] for b in part["bought"]} for part in (y, y["retirement"])]
        again = ({f.lots[s["lot"]]["ticker"] for s in y["sold"]} & (here | there)) | ({s["ticker"] for s in y["retirement"]["sold"]} & there)
        if again:
            wrong(f"{name}: {', '.join(sorted(again))} sold and bought back on the same day")
        if any(f.job(s["ticker"]) in there for s in y["retirement"]["sold"]):
            wrong(f"{name}: a fund swapped for another with the same job in a retirement account, for nothing")
        if cash < case["reserve"] or inside_cash < 0:
            wrong(f"{name}: money spent that was not there ({cash}, {inside_cash})")

        base = f.base(y["year"])
        filed = {**base, "short": base["short"] + short, "long": base["long"] + long,
                 "carriedShort": base["carriedShort"] + carried[0], "carriedLong": base["carriedLong"] + carried[1]}
        result = solve_return(filed)
        carried = result["carryShort"], result["carryLong"]
        added = result["total"] - solve_return(base)["total"]
        total += added
        limit = 0 if placed > DONE else case["limit"]
        if added > limit:
            wrong(f"{name}: {added} of tax is over the limit of {limit}")
        if added != y["added"] or result != {k: v for k, v in y["tax"].items()}:
            wrong(f"{name}: the tax added is {added}, not {y['added']}")

        held = {"CASH": cash + inside_cash}
        for i, n in left.items():
            held[f.lots[i]["ticker"]] = held.get(f.lots[i]["ticker"], 0) + n * price[f.lots[i]["ticker"]]
        for funds in (inside, outside_funds, inside_funds):
            for t, n in funds.items():
                held[t] = held.get(t, 0) + n * price[t]
        held = {t: v for t, v in held.items() if v or t == "CASH"}
        if held != y["holdings"]:
            wrong(f"{name}: holdings differ")
        doing = {}
        for t, v in held.items():
            doing[f.job(t)] = doing.get(f.job(t), 0) + v
        over = {t: max(0, v - f.target.get(t, 0)) for t, v in doing.items() if t != "CASH"}
        placed = 1 - (sum(over.values()) + held["CASH"] - case["reserve"]) / f.invested
        if abs(placed - y["placed"]) > 1e-9:
            wrong(f"{name}: {placed:.6f} in place, not {y['placed']:.6f}")

        for t in over:
            swings.setdefault(t, f.swing(t))
        bonds = sum(price[f.lots[i]["ticker"]] * n for i, n in left.items() if f.job(f.lots[i]["ticker"]) == BONDS) + price[BONDS] * outside_funds[BONDS]
        gained = max(0, result["netShort"] + result["netLong"])
        missing = max(0, f.target[BONDS] - doing.get(BONDS, 0))
        score += span * (held["CASH"] + sum(v * swings[t] for t, v in over.items()) + BONDS_TAXED * bonds + BONDS_MISSING * missing)
        score += TAX * tax_on(base, gained) + TRADING * traded
    if total != plan["total"]:
        wrong(f"the total tax is {total}, not {plan['total']}")
    return score / 100


def tax_on(base, gain):
    """The tax a long-term gain adds on top of a year's other income."""
    alone = {**base, "short": 0, "long": 0, "carriedShort": 0, "carriedLong": 0}
    return solve_return({**alone, "long": gain})["total"] - solve_return(alone)["total"]


def bound(f):
    """The best score any plan could have, in dollars, from SCIP's own proof."""
    case, n = f.case, len(f.days)
    s = pywraplp.Solver.CreateSolver("SCIP")
    s.SetSolverSpecificParametersAsString("limits/gap = 1e-7\n")
    s.set_time_limit(20_000)
    dollars = {t: p / 100 for t, p in f.price.items()}
    amount = lambda most=s.infinity(): s.NumVar(0, most, "")
    falling = lambda first: [amount(first) for _ in range(n)]
    costs = []

    # Dollars still held of each purchase, and dollars bought so far of each fund, after each date.
    kept = {}
    for i, lot in f.lots.items():
        worth = dollars[lot["ticker"]] * lot["shares"]
        kept[i] = falling(worth)
        for k in range(n):
            before = kept[i][k - 1] if k else worth
            s.Add(kept[i][k] <= before)
            if worth * 100 > lot["cost"] and not over_a_year(lot["bought"], f.days[k]):
                s.Add(kept[i][k] == before)
    inside = {t: falling(dollars[t] * shares) for t, shares in f.retirement.items()}
    for t, shares in f.retirement.items():
        for k in range(1, n):
            s.Add(inside[t][k] <= inside[t][k - 1])
    outside_bought = {t: [amount() for _ in range(n)] for t in case["goal"]}
    inside_bought = {t: [amount() for _ in range(n)] for t in case["goal"]}
    for bought in (*outside_bought.values(), *inside_bought.values()):
        for k in range(1, n):
            s.Add(bought[k] >= bought[k - 1])

    worth_of = {i: dollars[lot["ticker"]] * lot["shares"] for i, lot in f.lots.items()}
    all_outside, all_inside = sum(worth_of.values()), sum(dollars[t] * x for t, x in f.retirement.items())
    biggest = f.invested / 100 * 2

    carry = 0
    for k, on in enumerate(f.days):
        cash = case["cash"] / 100 + all_outside - sum(v[k] for v in kept.values()) - sum(v[k] for v in outside_bought.values())
        inside_cash = all_inside - sum(v[k] for v in inside.values()) - sum(v[k] for v in inside_bought.values())
        s.Add(cash >= case["reserve"] / 100)
        s.Add(inside_cash >= 0)
        costs.append(f.spans[k] * (cash + inside_cash))

        # Gains net against losses, then $3,000 of what is left over, and the rest waits for next year.
        base = f.base(on.year)
        net = (base["short"] + base["long"] - base["carriedShort"] - base["carriedLong"]) / 100 - carry
        for i, lot in f.lots.items():
            share = 1 - lot["cost"] / 100 / worth_of[i]
            net += share * ((kept[i][k - 1] if k else worth_of[i]) - kept[i][k])
        lines, most = tax_lines(base, case["limit"])
        gain, used, carry = amount(most), amount(3_000), amount()
        s.Add(gain - used - carry == net)
        up, waiting = s.BoolVar(""), s.BoolVar("")
        s.Add(gain <= most * up)
        s.Add(used <= 3_000 * (1 - up))
        s.Add(carry <= 10 * biggest * waiting)
        s.Add(used >= 3_000 * waiting)
        tax = amount()
        for slope, start in lines:
            s.Add(tax >= slope * gain + start)
        costs.append(TAX * tax)

        for t in {f.job(t) for t in {lot["ticker"] for lot in f.lots.values()} | set(f.retirement)} | set(case["goal"]):
            held = sum(v[k] for i, v in kept.items() if f.job(f.lots[i]["ticker"]) == t)
            if t in case["goal"]:
                held += outside_bought[t][k]
                if t == BONDS:
                    costs.append(f.spans[k] * BONDS_TAXED * held)
                held += inside_bought[t][k]
            held += sum(v[k] for i, v in inside.items() if f.job(i) == t)
            over = amount()
            s.Add(over >= held - f.target.get(t, 0) / 100)
            costs.append(f.spans[k] * f.swing(t) * over)
            if t == BONDS:
                missing = amount()
                s.Add(missing >= f.target[t] / 100 - held)
                costs.append(f.spans[k] * BONDS_MISSING * missing)
    # Everything that is sold or bought costs a little.
    traded = all_outside + all_inside - sum(v[-1] for v in (*kept.values(), *inside.values()))
    traded += sum(v[-1] for v in (*outside_bought.values(), *inside_bought.values()))
    s.Minimize(sum(costs) + TRADING * traded)
    status = s.Solve()
    if status not in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        raise RuntimeError("SCIP found no answer")
    return s.Objective().BestBound()


def tax_lines(base, limit):
    """The tax on a gain as straight lines, none of them ever above it, and the largest gain the limit allows."""
    bill = lambda r: solve_return(r)["total"]
    owed = bill(base) - bill({**base, "short": 0, "long": 0, "carriedShort": 0, "carriedLong": 0})
    low, high = 0, 2_000_000_00
    if tax_on(base, high) > limit + owed:
        while high - low > 1:
            middle = (low + high) // 2
            low, high = (middle, high) if tax_on(base, middle) <= limit + owed else (low, middle)
        high = low
    # The corners of the curve seen from below. Where rates fall again further up, this cuts across the hump, so it is
    # never above the real tax. The points on either side of a corner are close enough that what is lost is cents.
    grid = sorted({min(high, g) for g in range(0, high + 500_00, 500_00)})
    corners = []
    for g in grid:
        new = (g, tax_on(base, g))
        while len(corners) > 1 and slope(corners[-2], corners[-1]) >= slope(corners[-1], new):
            corners.pop()
        corners.append(new)
    pairs = list(zip(corners, corners[1:])) or [((0, 0), (1, 0))]
    return [(slope(a, b), (a[1] - slope(a, b) * a[0]) / 100) for a, b in pairs], high / 100


def slope(a, b):
    return (b[1] - a[1]) / (b[0] - a[0])


def examine(job):
    """Everything wrong with one plan and, if a bound is wanted, how far it is from the best one and how far it says it is."""
    case, prices, bounded = job
    family, problems = Family(case, prices), []
    score = replay(family, problems)
    if not bounded:
        return problems, None
    best, claimed = bound(family), case["plan"]["within"] / 100
    # Two dollars of room for the solvers' own rounding.
    if score - best > claimed + 2 + 1e-5 * best:
        problems.append(f"it claims to be within ${claimed:,.0f} of the best, but SCIP finds ${score - best:,.0f}")
    if score < best - 2 - 1e-5 * best:
        problems.append(f"it scores ${best - score:,.0f} better than SCIP says is possible")
    return problems, (score - best, claimed)


def main(arguments):
    if len(arguments) not in (1, 2):
        sys.exit("usage: python3 plans.py plans.json [bounds]")
    with open(arguments[0], encoding="utf-8") as file:
        data = json.load(file)
    cases = data["cases"]
    every = max(1, len(cases) // int(arguments[1])) if len(arguments) == 2 else 1
    jobs = [(case, data["prices"], bool(pywraplp) and number % every == 0) for number, case in enumerate(cases)]
    failed, distances = 0, []
    with ProcessPoolExecutor() as pool:
        for number, (problems, distance) in enumerate(pool.map(examine, jobs, chunksize=1 if every == 1 else 8)):
            if distance:
                distances.append(distance)
            if problems:
                failed += 1
                case = cases[number]
                about = {k: case[k] for k in ("finish", "lastWages", "limit")} | {k: case["year"][k] for k in ("status", "wages", "long")}
                print(f"Case {number} {about}", *problems[:6], sep="\n  ")
    print(f"Plans: {len(cases)} replayed, {failed} with a problem")
    if distances:
        gaps = [real for real, _ in distances]
        print(f"Distance of {len(gaps)} from the best possible, by SCIP: ${max(0, gaps[0]):,.0f} for the opening plan, ${statistics.median(gaps):,.0f} for the middle one, ${max(gaps):,.0f} at most")
        print(f"The two solvers' bounds are at most ${max(abs(claimed - real) for real, claimed in distances):,.2f} apart")
    else:
        print("ortools is not installed, so the bound was not checked")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
