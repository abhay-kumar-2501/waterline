"""A synthetic book for trying the app. No row describes a real client.

    python -m wcc.demo               lots priced from real Yahoo history
    python -m wcc.demo --offline     prices are a random walk, labeled synthetic
"""

from __future__ import annotations

import argparse
import asyncio
import bisect
import math
import random
from datetime import UTC, datetime, time, timedelta

from . import catalog, prices
from .config import settings
from .db import Store
from .scan import TBILL, run_scan
from .taxdates import previous_trading_day, trade_date

FUNDS = ["SPY", "VOO", "VTI", "ITOT", "QQQ", "VUG", "VTV", "IWM", "IJR", "VEA", "IEFA", "VWO", "IEMG",
         "AGG", "BND", "MUB", "VTEB", "VNQ", "SCHH", "XLK", "XLE", "XLV"]
STOCKS = ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA", "JPM", "JNJ", "PFE", "MRNA", "INTC",
          "NKE", "DIS", "BA", "SBUX", "XOM", "CVX", "KO", "PG", "UNH", "UPS", "ADBE", "BRK-B"]


def random_walks(rng: random.Random, days: list) -> dict[str, dict]:
    out = {}
    market = [rng.gauss(0.0004, 0.010) for _ in days]
    for s in FUNDS + STOCKS:
        bond = (catalog.category(s) or "").endswith(("bond", "muni"))
        beta, noise = (0.12, 0.003) if bond else (1.0, 0.004) if s in FUNDS else (1.1, 0.018)
        drift = rng.gauss(0, 0.0005) if s in STOCKS else 0
        p, closes = rng.uniform(40, 320), []
        for d, m in zip(days, market, strict=True):
            p *= math.exp(beta * m + drift + rng.gauss(0, noise))
            closes.append({"day": d, "close": p, "adj_close": p})
        out[s] = {"price": p, "as_of": datetime.combine(days[-1], time(21), UTC), "closes": closes}
    out[TBILL] = {"price": 3.9, "as_of": datetime.combine(days[-1], time(21), UTC), "closes": []}
    return out


