"""The local API. It listens on loopback only and serves the built web app."""

from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import date, datetime, time
from typing import Annotated, Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field

from . import catalog, nport, prices, transition
from .config import Settings, settings
from .db import Store
from .guard import Guard, GuardUnavailable, PrivacyError
from .ingest import Batch, Strict, store_batch
from .scan import TBILL, coverage_gaps, load_book, load_quotes, restricted_groups, run_scan
from .tax import harvest_value
from .taxdates import NY, is_trading_day, market_is_open, market_today, now_ny, previous_trading_day, trade_date

log = logging.getLogger("wcc.api")
SCAN_AT = time(16, 20)  # New York, after the closing prints
OPEN_POLL, CLOSED_POLL = 30, 1800
CSP = ("default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
       "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


class Hub:
    """Fans events out to connected browsers."""

    def __init__(self) -> None:
        self._queues: set[asyncio.Queue] = set()

    def send(self, event: str, data: Any) -> None:
        frame = f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"
        for q in self._queues:
            if q.full():
                q.get_nowait()  # a stalled tab only needs the newest events
            q.put_nowait(frame)

    async def listen(self):
        q: asyncio.Queue = asyncio.Queue(maxsize=50)
        self._queues.add(q)
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    yield await asyncio.wait_for(q.get(), 20)
                except TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            self._queues.discard(q)


class Feeds:
    """Background price, filing and scan jobs, and what they last reported."""

    def __init__(self, store: Store, hub: Hub, cfg: Settings):
        self.store, self.hub, self.cfg = store, hub, cfg
        self.price_error: str | None = None
        self.nport_error: str | None = None
        self.nport_failed: dict[str, str] = {}
        self._price_lock, self._nport_lock, self._scan_lock = asyncio.Lock(), asyncio.Lock(), asyncio.Lock()

    def symbols(self) -> list[str]:
        held = {r["symbol"] for r in self.store.rows("SELECT DISTINCT symbol FROM lots")}
        models = {s for m in catalog.models().values() for s in m["weights"]} - {"CASH"}
        # Yahoo does not quote CUSIPs, so do not send them.
        return sorted(s for s in held | models | {TBILL} if len(s) < 9)

    def funds(self) -> list[str]:
        return [s for s in self.symbols() if catalog.is_fund(s)]

    async def refresh_prices(self) -> dict:
        async with self._price_lock:
            symbols = self.symbols()
            today = market_today()
            have = {r["symbol"]: r["d"] for r in self.store.rows(
                "SELECT symbol, max(day) AS d FROM closes WHERE source = 'yahoo' GROUP BY symbol")}
            need = [s for s in symbols if s != TBILL and (s not in have or (today - have[s]).days > 4)]
            out = await prices.refresh(self.store, [s for s in symbols if s not in need])
            if need:
                more = await prices.refresh(self.store, need, history="2y")
                out = {k: {**out[k], **more[k]} for k in out}
            self.price_error = None if out["updated"] else next(iter(out["failed"].values()), None)
            if out["updated"]:
                self.hub.send("prices", {s: u["price"] for s, u in out["updated"].items()})
            self.hub.send("status", {})
            return {"updated": len(out["updated"]), "failed": out["failed"]}

    async def refresh_nport(self) -> dict:
        async with self._nport_lock:
            stocks = [s for s in self.symbols() if not catalog.is_fund(s) and s != TBILL]
            out = await nport.refresh(self.store, self.funds(), stocks=stocks,
                                      on_saved=lambda: self.hub.send("status", {}))
            self.nport_failed = out["failed"]
            worked = out["updated"] or out["current"]
            self.nport_error = None if worked else next(iter(out["failed"].values()), None)
            self.hub.send("status", {})
            return out

    async def scan(self, trigger: str) -> dict:
        async with self._scan_lock:
            out = await asyncio.to_thread(run_scan, self.store, trigger)
            self.hub.send("scan", out)
            return out

    def scan_due(self, now: datetime) -> bool:
        """True once per trading day after the close, and to catch up after downtime."""
        last = self.store.one("SELECT max(ran_at) AS at FROM scans WHERE trigger = 'daily'")["at"]
        day = now.date()
        if not is_trading_day(day) or now.time() < SCAN_AT:
            day = previous_trading_day(day)
        due = datetime.combine(day, SCAN_AT, NY)
        return last is None or last < due

    async def run(self) -> None:
        """Quotes on a timer, one scan per trading day, filings when they age out."""
        last_filings: date | None = None
        while True:
            try:
                await self.refresh_prices()
                if self.scan_due(now_ny()):
                    await self.scan("daily")
                if last_filings != market_today():
                    await self.refresh_nport()
                    last_filings = market_today()
            except Exception:
                log.exception("background refresh failed")
            now = now_ny()
            wait = OPEN_POLL if market_is_open(now) else CLOSED_POLL
            closing = datetime.combine(now.date(), SCAN_AT, NY)
            if now < closing:
                wait = min(wait, (closing - now).total_seconds() + 1)
            await asyncio.sleep(wait)


class ProfileIn(Strict):
    st_rate: Annotated[float, Field(ge=0, le=0.7)]
    lt_rate: Annotated[float, Field(ge=0, le=0.5)]
    ordinary_rate: Annotated[float, Field(ge=0, le=0.6)]
    ytd_st: Annotated[float, Field(ge=-1e10, le=1e10)]
    ytd_lt: Annotated[float, Field(ge=-1e10, le=1e10)]
    carry_st: Annotated[float, Field(ge=0, le=1e10)]
    carry_lt: Annotated[float, Field(ge=0, le=1e10)]


class NoteIn(Strict):
    note: Annotated[str, Field(max_length=280)]


class TransitionIn(Strict):
    household: Annotated[str, Field(max_length=16)]
    model: Annotated[str, Field(max_length=40)] | None = None
    targets: dict[Annotated[str, Field(max_length=12)], float] | None = None
    budgets: Annotated[list[float], Field(min_length=1, max_length=6)]
    growth: Annotated[float, Field(ge=-0.2, le=0.2)] = 0.05
    priority: str = "balanced"
    allow_short_term_gains: bool = False


def create_app(cfg: Settings = settings, store: Store | None = None, guard: Guard | None = None) -> FastAPI:
    store = store or Store(cfg.db_path)
    guard = guard or Guard()
    hub = Hub()
    feeds = Feeds(store, hub, cfg)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        tasks = [asyncio.create_task(asyncio.to_thread(guard.load))]
        if not cfg.offline:
            tasks.append(asyncio.create_task(feeds.run()))
        yield
        for task in tasks:
            task.cancel()

    app = FastAPI(title="Waterline", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.feeds = feeds

    @app.middleware("http")
    async def loopback_only(request: Request, call_next):
        """Refuse other hosts (DNS rebinding) and cross-site writes."""
        names = {"127.0.0.1", "localhost", "testserver"}
        if request.url.hostname not in names:
            return JSONResponse({"detail": "This server only answers on localhost."}, 403)
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin:
            host = origin.split("://", 1)[-1].rsplit(":", 1)[0]
            if host not in names:
                return JSONResponse({"detail": "Cross-site request refused."}, 403)
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Cross-site request refused."}, 403)
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = CSP
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, e: RequestValidationError):
        # The default handler echoes the submitted values. Report positions only.
        where = sorted({".".join("#" if isinstance(p, int) else str(p) for p in x["loc"][1:]) for x in e.errors()})
        why = sorted({x["msg"] for x in e.errors() if x["type"] == "value_error"})
        return JSONResponse({"detail": "Rejected: " + "; ".join([*why, *(w for w in where if w)][:5]), "fields": where}, 422)

    @app.exception_handler(PrivacyError)
    async def private(_: Request, e: PrivacyError):
        return JSONResponse({"detail": "Presidio found possible personal data. Nothing was saved.",
                             "entities": e.entities}, 422)

    @app.exception_handler(GuardUnavailable)
    async def no_guard(_: Request, e: GuardUnavailable):
        return JSONResponse({"detail": "Presidio could not start, so nothing can be saved. Reinstall with `uv sync`."}, 503)

    @app.exception_handler(transition.PlanError)
    async def no_plan(_: Request, e: transition.PlanError):
        return JSONResponse({"detail": str(e)}, 422)

    def latest_scan() -> dict | None:
        return store.one("SELECT * FROM scans ORDER BY ran_at DESC LIMIT 1")

    def findings(scan: dict | None, household: str | None = None) -> list[dict]:
        if not scan:
            return []
        extra, params = ("AND household_id = ?", [scan["id"], household]) if household else ("", [scan["id"]])
        rows = store.rows(f"SELECT * EXCLUDE (scan_id) FROM findings WHERE scan_id = ? {extra} "
                          "ORDER BY value DESC", params)
        return [{**r, "detail": json.loads(r["detail"])} for r in rows]

    def joint_value(rows: list[dict], profile) -> dict:
        """Ready harvests valued together: they share one pool of gains to offset."""
        ready = [f["detail"] for f in rows if f["kind"] == "harvest" and f["status"] == "ready"]
        v = harvest_value(sum(d["st_loss"] for d in ready), sum(d["lt_loss"] for d in ready), profile)
        return {
            "loss": sum(d["loss"] for d in ready),
            "tax_saved": v.tax_saved if ready else 0.0,
            "carried": v.carried if ready else 0.0,
            "cash_drag": sum(f["value"] for f in rows if f["kind"] == "cash"),
            "ready": len(ready),
            "locked": sum(f["status"] == "locked" for f in rows),
            "unverified": sum(f["status"] == "unverified" for f in rows),
        }

    def find(household_id: str):
        book = load_book(store, household_id)
        if not book:
            raise HTTPException(404, "No such household.")
        return book[0]

    @app.get("/api/status")
    def status():
        q = store.one("SELECT max(as_of) FILTER (source = 'yahoo') AS yahoo, "
                      "count(*) FILTER (source = 'synthetic') AS synthetic, count(*) AS total FROM quotes")
        f = store.one("SELECT count(*) AS n, min(report_date) AS oldest, max(report_date) AS newest FROM nport_filings")
        return {
            "prices": {"as_of": q["yahoo"], "synthetic": q["synthetic"] > 0, "count": q["total"],
                       "error": feeds.price_error, "market_open": market_is_open()},
            "nport": {"funds": f["n"], "oldest": f["oldest"], "newest": f["newest"],
                      "error": feeds.nport_error, "failed": feeds.nport_failed},
            "scan": latest_scan(),
            "guard": guard.state,
            "offline": cfg.offline,
            "synthetic_households": store.one("SELECT count(*) AS n FROM households WHERE synthetic")["n"],
        }

    @app.get("/api/book")
    def book():
        scan = latest_scan()
        by_household: dict[str, list] = defaultdict(list)
        for f in findings(scan):
            by_household[f["household_id"]].append(f)
        quotes = load_quotes(store)
        households, symbols, index = [], [], {}
        cols: dict[str, list] = {k: [] for k in ("household", "symbol", "qty", "basis", "age", "taxable", "id")}
        today = market_today()
        for i, hh in enumerate(load_book(store)):
            cash = sum(a.cash for a in hh.accounts.values())
            households.append({"id": hh.id, "accounts": len(hh.accounts), "cash": cash,
                               **joint_value(by_household[hh.id], hh.profile)})
            for lot in hh.lots:
                if lot.symbol not in index:
                    index[lot.symbol] = len(symbols)
                    symbols.append(lot.symbol)
                for k, v in (("household", i), ("symbol", index[lot.symbol]), ("qty", lot.qty),
                             ("basis", lot.basis), ("id", lot.id),
                             ("age", (today - lot.acquired).days if lot.acquired else None),
                             ("taxable", hh.accounts[lot.account_id].kind == "taxable")):
                    cols[k].append(v)
        flags: dict[str, str] = {}
        for rows in by_household.values():
            for f in rows:
                if f["kind"] == "harvest":
                    flags |= {lot: f["status"] for lot in f["detail"]["lots"]}
        return {
            "as_of": today, "households": households, "symbols": symbols,
            "prices": [quotes[s].price if s in quotes else None for s in symbols],
            "lots": cols, "flags": flags,
        }

    @app.get("/api/accounts")
    def accounts():
        """Which hashed accounts are already known, so an import can match them."""
        return store.rows("SELECT id, household_id AS household, kind FROM accounts "
                          "WHERE household_id NOT IN (SELECT id FROM households WHERE synthetic)")

    @app.get("/api/households/{household_id}")
    def household(household_id: str):
        hh = find(household_id)
        today = trade_date()
        quotes = load_quotes(store)
        rows = findings(latest_scan(), household_id)
        extra = store.one("SELECT note, synthetic FROM households WHERE id = ?", [household_id])
        positions: dict[tuple, dict] = {}
        for lot in hh.lots:
            p = positions.setdefault((lot.account_id, lot.symbol), {
                "account": lot.account_id, "symbol": lot.symbol, "qty": 0.0, "basis": 0.0, "lots": 0,
                "price": quotes[lot.symbol].price if lot.symbol in quotes else None})
            p["qty"] += lot.qty
            p["lots"] += 1
            p["basis"] = None if p["basis"] is None or lot.basis is None else p["basis"] + lot.basis
        return {
            "id": hh.id, **extra,
            "trade_date": today, "rolled_from": hh.rolled_from,
            "profile": hh.profile.__dict__,
            "accounts": [a.__dict__ for a in hh.accounts.values()],
            "positions": list(positions.values()),
            "findings": rows,
            "totals": joint_value(rows, hh.profile),
            "restricted": [{"group": g, **r} for g, r in restricted_groups(hh, today).items()],
            "gaps": coverage_gaps(hh, today),
        }

    @app.put("/api/households/{household_id}/profile")
    async def set_profile(household_id: str, body: ProfileIn):
        find(household_id)
        fields = body.model_dump() | {"tax_year": trade_date().year}
        with store.tx() as con:
            con.execute(f"UPDATE households SET {', '.join(f'{k} = ?' for k in fields)} WHERE id = ?",
                        [*fields.values(), household_id])
        return await feeds.scan("profile")

    @app.put("/api/households/{household_id}/note")
    def set_note(household_id: str, body: NoteIn):
        find(household_id)
        guard.check_note(body.note)
        with store.tx() as con:
            con.execute("UPDATE households SET note = ? WHERE id = ?", [body.note, household_id])
        return {"ok": True}

    @app.delete("/api/households/{household_id}")
    async def remove(household_id: str):
        find(household_id)
        with store.tx() as con:
            for table in ("lots", "activity"):
                con.execute(f"DELETE FROM {table} WHERE account_id IN "
                            "(SELECT id FROM accounts WHERE household_id = ?)", [household_id])
            for table, col in (("accounts", "household_id"), ("findings", "household_id"), ("households", "id")):
                con.execute(f"DELETE FROM {table} WHERE {col} = ?", [household_id])
        hub.send("scan", {})
        return {"ok": True}

    @app.get("/api/households/{household_id}/look-through")
    def look_through(household_id: str):
        hh = find(household_id)
        quotes = load_quotes(store)
        values: dict[str, float] = defaultdict(float)
        for lot in hh.lots:
            if lot.symbol in quotes:
                values[lot.symbol] += lot.qty * quotes[lot.symbol].price
        out = nport.look_through(store, dict(values))
        out["swaps"] = [
            {"from": f["symbol"], "to": f["detail"]["swap"],
             "overlap": nport.overlap(store, f["symbol"], f["detail"]["swap"])}
            for f in findings(latest_scan(), household_id)
            if f["kind"] == "harvest" and f["detail"]["swap"] and catalog.is_fund(f["symbol"])]
        return out

    @app.get("/api/models")
    def models():
        return [{"id": k, **m} for k, m in catalog.models().items()]

    @app.post("/api/transition")
    def make_plan(body: TransitionIn):
        hh = find(body.household)
        if body.targets is None and body.model not in catalog.models():
            raise transition.PlanError("Choose a model portfolio or give target weights.")
        targets = body.targets or catalog.models()[body.model]["weights"]
        request = transition.Request(targets, body.budgets, body.growth, body.priority, body.allow_short_term_gains)
        return transition.plan(hh, load_quotes(store), request, trade_date(), store)

    @app.post("/api/ingest")
    async def ingest(batch: Batch):
        await asyncio.to_thread(guard.check_symbols, batch.symbols)
        out = await asyncio.to_thread(store_batch, store, batch)
        if not cfg.offline:
            try:
                await feeds.refresh_prices()
            except Exception:
                log.exception("price refresh after import failed")
        await feeds.scan("import")
        return out

    @app.post("/api/scan")
    async def scan_now():
        return await feeds.scan("manual")

    @app.post("/api/refresh")
    async def refresh():
        if cfg.offline:
            raise HTTPException(409, "Feeds are off because WCC_OFFLINE=1.")
        priced = await feeds.refresh_prices()
        await feeds.scan("manual")
        return {"prices": priced, "nport": await feeds.refresh_nport()}

    @app.get("/api/stream")
    async def stream():
        return StreamingResponse(hub.listen(), media_type="text/event-stream",
                                 headers={"X-Accel-Buffering": "no"})

    if cfg.web_dir.is_dir():
        app.mount("/", StaticFiles(directory=cfg.web_dir, html=True), name="web")
    return app
