"""ETF holdings from SEC Form N-PORT.

Lookup path, all public SEC endpoints:
  ticker -> series id   www.sec.gov/files/company_tickers_mf.json
  ticker -> CIK         www.sec.gov/files/company_tickers.json (unit trusts such as SPY)
  series -> latest NPORT-P filing   www.sec.gov/cgi-bin/browse-edgar (Atom)
  filing -> primary_doc.xml

Funds file N-PORT monthly but only the quarter-end month is public, 60 days
later, so holdings are two to five months old. The report date is always shown.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

import httpx
from lxml import etree

from .catalog import is_fund
from .db import Store

log = logging.getLogger("wcc.nport")
BASE = "https://www.sec.gov"
# SEC asks automated clients to identify themselves with a contact address.
# Set SEC_USER_AGENT to your firm's; nothing personal is sent by default.
DEFAULT_AGENT = "waterline/0.1 (local research tool)"
REFRESH_AFTER_DAYS = 7
CUSIP = re.compile(r"(?!0+$)[0-9A-Z*@#]{8}[0-9]")
ISIN = re.compile(r"[A-Z]{2}[0-9A-Z]{9}[0-9]")
LEI = re.compile(r"(?!0+$)[0-9A-Z]{18}[0-9]{2}")


class SecError(Exception):
    pass


@dataclass
class Filing:
    accession: str
    report_date: date
    net_assets: float | None
    holdings: list[dict] = field(default_factory=list)


def _parser() -> etree.XMLParser:
    return etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True)


def parse_nport(xml: bytes, accession: str = "") -> Filing:
    root = etree.fromstring(xml, _parser())

    def text(node, path: str) -> str | None:
        found = node.find("/".join(f"{{*}}{p}" for p in path.split("/")))
        value = found.text.strip() if found is not None and found.text else None
        return None if value in (None, "", "N/A", "XXXX") else value

    form = root.find("{*}formData")
    if form is None:
        raise SecError("not an N-PORT document")
    reported = text(form, "genInfo/repPdDate")
    if not reported:
        raise SecError("no report date")
    assets = text(form, "fundInfo/netAssets")
    filing = Filing(accession, date.fromisoformat(reported), float(assets) if assets else None)

    for sec in form.iterfind("{*}invstOrSecs/{*}invstOrSec"):
        pct = text(sec, "pctVal")
        if pct is None:
            continue
        ids = {etree.QName(c).localname: c.get("value") for c in sec.iterfind("{*}identifiers/*")}
        isin, cusip, lei = _valid(ISIN, ids.get("isin")), _valid(CUSIP, text(sec, "cusip")), _valid(LEI, text(sec, "lei"))
        name = text(sec, "name") or text(sec, "title") or "Unnamed holding"
        # Filers differ on foreign shares: some give a CUSIP, some only the ISIN.
        # The ISIN is the common one, and for US and Canadian issues it contains the CUSIP.
        security = isin[2:11] if isin and isin[:2] in ("US", "CA") else isin
        filing.holdings.append({
            "key": security or cusip or lei or name,
            "lei": lei,
            "name": name,
            "name_key": name_key(name),
            "ticker": ids.get("ticker"),
            "asset_cat": text(sec, "assetCat"),
            "country": text(sec, "invCountry"),
            "weight": float(pct) / 100,
        })
    return filing


def _valid(shape: re.Pattern, value: str | None) -> str | None:
    value = (value or "").strip().upper()
    return value if shape.fullmatch(value) else None


def parse_atom(xml: bytes) -> list[dict]:
    """Filings from an EDGAR browse feed, newest first."""
    root = etree.fromstring(xml, _parser())
    out = []
    for entry in root.iterfind("{*}entry/{*}content"):
        get = lambda tag: (entry.findtext(f"{{*}}{tag}") or "").strip()  # noqa: E731
        if get("filing-type").startswith("NPORT-P") and get("accession-number"):
            out.append({"accession": get("accession-number"), "href": get("filing-href"),
                        "filed": get("filing-date")})
    return sorted(out, key=lambda f: f["filed"], reverse=True)


class Sec:
    """A small SEC client that stays well under the 10 requests/second limit."""

    def __init__(self, client: httpx.AsyncClient | None = None):
        agent = os.environ.get("SEC_USER_AGENT", DEFAULT_AGENT)
        self._client = client or httpx.AsyncClient(
            headers={"User-Agent": agent}, timeout=60, follow_redirects=True)
        self._gate = asyncio.Lock()
        self._ids: dict[str, str] | None = None
        self.names: dict[str, str] = {}

    async def get(self, url: str, **params) -> bytes:
        async with self._gate:
            await asyncio.sleep(0.2)
            try:
                r = await self._client.get(url, params=params or None)
            except httpx.HTTPError as e:
                raise SecError(f"{type(e).__name__}: {e}") from e
        if r.status_code == 403:
            raise SecError("SEC refused the request (403). Set SEC_USER_AGENT to a name and contact address.")
        if r.status_code != 200:
            raise SecError(f"HTTP {r.status_code} from {httpx.URL(url).path}")
        return r.content

    async def ids(self) -> dict[str, str]:
        """Ticker -> series id, falling back to CIK for funds without a series."""
        if self._ids is None:
            stocks = json.loads(await self.get(f"{BASE}/files/company_tickers.json"))
            funds = json.loads(await self.get(f"{BASE}/files/company_tickers_mf.json"))
            table = {r["ticker"]: f"{r['cik_str']:010d}" for r in stocks.values()}
            cols = {name: i for i, name in enumerate(funds["fields"])}
            table |= {row[cols["symbol"]]: row[cols["seriesId"]] for row in funds["data"]}
            self.names = {r["ticker"]: r["title"] for r in stocks.values()}
            self._ids = table
        return self._ids

    async def latest(self, symbol: str) -> dict:
        ident = (await self.ids()).get(symbol)
        if not ident:
            raise SecError("not in the SEC ticker files")
        feed = await self.get(f"{BASE}/cgi-bin/browse-edgar", action="getcompany", CIK=ident,
                              type="NPORT-P", dateb="", owner="include", count="10", output="atom")
        filings = parse_atom(feed)
        if not filings:
            raise SecError("no public N-PORT filing")
        return filings[0]

    async def filing(self, ref: dict) -> Filing:
        match = re.search(r"/Archives/edgar/data/(\d+)/", ref["href"])
        if not match:
            raise SecError("unexpected filing link")
        folder = ref["accession"].replace("-", "")
        xml = await self.get(f"{BASE}/Archives/edgar/data/{match[1]}/{folder}/primary_doc.xml")
        # Large index funds list 10,000+ positions; keep the event loop free.
        return await asyncio.to_thread(parse_nport, xml, ref["accession"])

    async def close(self) -> None:
        await self._client.aclose()


async def refresh(store: Store, symbols: list[str], sec: Sec | None = None, force: bool = False,
                  stocks: list[str] | None = None, on_saved: Callable[[], None] = lambda: None) -> dict:
    """Update fund holdings, and issuer names for `stocks` so look-through can match them."""
    own = sec is None
    sec = sec or Sec()
    known = {r["symbol"]: r for r in store.rows("SELECT * FROM nport_filings")}
    updated, current, failed = [], [], {}
    named = {r["symbol"] for r in store.rows("SELECT symbol FROM issuers")}
    unnamed = [x for x in stocks or [] if x not in named]
    try:
        if unnamed:
            try:
                await sec.ids()
            except SecError as e:
                failed["issuer names"] = str(e)
            rows = [[x, sec.names[x]] for x in unnamed if x in sec.names]
            if rows:
                with store.tx() as con:
                    con.executemany("INSERT OR REPLACE INTO issuers VALUES (?, ?)", rows)
        for symbol in symbols:
            have = known.get(symbol)
            if have and not force and (datetime.now(UTC) - have["fetched_at"]).days < REFRESH_AFTER_DAYS:
                current.append(symbol)
                continue
            try:
                ref = await sec.latest(symbol)
                if have and have["accession"] == ref["accession"]:
                    with store.tx() as con:
                        con.execute("UPDATE nport_filings SET fetched_at = ? WHERE symbol = ?",
                                    [datetime.now(UTC), symbol])
                    current.append(symbol)
                    continue
                filing = await sec.filing(ref)
            except SecError as e:
                failed[symbol] = str(e)
                continue
            await asyncio.to_thread(save, store, symbol, filing)
            updated.append(symbol)
            on_saved()
    finally:
        if own:
            await sec.close()
    if failed:
        log.warning("N-PORT failed for %s", failed)
    return {"updated": updated, "current": current, "failed": failed}


def save(store: Store, symbol: str, filing: Filing) -> None:
    merged: dict[str, dict] = {}
    for h in filing.holdings:
        if h["key"] in merged:
            merged[h["key"]]["weight"] += h["weight"]
        else:
            merged[h["key"]] = dict(h)
    cols: dict[str, list] = defaultdict(list)
    for h in merged.values():
        for k, v in h.items():
            cols[k].append(v)
    with store.tx() as con:
        con.execute("DELETE FROM nport_holdings WHERE symbol = ?", [symbol])
        con.execute("INSERT OR REPLACE INTO nport_filings VALUES (?, ?, ?, ?, ?)",
                    [symbol, filing.accession, filing.report_date, filing.net_assets, datetime.now(UTC)])
        if merged:
            con.execute(
                f"INSERT INTO nport_holdings SELECT ?, {'unnest(?::VARCHAR[]), ' * 7} unnest(?::DOUBLE[])",
                [symbol, *(cols[k] for k in ("key", "lei", "name", "name_key", "ticker", "asset_cat", "country",
                                             "weight"))])


def overlap(store: Store, a: str, b: str) -> float | None:
    """Shared weight of two funds: the sum of min(weight) over common holdings."""
    have = store.one("SELECT count(*) AS n FROM nport_filings WHERE symbol IN (?, ?)", [a, b])
    if a == b or have["n"] < 2:
        return None
    row = store.one(
        "SELECT coalesce(sum(least(x.weight, y.weight)), 0) AS w FROM nport_holdings x "
        "JOIN nport_holdings y ON x.holding_key = y.holding_key "
        "WHERE x.symbol = ? AND y.symbol = ? AND x.weight > 0 AND y.weight > 0", [a, b])
    return row["w"]


# One key per issuer. The LEI is exact; without one, use the LEI other funds give
# that name in that country, and failing that the name and country themselves.
_ISSUERS = """
WITH known AS (
  SELECT name_key, country, min(lei) AS lei FROM nport_holdings
  WHERE lei IS NOT NULL GROUP BY ALL HAVING count(DISTINCT lei) = 1
), held AS (
  SELECT h.symbol, h.name, h.name_key, h.asset_cat, h.country, h.weight,
         coalesce(h.lei, k.lei, h.name_key || '|' || coalesce(h.country, '')) AS issuer
  FROM nport_holdings h
  LEFT JOIN known k ON h.lei IS NULL AND k.name_key = h.name_key AND k.country = h.country
  WHERE h.weight > 0
)
"""


def look_through(store: Store, values: dict[str, float], limit: int = 15) -> dict:
    """Combine direct positions with what each fund holds, by issuer.

    `values` maps symbol -> market value. Funds without a filing on record are
    reported as opaque instead of being dropped.
    """
    total = sum(values.values())
    filings = {r["symbol"]: r for r in store.rows("SELECT * FROM nport_filings")}
    funds = [s for s in values if s in filings]
    names = {r["symbol"]: r["name"] for r in store.rows("SELECT * FROM issuers")}
    direct = {s: names.get(s, s) for s in values if s not in filings and not is_fund(s)}
    exposure: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))

    for r in store.rows(_ISSUERS + "SELECT issuer, symbol, sum(weight) AS w FROM held "
                                   "WHERE symbol IN (SELECT unnest(?::VARCHAR[])) GROUP BY ALL", [funds]):
        exposure[r["issuer"]][r["symbol"]] += values[r["symbol"]] * r["w"]

    # A name can fit several issuers: Pfizer Inc and India's Pfizer Ltd, or a parent
    # and the subsidiary that sells its bonds. A US-listed stock is the US equity.
    match = {r["name_key"]: r["issuer"] for r in store.rows(
        _ISSUERS + "SELECT name_key, arg_max(issuer, (asset_cat = 'EC', country = 'US', weight)) AS issuer "
                   "FROM held WHERE name_key IN (SELECT unnest(?::VARCHAR[])) GROUP BY 1",
        [[name_key(n) for n in direct.values()]])}
    labels = {}
    for symbol, name in direct.items():
        issuer = match.get(name_key(name), symbol)
        labels.setdefault(issuer, name)
        exposure[issuer]["direct"] += values[symbol]

    top = sorted(exposure.items(), key=lambda kv: -sum(kv[1].values()))[:limit]
    # Filers spell names differently. Prefer one that is not all capitals.
    labels |= {r["issuer"]: r["name"] for r in store.rows(
        _ISSUERS + "SELECT issuer, arg_max(name, (name <> upper(name), asset_cat = 'EC', weight)) AS name "
                   "FROM held WHERE issuer IN (SELECT unnest(?::VARCHAR[])) GROUP BY 1", [[k for k, _ in top]])}
    return {
        "total": total,
        "top": [{"name": _THE.sub("", labels[k]), "value": sum(via.values()),
                 "share": sum(via.values()) / total if total else 0,
                 "via": dict(sorted(via.items(), key=lambda kv: -kv[1]))} for k, via in top],
        "opaque": [{"symbol": s, "value": v} for s, v in values.items() if s not in filings and is_fund(s)],
        "filings": [{"symbol": s, "report_date": filings[s]["report_date"]} for s in funds],
    }


_THE = re.compile(r"\s*(/The|\(The\))$", re.I)
_STATE = re.compile(r"[/\\]\s*[A-Z]{2,3}\s*[/\\]?\s*$")
_LEGAL = re.compile(
    r"\b(INC|INCORPORATED|CORP|CORPORATION|CO|COS|COMPANY|COMPANIES|PLC|LTD|LIMITED|LLC|LP|THE|AND|"
    r"CLASS [A-C]|CL [A-C]|COM|NV|SA|AG|SE)\b")


def name_key(name: str) -> str:
    """Fold filers' spellings of one company name together.

    SEC titles put surnames first ("HORTON D R INC /DE/"), so word order is ignored.
    """
    s = _STATE.sub(" ", name.upper())
    s = re.sub(r"['\u2019]S\b", "S", s).replace(".COM", " COM").replace(".", "")
    s = re.sub(r"[^A-Z0-9]+", " ", s)
    s = re.sub(r"\b(HLDGS?|HOLDING)\b", "HOLDINGS", s)
    s = re.sub(r"\b([A-Z]) (?=[A-Z]\b)", r"\1", s)
    return " ".join(sorted(_LEGAL.sub(" ", s).split())) or name.upper()