def seed(store: Store, households: int = 150, seed_value: int = 7) -> None:
    rng = random.Random(seed_value)
    today = trade_date()
    history: dict[str, tuple[list, list]] = {}
    for r in store.rows("SELECT symbol, list(day ORDER BY day) AS d, list(close ORDER BY day) AS c "
                        "FROM closes GROUP BY symbol"):
        history[r["symbol"]] = (r["d"], r["c"])
    funds = [s for s in FUNDS if s in history]
    stocks = [s for s in STOCKS if s in history]

    def past_price(symbol: str, age: int):
        days, closes = history[symbol]
        i = max(bisect.bisect_right(days, today - timedelta(days=age)) - 1, 0)
        return days[i], closes[i]

    hh_rows, acct_rows, lot_rows, act_rows = [], [], [], []
    n = 0
    for _ in range(households):
        hh = f"H-{rng.getrandbits(32):08X}"
        scale = rng.lognormvariate(0, 0.8)
        gains = rng.random() < 0.6
        hh_rows.append([hh, "", rng.choice([0.35, 0.408, 0.462]), rng.choice([0.15, 0.188, 0.238, 0.291]),
                        rng.choice([0.24, 0.32, 0.37]),
                        round(rng.uniform(0, 25_000) * scale) if gains and rng.random() < 0.4 else 0,
                        round(rng.uniform(5_000, 90_000) * scale) if gains else 0,
                        0, round(rng.uniform(2_000, 40_000)) if rng.random() < 0.12 else 0, True, today.year])
        kinds = ["taxable"] + rng.sample(["taxable", "ira", "roth"], rng.choice([0, 1, 1, 2]))
        covered = rng.random() > 0.12
        favorites = rng.sample(stocks, 9)
        for kind in kinds:
            acct = f"A-{rng.getrandbits(48):012X}"
            invested = 0.0
            drip = rng.random() < 0.15
            picks = rng.sample(funds, rng.randint(3, 6)) + (
                rng.sample(favorites, rng.randint(2, 7)) if kind == "taxable" else [])
            for symbol in picks:
                for _ in range(rng.choice([1, 2, 2, 3, 4])):
                    age = int(rng.triangular(32, 3000, 300))
                    if rng.random() < 0.035:
                        age = rng.randint(2, 29)
                    day, price = past_price(symbol, age)
                    qty = max(1, round(rng.uniform(4_000, 45_000) * scale / price))
                    n += 1
                    lot_rows.append([f"LD{n}", acct, symbol, qty, round(qty * price, 2), day])
                    invested += qty * price
                    if (today - day).days <= 30:
                        act_rows.append([f"TD{n}", acct, day, "buy", symbol, qty, None, drip])
            if kind == "taxable" and rng.random() < 0.10:
                n += 1
                day, price = past_price(rng.choice(favorites), rng.randint(3, 28))
                act_rows.append([f"TD{n}", acct, day, "sell", rng.choice(funds), 50,
                                 -round(rng.uniform(800, 9000), 2), False])
            cash = invested * (rng.uniform(0.08, 0.3) if rng.random() < 0.22 else rng.uniform(0.002, 0.03))
            acct_rows.append([acct, hh, kind, round(cash, 2), rng.choice([0.0001, 0.0005, 0.0045]), None, drip,
                              previous_trading_day(today), today - timedelta(days=200),
                              previous_trading_day(today) if covered else today - timedelta(days=rng.randint(8, 25))])
    with store.tx() as con:
        demo = "(SELECT id FROM households WHERE synthetic)"
        for table in ("lots", "activity"):
            con.execute(f"DELETE FROM {table} WHERE account_id IN (SELECT id FROM accounts WHERE household_id IN {demo})")
        con.execute(f"DELETE FROM accounts WHERE household_id IN {demo}")
        con.execute("DELETE FROM households WHERE synthetic")
        con.executemany(f"INSERT INTO households VALUES ({','.join('?' * 11)})", hh_rows)
        con.executemany(f"INSERT INTO accounts VALUES ({','.join('?' * 10)})", acct_rows)
        con.executemany("INSERT INTO lots VALUES (?, ?, ?, ?, ?, ?)", lot_rows)
        con.executemany("INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?, ?, ?)", act_rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--offline", action="store_true", help="use random-walk prices instead of Yahoo")
    ap.add_argument("--households", type=int, default=150)
    args = ap.parse_args()
    store = Store(settings.db_path)
    real = store.one("SELECT count(*) AS n FROM quotes WHERE source = 'yahoo'")["n"]
    if args.offline:
        if real:
            raise SystemExit("This database holds real quotes. Use a different WCC_DB for synthetic prices.")
        days, d = [], trade_date()
        while len(days) < 2100:
            d = previous_trading_day(d)
            days.append(d)
        prices.save(store, random_walks(random.Random(11), days[::-1]), "synthetic", True)
    else:
        with store.tx() as con:
            con.execute("DELETE FROM quotes WHERE source = 'synthetic'")
            con.execute("DELETE FROM closes WHERE source = 'synthetic'")
        extra = sorted({s for m in catalog.models().values() for s in m["weights"]} - {"CASH"})
        out = asyncio.run(prices.refresh(store, sorted({*FUNDS, *STOCKS, *extra, TBILL}), history="10y"))
        if len(out["updated"]) < 20:
            raise SystemExit(f"Yahoo Finance is not reachable: {next(iter(out['failed'].values()), 'no data')}. "
                             "Try again, or use --offline for synthetic prices.")
    seed(store, args.households)
    result = run_scan(store, "demo")
    print(f"{result['households']} synthetic households, {result['findings']} findings, as of {result['as_of']}")
    store.close()


if __name__ == "__main__":
    main()
