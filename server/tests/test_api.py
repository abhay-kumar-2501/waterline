from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from wcc.api import create_app
from wcc.config import Settings
from wcc.guard import Guard, GuardUnavailable, PrivacyError, valid_cusip, valid_symbol
from wcc.taxdates import market_today, previous_trading_day

pytestmark = pytest.mark.presidio
A, A2, H = "A-0123456789AB", "A-0123456789AC", "H-01234567"


@pytest.fixture(scope="module")
def guard():
    g = Guard()
    g.load()
    return g


@pytest.fixture
def client(store, guard):
    cfg = Settings(db_path=Path(":memory:"), offline=True, web_dir=Path("/nonexistent"))
    with TestClient(create_app(cfg, store, guard)) as c:
        yield c


def positions(**kw):
    today = market_today()
    return {"kind": "positions", "as_of": str(today),
            "accounts": [{"id": A, "household": H, "kind": "taxable", "cash": 50_000, "sweep_yield": 0.0005}],
            "lots": [{"account": A, "symbol": "SPY", "qty": 100, "basis": 60_000, "acquired": "2024-02-01",
                      "price": 500}], **kw}


def activity(rows, start=60, end=0):
    today = market_today()
    return {"kind": "activity", "as_of": str(today), "covers_from": str(today - timedelta(days=start)),
            "covers_to": str(today - timedelta(days=end)),
            "accounts": [{"id": A, "household": H, "kind": "taxable"}], "activity": rows}


@pytest.mark.parametrize("text", [
    "John Smith wants to retire early", "SSN 536-22-8841", "call 415-555-0134", "maria.g@example.com",
    "acct 88231745", "lives at 14 Maple Street", "met with maria gonzalez on tuesday"])
def test_notes_with_personal_data_are_refused(guard, text):
    with pytest.raises(PrivacyError):
        guard.check_note(text)


@pytest.mark.parametrize("text", [
    "Low basis tech, retires in 2029", "Wants California munis", "Hold energy until Q3", ""])
def test_ordinary_notes_pass(guard, text):
    guard.check_note(text)


def test_symbols():
    assert valid_cusip("037833100") and not valid_cusip("037833101")
    assert valid_symbol("BRK-B") and not valid_symbol("536228841")
    assert not valid_symbol("JOHNSMITH") and not valid_symbol("12345678")


def test_ingest_scan_and_detail(client):
    assert client.post("/api/ingest", json=positions()).status_code == 200
    d = client.get(f"/api/households/{H}").json()
    assert d["accounts"][0]["cash"] == 50_000
    [f] = [f for f in d["findings"] if f["kind"] == "harvest"]
    assert f["status"] == "unverified" and f["detail"]["loss"] == 10_000

    assert client.post("/api/ingest", json=activity([])).status_code == 200
    d = client.get(f"/api/households/{H}").json()
    assert d["gaps"] == []
    # A custodian price stamped today is fresh, so nothing blocks the sale now.
    assert [f["status"] for f in d["findings"] if f["kind"] == "harvest"] == ["ready"]

    buy = {"account": A, "date": str(market_today() - timedelta(days=9)), "side": "buy", "symbol": "VOO", "qty": 4}
    client.post("/api/ingest", json=activity([buy]))
    client.post("/api/ingest", json=activity([buy]))  # the same file twice adds nothing
    d = client.get(f"/api/households/{H}").json()
    [f] = [f for f in d["findings"] if f["kind"] == "harvest"]
    assert f["status"] == "locked" and f["detail"]["blockers"][0]["qty"] == 4


def test_after_the_close_everything_is_dated_to_the_next_session(client, clock):
    clock(2026, 6, 18, 16, 20)  # a Thursday; Friday is Juneteenth
    client.post("/api/ingest", json=positions())
    client.post("/api/ingest", json=activity([]))
    d = client.get(f"/api/households/{H}").json()
    [f] = [f for f in d["findings"] if f["kind"] == "harvest"]
    assert f["status"] == "ready" and d["trade_date"] == f["detail"]["trade_date"] == "2026-06-22"
    assert f["detail"]["no_buy_until"] == "2026-07-23"
    # Activity through Wednesday is no longer enough: something may have been bought today.
    client.post("/api/ingest", json=positions(accounts=[
        {"id": A2, "household": "H-76543210", "kind": "taxable"}], lots=[
        {"account": A2, "symbol": "SPY", "qty": 100, "basis": 60_000, "acquired": "2024-02-01", "price": 500}]))
    late = activity([], end=1) | {"accounts": [{"id": A2, "household": "H-76543210", "kind": "taxable"}]}
    client.post("/api/ingest", json=late)
    d = client.get("/api/households/H-76543210").json()
    assert [f["status"] for f in d["findings"]] == ["unverified"] and d["gaps"][0]["need_to"] == "2026-06-18"


