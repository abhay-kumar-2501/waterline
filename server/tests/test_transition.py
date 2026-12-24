from datetime import date, timedelta

import numpy as np
import pytest
from helpers import TODAY, account, household, lot, quote, trade

from wcc import transition as tr
from wcc.tax import net_year

Q = {"AAPL": quote(200), "MSFT": quote(400), "SPY": quote(500), "VTI": quote(250),
     "BND": quote(75), "INTC": quote(20), "VOO": quote(460)}
MODEL = {"VTI": 0.7, "BND": 0.28, "CASH": 0.02}


def concentrated(**profile):
    return household([account(cash=5_000)], [
        lot("AAPL", 2000, 40, date(2015, 5, 1)),
        lot("AAPL", 300, 190, date(2023, 5, 1)),
        lot("MSFT", 500, 250, date(2020, 5, 1)),
        lot("INTC", 3000, 45, date(2021, 5, 3)),
        lot("SPY", 200, 420, date(2025, 11, 3)),
    ], **profile)


def test_budgets_bind_and_the_replay_agrees():
    r = tr.plan(concentrated(), Q, tr.Request(MODEL, [50_000] * 4), TODAY)
    assert r["ok"], r["checks"]
    assert all(y["taxable_gain"] <= y["budget"] + 1 for y in r["years"])
    drifts = [r["start"]["drift"], *(y["drift"] for y in r["years"])]
    assert drifts == sorted(drifts, reverse=True) and drifts[-1] < drifts[0] - 0.2
    assert max(y["taxable_gain"] for y in r["years"]) > 40_000  # the budget is used


def test_no_short_term_gains_unless_allowed():
    r = tr.plan(concentrated(), Q, tr.Request(MODEL, [80_000] * 2), TODAY)
    first = r["years"][0]
    assert all(s["st_gain"] <= 0 for s in first["sells"])
    assert "SPY" not in {s["symbol"] for s in first["sells"]}


def test_zero_budget_still_harvests_losses_to_fund_gains():
    r = tr.plan(concentrated(), Q, tr.Request(MODEL, [0, 0]), TODAY)
    assert r["ok"]
    assert "INTC" in {s["symbol"] for s in r["years"][0]["sells"]}
    assert all(y["taxable_gain"] <= 1 for y in r["years"])


def test_carryforward_is_not_counted_twice():
    """A relaxed model could realize phantom gains now to bank losses for later."""
    r = tr.plan(concentrated(carry_lt=60_000), Q, tr.Request(MODEL, [0, 0, 0]), TODAY)
    assert r["ok"]
    realized = sum(s["st_gain"] + s["lt_gain"] for y in r["years"] for s in y["sells"])
    assert realized <= 60_000 + 1


def test_never_buys_what_it_sells_at_a_loss():
    hh = household([account(cash=200_000)], [lot("VTI", 400, 320, date(2021, 5, 3))])
    r = tr.plan(hh, Q, tr.Request({"VTI": 0.9, "BND": 0.1}, [10_000] * 2, growth=0.0), TODAY)
    assert r["ok"], r["checks"]
    for y in r["years"]:
        lost = {s["symbol"] for s in y["sells"] if s["st_gain"] + s["lt_gain"] < 0}
        assert not lost & {b["symbol"] for b in y["buys"]}


def test_history_restricts_the_first_tranche_only():
    recent = TODAY - timedelta(days=5)
    hh = concentrated()
    hh.trades = [trade("sell", "VTI", 10, recent, realized=-500), trade("buy", "INTC", 10, recent)]
    r = tr.plan(hh, Q, tr.Request(MODEL, [50_000] * 2), TODAY)
    assert r["ok"], r["checks"]
    assert "VTI" not in {b["symbol"] for b in r["years"][0]["buys"]}
    assert "INTC" not in {s["symbol"] for s in r["years"][0]["sells"]}
    assert "VTI" in {b["symbol"] for b in r["years"][1]["buys"]}


def test_gains_already_over_budget():
    r = tr.plan(concentrated(ytd_lt=90_000), Q, tr.Request(MODEL, [20_000, 20_000]), TODAY)
    assert r["ok"] and any("already realized" in w for w in r["warnings"])
    first = r["years"][0]
    assert first["budget"] == 20_000 and 20_000 < first["taxable_gain"] <= 90_001


@pytest.mark.parametrize("seed", range(12))
def test_solver_netting_matches_schedule_d(seed):
    """The MILP's tax must equal net_year on random books, not just the budget."""
    rng = np.random.default_rng(seed)
    names = ["AAPL", "MSFT", "INTC", "SPY", "VTI"]
    lots = [lot(s, int(rng.integers(20, 900)), Q[s].price * rng.uniform(0.3, 1.6),
                TODAY - timedelta(days=int(rng.integers(40, 2500))), id=f"{s}{k}")
            for s in names for k in range(3)]
    hh = household([account(cash=float(rng.uniform(0, 50_000)))], lots,
                   ytd_st=float(rng.uniform(-30_000, 30_000)), ytd_lt=float(rng.uniform(-30_000, 30_000)),
                   carry_st=float(rng.uniform(0, 20_000)), carry_lt=float(rng.uniform(0, 20_000)))
    req = tr.Request(MODEL, [float(rng.uniform(0, 60_000)) for _ in range(3)], allow_short_term_gains=True)
    s = tr._prepare(hh, Q, req, TODAY)
    model = tr._build(s, None, None)
    assert tr._solve(model, "HIGHS", time_limit=20.0) == "optimal"
    st, lt = hh.profile.carry_st, hh.profile.carry_lt
    budgets = tr._effective_budgets(s)
    for t in range(3):
        g = [0.0, 0.0] if t else list(tr._opening(s))
        for k, x in enumerate(s.lots):
            g[0 if s.short(x, t) else 1] += model.sell.value[k, t] * s.gain(x, t)
        y = net_year(*g, st, lt, hh.profile)
        assert y.taxable_gain <= budgets[t] + 1.0
        st, lt = y.carry_st, y.carry_lt
    r = tr.plan(hh, Q, req, TODAY)
    assert r["ok"], r["checks"]


def test_tracking_error_stage_runs_with_history(store):
    rng = np.random.default_rng(1)
    names = ["AAPL", "MSFT", "INTC", "SPY", "VTI", "BND"]
    days = [TODAY - timedelta(days=k) for k in range(300, 0, -1)]
    market = rng.normal(0, 0.01, 300)
    with store.tx() as con:
        for s in names:
            path = 100 * np.exp(np.cumsum(market * (0.1 if s == "BND" else 1) + rng.normal(0, 0.008, 300)))
            con.executemany("INSERT INTO closes VALUES (?, ?, ?, ?, 'test')",
                            [[s, d, float(x), float(x)] for d, x in zip(days, path)])
    r = tr.plan(concentrated(), Q, tr.Request(MODEL, [50_000] * 3), TODAY, store)
    assert r["ok"] and r["solver"]["stages"] == ["HiGHS MILP", "Clarabel QP"]
    assert r["years"][-1]["tracking_error"] < r["start"]["tracking_error"]


def test_bad_requests_are_explained():
    with pytest.raises(tr.PlanError, match="add up to"):
        tr.plan(concentrated(), Q, tr.Request({"VTI": 0.5}, [1]), TODAY)
    with pytest.raises(tr.PlanError, match="No price for target GLD"):
        tr.plan(concentrated(), Q, tr.Request({"GLD": 1.0}, [1]), TODAY)
