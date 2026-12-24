import os
from datetime import date, timedelta

import pytest
from helpers import TODAY, account, household, lot, quote, trade

from wcc.db import Store
from wcc.scan import restricted_groups, run_scan, scan_cash, scan_harvest

Q = {"SPY": quote(80), "VOO": quote(80), "AAPL": quote(80), "^IRX": quote(4.2)}


def only(hh, quotes=Q):
    [f] = scan_harvest(hh, quotes, TODAY)
    return f


def test_clean_loss_is_ready():
    f = only(household([account()], [lot("SPY", 100, 100)], ytd_lt=50_000))
    assert f.status == "ready"
    assert f.detail["loss"] == 2000 and f.detail["lt_loss"] == 2000
    assert f.value == pytest.approx(2000 * 0.238)
    assert f.detail["no_buy_until"] == TODAY + timedelta(days=31)
    assert f.detail["swap"] not in (None, "VOO", "IVV")


@pytest.mark.parametrize("age,status", [(30, "locked"), (31, "ready")])
def test_day_30_locks_and_day_31_is_clear(age, status):
    bought = TODAY - timedelta(days=age)
    f = only(household([account()], [lot("SPY", 100, 100)], [trade("buy", "SPY", 5, bought)]))
    assert f.status == status
    if status == "locked":
        assert f.detail["clears"] == TODAY + timedelta(days=1)


def test_same_index_fund_bought_in_an_ira_locks_the_sale():
    hh = household([account(), account("IRA", "ira")], [
        lot("SPY", 100, 100), lot("VOO", 3, 79, TODAY - timedelta(days=5), "IRA")])
    f = only(hh)
    assert f.status == "locked"
    assert f.detail["blockers"][0]["in_ira"] and f.detail["blockers"][0]["symbol"] == "VOO"


def test_selling_the_recent_lot_itself_is_not_a_wash():
    recent = lot("AAPL", 100, 100, TODAY - timedelta(days=10))
    f = only(household([account()], [recent], [trade("buy", "AAPL", 100, recent.acquired)]))
    assert f.status == "ready"


def test_missing_activity_is_never_ready():
    f = only(household([account(), account("A2", covered=False)], [lot("SPY", 100, 100)]))
    assert f.status == "unverified"
    stale = account(activity_to=TODAY - timedelta(days=7))
    assert only(household([stale], [lot("SPY", 100, 100)])).status == "unverified"


def test_stale_price_and_undated_lot_are_unverified():
    old = {**Q, "SPY": quote(80, TODAY - timedelta(days=6))}
    assert only(household([account()], [lot("SPY", 100, 100)]), old).status == "unverified"
    assert only(household([account()], [lot("SPY", 100, 100, None)])).status == "unverified"


def test_ira_losses_and_small_losses_are_ignored():
    hh = household([account(), account("IRA", "ira")],
                   [lot("SPY", 100, 100, account="IRA"), lot("AAPL", 5, 100)])
    assert scan_harvest(hh, Q, TODAY) == []


def test_swap_avoids_funds_the_household_just_sold_at_a_loss():
    lots = [lot("SPY", 100, 100)]
    first = only(household([account()], lots)).detail["swap"]
    sold = [trade("sell", first, 10, TODAY - timedelta(days=3), realized=-900)]
    assert only(household([account()], lots, sold)).detail["swap"] != first


def test_unknown_sale_result_is_assumed_to_be_a_loss():
    day = TODAY - timedelta(days=4)
    hh = household([account()], [], [
        trade("sell", "SPY", 5, day), trade("sell", "AAPL", 5, day, realized=300)])
    out = restricted_groups(hh, TODAY)
    assert list(out) == ["index:sp500"]
    assert out["index:sp500"]["assumed"] and out["index:sp500"]["until"] == day + timedelta(days=31)


def test_cash_drag():
    acct = account(cash=100_000, sweep_yield=0.0005, cash_reserve=20_000)
    [f] = scan_cash(household([acct]), Q)
    assert f.detail["excess"] == 80_000
    assert f.value == pytest.approx(80_000 * (0.042 - 0.002 - 0.0005))
    assert scan_cash(household([acct]), {}) == []


def test_scan_round_trips_through_duckdb(store):
    with store.tx() as con:
        con.execute("INSERT INTO households (id, ytd_lt) VALUES ('H1', 50000)")
        con.execute("INSERT INTO accounts (id, household_id, kind, activity_from, activity_to) "
                    "VALUES ('A1', 'H1', 'taxable', '2026-01-01', '2026-06-15')")
        con.execute("INSERT INTO lots VALUES ('L1', 'A1', 'SPY', 100, 10000, ?)", [date(2024, 1, 10)])
        con.execute("INSERT INTO quotes VALUES ('SPY', 80, '2026-06-15 19:00+00', 'test')")
    assert run_scan(store, "test", TODAY)["findings"] == 1
    row = store.one("SELECT status, value, detail->>'loss' AS loss FROM findings")
    assert row["status"] == "ready" and float(row["loss"]) == 2000


def test_only_the_owner_can_read_the_database_files(tmp_path):
    before = os.umask(0o022)
    try:
        s = Store(tmp_path / "book" / "book.duckdb")
        with s.tx() as con:
            con.execute("INSERT INTO households (id) VALUES ('H1')")
        files = list((tmp_path / "book").iterdir())
        assert {f.name for f in files} == {"book.duckdb", "book.duckdb.wal"}
        assert all(f.stat().st_mode & 0o077 == 0 for f in [*files, tmp_path / "book"])
        s.close()
    finally:
        os.umask(before)