def test_a_closed_tax_year_becomes_carryforwards(client, clock):
    clock(2026, 12, 30, 11)
    client.post("/api/ingest", json=positions())
    profile = {"st_rate": 0.4, "lt_rate": 0.2, "ordinary_rate": 0.35, "ytd_st": 0, "ytd_lt": -20_000,
               "carry_st": 0, "carry_lt": 1_000}
    client.put(f"/api/households/{H}/profile", json=profile)
    d = client.get(f"/api/households/{H}").json()
    assert d["rolled_from"] is None and d["profile"]["ytd_lt"] == -20_000
    clock(2026, 12, 31, 16, 0)  # a sale can now only trade in 2027
    d = client.get(f"/api/households/{H}").json()
    assert d["rolled_from"] == 2026
    assert (d["profile"]["ytd_lt"], d["profile"]["carry_lt"]) == (0, 18_000)
    client.put(f"/api/households/{H}/profile", json=profile | {"ytd_lt": 0, "carry_lt": 18_000})
    d = client.get(f"/api/households/{H}").json()
    assert d["rolled_from"] is None and d["profile"]["carry_lt"] == 18_000


def test_positions_are_a_snapshot(client):
    client.post("/api/ingest", json=positions())
    client.post("/api/ingest", json=positions(lots=[]))
    assert client.get(f"/api/households/{H}").json()["positions"] == []


@pytest.mark.parametrize("change", [
    {"client_name": "Jane Roe"},
    {"accounts": [{"id": "8823-1745", "household": H, "kind": "taxable"}]},
    {"lots": [{"account": A, "symbol": "536228841", "qty": 1}]},
    {"lots": [{"account": A, "symbol": "SPY", "qty": 1, "description": "JANE ROE IRA"}]},
    {"lots": [{"account": A2, "symbol": "SPY", "qty": 1}]},
])
def test_malformed_batches_store_nothing_and_echo_nothing(client, store, change):
    r = client.post("/api/ingest", json=positions(**change))
    assert r.status_code == 422
    assert not any(s in r.text for s in ("Jane", "JANE", "8823", "536228841"))
    assert store.one("SELECT count(*) AS n FROM accounts")["n"] == 0


def test_note_endpoint_never_echoes(client):
    client.post("/api/ingest", json=positions())
    r = client.put(f"/api/households/{H}/note", json={"note": "Call Jane Roe, SSN 536-22-8841"})
    assert r.status_code == 422 and "US_SSN" in r.json()["entities"] and "8841" not in r.text
    assert client.get(f"/api/households/{H}").json()["note"] == ""


def test_import_stops_when_presidio_is_missing(store):
    class Broken(Guard):
        def load(self):
            self._error = "ImportError"

    cfg = Settings(db_path=Path(":memory:"), offline=True, web_dir=Path("/nonexistent"))
    with TestClient(create_app(cfg, store, Broken())) as c:
        assert c.post("/api/ingest", json=positions()).status_code == 503
    assert store.one("SELECT count(*) AS n FROM lots")["n"] == 0
    with pytest.raises(GuardUnavailable):
        Broken().scan("x")


def test_only_local_pages_may_call(client):
    assert client.get("/api/status", headers={"host": "evil.example"}).status_code == 403
    assert client.post("/api/scan", headers={"origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/scan", headers={"origin": "http://localhost:8787"}).status_code == 200


def test_transition_endpoint(client):
    client.post("/api/ingest", json=positions(lots=[
        {"account": A, "symbol": s, "qty": 100, "basis": 20_000, "acquired": "2020-02-03", "price": p}
        for s, p in {"SPY": 500, "VTI": 250, "VEA": 50, "VWO": 45, "BND": 75, "VTEB": 50}.items()]))
    client.post("/api/ingest", json=activity([]))
    r = client.post("/api/transition", json={"household": H, "model": "global-60-40", "budgets": [10_000, 10_000]})
    assert r.status_code == 200 and r.json()["ok"], r.text
    r = client.post("/api/transition", json={"household": H, "targets": {"SPY": 0.4}, "budgets": [1]})
    assert r.status_code == 422 and "add up to" in r.json()["detail"]


def test_coverage_with_a_hole_keeps_the_later_period(client):
    client.post("/api/ingest", json=positions())
    client.post("/api/ingest", json=activity([], start=200, end=100))
    client.post("/api/ingest", json=activity([], start=20, end=0))
    a = client.get(f"/api/households/{H}").json()["accounts"][0]
    assert a["activity_from"] == str(market_today() - timedelta(days=20))
    client.post("/api/ingest", json=activity([], start=110, end=15))
    a = client.get(f"/api/households/{H}").json()["accounts"][0]
    assert a["activity_from"] == str(market_today() - timedelta(days=110))
    assert a["activity_to"] == str(market_today())


def test_guard_makes_no_network_calls(monkeypatch):
    import socket

    def refuse(*a, **k):
        raise AssertionError("the privacy gate tried to open a connection")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket, "getaddrinfo", refuse)
    g = Guard()
    assert "EMAIL_ADDRESS" in g.scan("write to maria.g@example.co.uk")
    assert g.state == "ready"


def test_daily_scan_runs_once_and_catches_up(store):
    from datetime import datetime

    from wcc.api import Feeds, Hub
    from wcc.taxdates import NY

    feeds = Feeds(store, Hub(), Settings(offline=True))
    close = datetime(2026, 6, 15, 16, 20, tzinfo=NY)
    assert feeds.scan_due(close)
    with store.tx() as con:
        con.execute("INSERT INTO scans VALUES ('s', ?, '2026-06-15', 'daily', 0, 0)", [close + timedelta(minutes=1)])
    assert not feeds.scan_due(close + timedelta(hours=3))
    assert not feeds.scan_due(close + timedelta(hours=18))  # next morning, before the close
    assert feeds.scan_due(close + timedelta(days=1))
    assert previous_trading_day(close.date()).weekday() == 4
