"""Parser tests. The payloads are small hand-written documents in each source's published format."""

import asyncio
from datetime import date
from xml.sax.saxutils import escape

import httpx
import pytest

from wcc import nport, prices

CHART = {"chart": {"error": None, "result": [{
    "meta": {"symbol": "SPY", "regularMarketPrice": 501.5, "regularMarketTime": 1781553600,
             "exchangeTimezoneName": "America/New_York"},
    "timestamp": [1781271000, 1781530200, 1781616600],
    "indicators": {"quote": [{"close": [498.0, None, 501.5]}], "adjclose": [{"adjclose": [497.0, None, 501.5]}]},
}]}}


def xml(*holdings, report="2026-09-30"):
    body = "".join(
        f"<invstOrSec><name>{escape(n)}</name><lei>{lei}</lei><title>{escape(n)}</title><cusip>{c}</cusip>"
        f"<identifiers><isin value='{i}'/></identifiers><balance>1</balance><valUSD>1</valUSD>"
        f"<pctVal>{w}</pctVal><assetCat>EC</assetCat><invCountry>{country}</invCountry></invstOrSec>"
        for n, c, i, w, lei, country in (h + ("N/A", "US")[len(h) - 4:] for h in holdings))
    return (f"<edgarSubmission xmlns='http://www.sec.gov/edgar/nport'><formData><genInfo>"
            f"<repPdEnd>2026-12-31</repPdEnd><repPdDate>{report}</repPdDate></genInfo>"
            f"<fundInfo><netAssets>1000.5</netAssets></fundInfo><invstOrSecs>{body}</invstOrSecs>"
            f"</formData></edgarSubmission>").encode()


AAPL = ("Apple Inc", "037833100", "US0378331005", 7.0)
MSFT = ("Microsoft Corp", "594918104", "US5949181045", 6.0)
XOM = ("Exxon Mobil Corp", "30231G102", "US30231G1022", 1.0)


def test_parse_chart_skips_gaps():
    quote, closes = prices.parse_chart(CHART)
    assert quote["price"] == 501.5
    assert [c["close"] for c in closes] == [498.0, 501.5] and closes[0]["adj_close"] == 497.0
    with pytest.raises(prices.FeedError, match="No data found"):
        prices.parse_chart({"chart": {"result": None, "error": {"description": "No data found"}}})


def test_refresh_sends_only_symbols_and_isolates_failures(store):
    seen = []

    def answer(req):
        seen.append(str(req.url) + str(req.content))
        return httpx.Response(200, json=CHART) if "SPY" in str(req.url) else httpx.Response(404)

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as c:
            return await prices.refresh(store, ["SPY", "ZZZZ"], history="2y", client=c)

    out = asyncio.run(go())
    assert list(out["updated"]) == ["SPY"] and out["failed"] == {"ZZZZ": "HTTP 404"}
    assert store.one("SELECT count(*) AS n FROM closes")["n"] == 2
    assert not any(k in s for s in seen for k in ("H-", "A-", "qty", "basis"))


def test_parse_nport():
    f = nport.parse_nport(xml(AAPL, ("Cash", "000000000", "", 0.5)))
    assert f.report_date == date(2026, 9, 30) and f.net_assets == 1000.5
    assert f.holdings[0]["key"] == "037833100" and f.holdings[0]["weight"] == pytest.approx(0.07)
    assert f.holdings[1]["key"] == "Cash"


