#!/usr/bin/env python3
"""Reads the raw fund filings again and checks what the site says about funds, prices and interest.

    python3 funds.py funds.json

Nothing here comes from the site's own reader. Companies are told apart by their legal entity number, and by the exact
security where a filing leaves that number out. Money is exact: whole cents and fractions, never floating point.
"""

import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, timedelta
from fractions import Fraction
from pathlib import Path

NAMESPACE = "{http://www.sec.gov/edgar/nport}"


def holdings(path):
    for h in ET.parse(path).getroot().iter(NAMESPACE + "invstOrSec"):
        text = lambda tag: (h.findtext(NAMESPACE + tag) or "").strip()
        isin = h.find(f"{NAMESPACE}identifiers/{NAMESPACE}isin")
        debt = h.find(NAMESPACE + "debtSec")
        yield {
            "lei": text("lei"), "cusip": text("cusip"), "isin": "" if isin is None else isin.get("value", ""),
            "name": text("name"), "kind": text("assetCat"), "units": text("units"),
            "balance": Fraction(text("balance") or 0), "value": Fraction(text("valUSD") or 0), "weight": Fraction(text("pctVal") or 0) / 100,
            "matures": None if debt is None else debt.findtext(NAMESPACE + "maturityDt"),
        }


def easter(year):
    """Sunday after the first full moon of spring, by the usual church tables."""
    a, (b, c) = year % 19, divmod(year, 100)
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    k = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m = (a + 11 * h + 22 * k) // 451
    month, rest = divmod(h + k - 7 * m + 114, 31)
    return date(year, month, rest + 1)


def paid_on(bought):
    """Government bonds change hands on the next business day. Around the end of a quarter, only two holidays matter."""
    day = bought + timedelta(1)
    while day.weekday() > 4 or (day.month, day.day) == (1, 1) or (day.month, day.day, day.weekday()) == (1, 2, 0) or day == easter(day.year) - timedelta(2):
        day += timedelta(1)
    return day


def nearest(amount):
    """Halves go up. Nothing here is ever negative."""
    return (2 * amount.numerator + amount.denominator) // (2 * amount.denominator)


def main(path):
    data = json.loads(Path(path).read_text())
    filings = {}
    for file in Path(data["cache"]).glob("*.xml"):
        head = file.open(encoding="utf-8").read(6000)
        # SPY is a trust of its own, without a series, so its filer number stands in.
        series = re.search(r"<seriesId>(\w+)", head) or re.search(r"<regCik>(\w+)", head)
        day = re.search(r"<repPdDate>([\d-]+)", head)
        if series and day:
            filings.setdefault((series[1], day[1]), file)
    failed = 0

    def report(what, count, wrong):
        nonlocal failed
        failed += bool(wrong)
        print(f"{what}: {count} compared, {len(wrong)} differ", *wrong[:5], sep="\n  " if wrong else "")

    # ---- Prices today: what SPY says its shares are worth
    spy = {h["cusip"]: h for h in holdings(filings[data["series"]["SPY"], data["today"]])}
    wrong = []
    for ticker in data["stocks"]:
        h = next(spy[i] for i in data["prices"][ticker]["ids"] if i in spy)
        if nearest(h["value"] / h["balance"] * 100) != data["prices"][ticker]["cents"]:
            wrong.append(f"{ticker}: {float(h['value'] / h['balance']):.4f}")
    report("Stock prices", len(data["stocks"]), wrong)

    # ---- What each fund owns, company by company
    number_of = {}  # security to legal entity number, wherever any fund gives it
    funds = {}
    for ticker, series in data["series"].items():
        funds[ticker] = [h for h in holdings(filings[series, data["today"]]) if h["kind"] == "EC" and h["weight"] > 0]
        for h in funds[ticker]:
            if re.fullmatch(r"[0-9A-Z]{20}", h["lei"]):
                for code in (h["cusip"], h["isin"]):
                    if re.search(r"[1-9A-Z]", code) and code != "N/A":
                        number_of.setdefault(code, h["lei"])

    def company(h):
        return number_of.get(h["cusip"]) or number_of.get(h["isin"]) or (h["lei"] if len(h["lei"]) == 20 else "") or h["isin"] or h["cusip"]

    weights = {}
    for ticker, owned in funds.items():
        weights[ticker] = defaultdict(Fraction)
        for h in owned:
            weights[ticker][company(h)] += h["weight"]
    wrong = []
    furthest = 0
    for p in data["pairs"]:
        a, b = weights[p["a"]], weights[p["b"]]
        same = sum(min(w, b[c]) for c, w in list(a.items()) if c in b)
        off = abs(float(same) - p["same"] / 1e8)
        furthest = max(furthest, off)
        if off > 0.0001:
            wrong.append(f"{p['a']} and {p['b']}: {float(same):.6%}, not {p['same'] / 1e8:.6%}")
    report("Fund overlaps", len(data["pairs"]), wrong)
    print(f"  The furthest apart are {furthest:.6%} of a fund")

    # ---- The companies behind the example's money
    inside = defaultdict(Fraction)
    for h in data["holdings"]:
        if h["ticker"] in weights:
            for c, w in weights[h["ticker"]].items():
                inside[c] += h["value"] * w
        elif h["ticker"] in data["stocks"]:
            stock = next(spy[i] for i in data["prices"][h["ticker"]]["ids"] if i in spy)
            inside[company(stock)] += h["value"]
    mine = sorted(inside.values(), reverse=True)
    wrong = [f"number {i + 1}, {e['name']}: {float(m) / 100:,.2f}, not {e['cents'] / 100:,.2f}" for i, (e, m) in enumerate(zip(data["inside"], mine)) if abs(m - e["cents"]) > 5]
    report("Companies behind the example's money, within five cents", len(data["inside"]), wrong)

    # ---- Interest on bills and on idle cash
    days = [date.fromisoformat(d) for d in data["dates"]]
    bills = []
    for day in data["dates"]:
        found = []
        for series in data["billFunds"]:
            for h in holdings(filings[series, day]) if (series, day) in filings else ():
                if h["matures"] and h["units"] == "PA" and h["balance"] > 0:
                    length = (date.fromisoformat(h["matures"]) - paid_on(date.fromisoformat(day))).days
                    found.append((abs(length - 91), length, h["value"] / h["balance"]))
        # The bill closest to three months, with its price to a hundred-millionth of a dollar.
        _, length, price = min(found, key=lambda f: f[0])
        bills.append((length, Fraction(nearest(price * 10**8), 10**8)))
    wrong = []
    for case in data["interest"]:
        in_bills = in_account = case["amount"]
        for i in range(case["since"], len(days) - 1):
            span = (days[i + 1] - days[i]).days
            length, price = bills[i]
            in_bills += nearest(in_bills * (1 - price) / price * Fraction(span, length))
            in_account += nearest(in_account * Fraction(case["rate"], 10_000) * Fraction(span, 365))
        length, price = bills[-1]
        ahead = nearest(case["amount"] * (1 - price) / price * Fraction(365, length)) - nearest(case["amount"] * Fraction(case["rate"], 10_000))
        got = in_bills - case["amount"], in_account - case["amount"], ahead
        if got != (case["bills"], case["account"], case["ahead"]):
            wrong.append(f"{case} but {got}")
    report("Interest, to the cent", len(data["interest"]), wrong)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
