"""Yahoo Finance prices, read from the public v8 chart endpoint.

The endpoint is unofficial: it has no SLA and Yahoo's terms limit it to personal
use. Everything downstream reads the `quotes` and `closes` tables, so a licensed
feed can replace this module without touching anything else.

Only ticker symbols are sent. No household, quantity or basis leaves the machine.
"""

from __future__ import annotations

import asyncio
import logging
import random
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import httpx

from .db import Store

log = logging.getLogger("wcc.prices")
URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
# Yahoo answers 429 to clients without a browser-style agent.
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; waterline/0.1)"}


class FeedError(Exception):
    pass


def parse_chart(payload: dict) -> tuple[dict, list[dict]]:
    """Return (quote, daily closes) from a v8 chart response."""
    chart = payload.get("chart") or {}
    if chart.get("error") or not chart.get("result"):
        raise FeedError((chart.get("error") or {}).get("description", "empty response"))
    result = chart["result"][0]
    meta = result["meta"]
    if meta.get("regularMarketPrice") is None or meta.get("regularMarketTime") is None:
        raise FeedError("no market price in response")
    quote = {
        "price": float(meta["regularMarketPrice"]),
        "as_of": datetime.fromtimestamp(meta["regularMarketTime"], UTC),
    }
    zone = ZoneInfo(meta.get("exchangeTimezoneName") or "America/New_York")
    indicators = result.get("indicators") or {}
    raw = (indicators.get("quote") or [{}])[0].get("close") or []
    adjusted = (indicators.get("adjclose") or [{}])[0].get("adjclose") or raw
    closes = [
        {"day": datetime.fromtimestamp(ts, zone).date(), "close": float(c), "adj_close": float(a)}
        for ts, c, a in zip(result.get("timestamp") or [], raw, adjusted, strict=False)
        if c is not None and a is not None
    ]
    return quote, closes


async def fetch(client: httpx.AsyncClient, symbol: str, span: str) -> tuple[dict, list[dict]]:
    delay = 1.0
    for attempt in range(4):
        try:
            r = await client.get(URL.format(symbol=symbol), params={"range": span, "interval": "1d"})
        except httpx.HTTPError as e:
            raise FeedError(f"{type(e).__name__}: {e}") from e
        if r.status_code in (429, 502, 503) and attempt < 3:
            await asyncio.sleep(delay + random.random())
            delay *= 2
            continue
        if r.status_code != 200:
            raise FeedError(f"HTTP {r.status_code}")
        return parse_chart(r.json())
    raise FeedError("rate limited")


async def refresh(store: Store, symbols: list[str], history: str | None = None,
                  client: httpx.AsyncClient | None = None) -> dict:
    """Fetch quotes, plus daily closes when `history` is a range such as "2y"."""
    own = client is None
    client = client or httpx.AsyncClient(headers=HEADERS, timeout=15)
    gate = asyncio.Semaphore(4)
    updated: dict[str, dict] = {}
    failed: dict[str, str] = {}

    async def one(symbol: str) -> None:
        async with gate:
            try:
                quote, closes = await fetch(client, symbol, history or "1d")
            except FeedError as e:
                failed[symbol] = str(e)
                return
        updated[symbol] = {**quote, "closes": closes}

    try:
        await asyncio.gather(*(one(s) for s in symbols))
    finally:
        if own:
            await client.aclose()
    save(store, updated, "yahoo", bool(history))
    if failed:
        log.warning("%d of %d symbols failed, e.g. %s", len(failed), len(symbols), next(iter(failed.items())))
    return {
        "updated": {s: {"price": u["price"], "as_of": u["as_of"]} for s, u in updated.items()},
        "failed": failed,
    }


def save(store: Store, data: dict[str, dict], source: str, history: bool) -> None:
    if not data:
        return
    with store.tx() as con:
        con.executemany(
            "INSERT OR REPLACE INTO quotes VALUES (?, ?, ?, ?)",
            [[s, u["price"], u["as_of"], source] for s, u in data.items()])
        if history:
            rows = [(s, c["day"], c["close"], c["adj_close"], source)
                    for s, u in data.items() for c in u["closes"]]
            # Replace whole series: adjusted closes are restated after each dividend.
            con.executemany("DELETE FROM closes WHERE symbol = ?", [[s] for s in data])
            _bulk_closes(con, rows)


def _bulk_closes(con, rows: list[tuple]) -> None:
    if not rows:
        return
    symbols, days, closes, adjusted, sources = (list(c) for c in zip(*rows, strict=True))
    con.execute(
        "INSERT OR REPLACE INTO closes SELECT unnest(?::VARCHAR[]), unnest(?::DATE[]), "
        "unnest(?::DOUBLE[]), unnest(?::DOUBLE[]), unnest(?::VARCHAR[])",
        [symbols, days, closes, adjusted, sources])