def test_nport_lookup_overlap_and_look_through(store):
    docs = {"0000000001-26-000001": xml(AAPL, MSFT), "0000000001-26-000002": xml(AAPL, XOM)}

    def answer(req):
        path, q = req.url.path, req.url.params
        if path.endswith("company_tickers.json"):
            return httpx.Response(200, json={"0": {"cik_str": 320193, "ticker": "AAPL", "title": "Apple Inc."}})
        if path.endswith("company_tickers_mf.json"):
            return httpx.Response(200, json={"fields": ["cik", "seriesId", "classId", "symbol"],
                                             "data": [[1, "S000000001", "C1", "VTI"], [1, "S000000002", "C2", "VTV"]]})
        if path.endswith("browse-edgar"):
            n = q["CIK"][-1]
            acc = f"0000000001-26-00000{n}"
            return httpx.Response(200, content=(
                "<feed xmlns='http://www.w3.org/2005/Atom'><entry><content type='text/xml'>"
                f"<accession-number>{acc}</accession-number><filing-date>2026-11-27</filing-date>"
                f"<filing-href>https://www.sec.gov/Archives/edgar/data/1/{acc.replace('-', '')}/{acc}-index.htm</filing-href>"
                "<filing-type>NPORT-P</filing-type></content></entry></feed>").encode())
        for acc, doc in docs.items():
            if acc.replace("-", "") in path:
                return httpx.Response(200, content=doc)
        return httpx.Response(404)

    async def go():
        client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
        return await nport.refresh(store, ["VTI", "VTV", "NOPE"], nport.Sec(client), stocks=["AAPL"])

    out = asyncio.run(go())
    assert out["updated"] == ["VTI", "VTV"] and "NOPE" in out["failed"]
    assert nport.overlap(store, "VTI", "VTV") == pytest.approx(0.07)
    assert nport.overlap(store, "VTI", "SPY") is None
    r = nport.look_through(store, {"VTI": 1000, "AAPL": 500, "SPY": 200})
    top = r["top"][0]
    assert top["value"] == pytest.approx(570) and set(top["via"]) == {"direct", "VTI"}
    assert r["opaque"] == [{"symbol": "SPY", "value": 200}]


# Names, identifiers and countries below are as the funds filed them for 2026-09-30.
def load(store, **funds):
    for symbol, holdings in funds.items():
        nport.save(store, symbol, nport.parse_nport(xml(*holdings)))


def test_companies_with_the_same_name_stay_apart(store):
    load(store,
         ITOT=[("Pfizer, Inc.", "717081103", "US7170811035", 2.0, "765LHXWGK1KXCLTFYQ30", "US")],
         AGG=[("PFIZER INC", "717081EA7", "US717081EA70", 1.0, "765LHXWGK1KXCLTFYQ30", "US")],
         VWO=[("Pfizer Ltd", "N/A", "INE182A01018", 3.0, "335800XKH6F1JFLUBO78", "IN")])
    with store.tx() as con:
        con.execute("INSERT INTO issuers VALUES ('PFE', 'PFIZER INC')")
    top = nport.look_through(store, {"ITOT": 1000, "AGG": 1000, "VWO": 1000, "PFE": 100})["top"]
    assert [(e["name"], e["value"], set(e["via"])) for e in top] == [
        ("Pfizer, Inc.", pytest.approx(130), {"direct", "ITOT", "AGG"}), ("Pfizer Ltd", pytest.approx(30), {"VWO"})]


def test_a_holding_without_an_lei_joins_the_issuer_other_funds_name(store):
    load(store,
         VTI=[("Exxon Mobil Corp", "30231G102", "US30231G1022", 1.0, "J3WHBG0MTS7O8ZVMDC91", "US")],
         XLE=[("Exxon Mobil Corp", "30231G102", "US30231G1022", 20.0)])
    [only] = nport.look_through(store, {"VTI": 100, "XLE": 100})["top"]
    assert only["value"] == pytest.approx(21)


def test_overlap_counts_a_foreign_share_filed_under_different_identifiers(store):
    load(store,
         ITOT=[("Linde PLC", "N/A", "IE000S9YS762", 0.4)],
         VTV=[("Linde PLC", "G54950103", "IE000S9YS762", 0.9)])
    assert nport.overlap(store, "ITOT", "VTV") == pytest.approx(0.004)


@pytest.mark.parametrize("sec_title,fund_name", [
    ("HORTON D R INC /DE/", "DR Horton, Inc."), ("SCHWAB CHARLES CORP", "Charles Schwab Corp. (The)"),
    ("MCDONALDS CORP", "McDonald's Corp."), ("ELI LILLY & Co", "Eli Lilly and Co"),
    ("AMAZON COM INC", "Amazon.com, Inc."), ("Walt Disney Co", "Walt Disney Co/The"),
    ("O REILLY AUTOMOTIVE INC", "O'Reilly Automotive, Inc.")])
def test_name_key_folds_spellings(sec_title, fund_name):
    assert nport.name_key(sec_title) == nport.name_key(fund_name)


def test_name_key_keeps_different_companies_apart():
    assert nport.name_key("Graham Corp.") != nport.name_key("Graham Holdings Co.")
