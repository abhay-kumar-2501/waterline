"""The daily scan: sweep cash drag and wash-sale-safe tax-loss harvesting.

The wash-sale check covers every account in the household, IRAs included,
because a purchase in an IRA or a spouse's account also disallows the loss
(Rev. Rul. 2008-5; Pub. 550). When the data needed to prove a sale is clean is
missing, the finding is reported as `unverified`, never as `ready`.
"""

from __future__ import annotations

import json
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from . import catalog
from .db import Store
from .tax import TaxProfile, harvest_value, roll_forward
from .taxdates import (
    NY,
    WASH_DAYS,
    clear_date,
    in_wash_window,
    is_long_term,
    previous_trading_day,
    trade_date,
)

MIN_LOSS_USD = 500.0
MIN_LOSS_PCT = 0.03
MIN_DRAG_USD = 100.0
TBILL = "^IRX"  # 13-week T-bill discount yield, quoted in percent


@dataclass
class Account:
    id: str
    kind: str
    cash: float = 0.0
    sweep_yield: float | None = None
    cash_reserve: float | None = None
    drip: bool = False
    positions_as_of: date | None = None
    activity_from: date | None = None
    activity_to: date | None = None


@dataclass
class Lot:
    id: str
    account_id: str
    symbol: str
    qty: float
    basis: float | None
    acquired: date | None


@dataclass
class Trade:
    account_id: str
    trade_date: date
    side: str
    symbol: str
    qty: float
    realized: float | None = None
    reinvest: bool = False


@dataclass
class Quote:
    price: float
    as_of: datetime
    source: str = "test"


@dataclass
class Household:
    id: str
    profile: TaxProfile
    accounts: dict[str, Account] = field(default_factory=dict)
    lots: list[Lot] = field(default_factory=list)
    trades: list[Trade] = field(default_factory=list)
    rolled_from: int | None = None  # a closed tax year whose figures became carryforwards


@dataclass
class Finding:
    household_id: str
    account_id: str
    kind: str
    symbol: str | None
    status: str
    value: float
    detail: dict


def recent_purchases(hh: Household, today: date) -> list[Trade]:
    """Purchases in the look-back window, from lots and activity, de-duplicated.

    The same purchase normally shows up twice: once as an open lot and once as
    an activity row. For each account, symbol and day keep the larger total.
    """
    from_lots: dict[tuple, float] = defaultdict(float)
    from_activity: dict[tuple, float] = defaultdict(float)
    for lot in hh.lots:
        if lot.acquired and lot.acquired <= today and in_wash_window(today, lot.acquired):
            from_lots[lot.account_id, lot.symbol, lot.acquired] += lot.qty
    for t in hh.trades:
        if t.side == "buy" and t.trade_date <= today and in_wash_window(today, t.trade_date):
            from_activity[t.account_id, t.symbol, t.trade_date] += t.qty
    return [
        Trade(acct, day, "buy", sym, max(from_lots[k], from_activity[k]))
        for k in sorted(from_lots.keys() | from_activity.keys(), key=str)
        for acct, sym, day in [k]
    ]


def restricted_groups(hh: Household, today: date) -> dict[str, dict]:
    """Identity groups the household must not buy, with the date each one clears.

    A sale whose gain or loss is unknown is assumed to have been a loss.
    """
    out: dict[str, dict] = {}
    for t in hh.trades:
        if t.side != "sell" or not in_wash_window(today, t.trade_date):
            continue
        if t.realized is not None and t.realized >= 0:
            continue
        group = catalog.identity_group(t.symbol)
        until = clear_date(t.trade_date)
        if group not in out or until > out[group]["until"]:
            out[group] = {
                "symbol": t.symbol,
                "sold": t.trade_date,
                "until": until,
                "assumed": t.realized is None,
            }
    return out


def coverage_gaps(hh: Household, today: date) -> list[dict]:
    """Accounts whose activity does not span the whole look-back window."""
    need_from = today - timedelta(days=WASH_DAYS)
    need_to = previous_trading_day(today)
    return [
        {"account": a.id, "from": a.activity_from, "to": a.activity_to,
         "need_from": need_from, "need_to": need_to}
        for a in hh.accounts.values()
        if not (a.activity_from and a.activity_to
                and a.activity_from <= need_from and a.activity_to >= need_to)
    ]


def scan_harvest(hh: Household, quotes: dict[str, Quote], today: date) -> list[Finding]:
    purchases = recent_purchases(hh, today)
    restricted = restricted_groups(hh, today)
    gaps = coverage_gaps(hh, today)
    fresh_after = previous_trading_day(today)

    positions: dict[tuple[str, str], list[Lot]] = defaultdict(list)
    for lot in hh.lots:
        if hh.accounts[lot.account_id].kind != "taxable":
            continue
        quote = quotes.get(lot.symbol)
        if not quote or lot.basis is None:
            continue
        if lot.qty * quote.price < lot.basis:
            positions[lot.account_id, lot.symbol].append(lot)

    loss_groups = {catalog.identity_group(sym) for _, sym in positions}
    findings = []
    for (account_id, symbol), lots in positions.items():
        quote = quotes[symbol]
        basis = sum(lot.basis for lot in lots)
        loss = basis - sum(lot.qty for lot in lots) * quote.price
        if loss < MIN_LOSS_USD or loss < MIN_LOSS_PCT * basis:
            continue
        findings.append(
            _harvest_finding(hh, account_id, symbol, lots, quote, purchases,
                             restricted, loss_groups, gaps, fresh_after, today)
        )
    return findings


def _count(items: list, noun: str) -> str:
    return f"{len(items)} {noun}{'' if len(items) == 1 else 's'}"


def _harvest_finding(hh, account_id, symbol, lots, quote, purchases, restricted,
                     loss_groups, gaps, fresh_after, today) -> Finding:
    group = catalog.identity_group(symbol)
    qty = sum(lot.qty for lot in lots)
    undated = [lot.id for lot in lots if lot.acquired is None]
    # An undated lot is valued at the long-term rate, the smaller of the two.
    st_loss = sum(lot.basis - lot.qty * quote.price for lot in lots
                  if lot.acquired and not is_long_term(lot.acquired, today))
    total_loss = sum(lot.basis - lot.qty * quote.price for lot in lots)
    lt_loss = total_loss - st_loss

    # Shares being sold do not replace themselves (Rev. Rul. 56-602), so a recent
    # purchase counts only to the extent it is not one of the lots in this sale.
    sold_recent: dict[tuple, float] = defaultdict(float)
    for lot in lots:
        if lot.acquired:
            sold_recent[lot.account_id, lot.symbol, lot.acquired] += lot.qty
    blockers = []
    for p in purchases:
        if catalog.identity_group(p.symbol) != group:
            continue
        left = p.qty - sold_recent.get((p.account_id, p.symbol, p.trade_date), 0.0)
        if left > 1e-6:
            blockers.append({
                "account": p.account_id, "symbol": p.symbol, "qty": round(left, 4),
                "date": p.trade_date, "clears": clear_date(p.trade_date),
                "in_ira": hh.accounts[p.account_id].kind != "taxable",
            })

    drip = [a.id for a in hh.accounts.values() if a.drip and any(
        lot.account_id == a.id and catalog.identity_group(lot.symbol) == group for lot in hh.lots)]
    swap = next((s for s in catalog.swap_candidates(symbol)
                 if catalog.identity_group(s) not in restricted
                 and catalog.identity_group(s) not in loss_groups), None)

    reasons = []
    if quote.as_of.astimezone(NY).date() < fresh_after:
        reasons.append(f"The {symbol} price is from {quote.as_of.astimezone(NY).date():%b %-d}.")
    if undated:
        reasons.append(f"{_count(undated, 'lot')} without an acquisition date.")
    if gaps:
        reasons.append(f"{_count(gaps, 'account')} without activity for all 30 days before the sale.")

    if blockers:
        status = "locked"
    elif reasons:
        status = "unverified"
    else:
        status = "ready"

    value = harvest_value(st_loss, lt_loss, hh.profile)
    return Finding(
        hh.id, account_id, "harvest", symbol, status, round(value.tax_saved, 2),
        {
            "qty": round(qty, 4),
            "price": quote.price,
            "proceeds": round(qty * quote.price, 2),
            "loss": round(total_loss, 2),
            "st_loss": round(st_loss, 2),
            "lt_loss": round(lt_loss, 2),
            "carried": round(value.carried, 2),
            "lots": [lot.id for lot in lots],
            "blockers": blockers,
            "clears": max((b["clears"] for b in blockers), default=None),
            "swap": swap,
            "trade_date": today,
            "no_buy_until": clear_date(today),
            "drip_accounts": drip,
            "reasons": reasons,
        },
    )


def scan_cash(hh: Household, quotes: dict[str, Quote]) -> list[Finding]:
    bill = quotes.get(TBILL)
    if not bill:
        return []
    defaults = catalog.sweep_defaults()
    alternative = bill.price / 100 - defaults["alternative_haircut"]
    invested: dict[str, float] = defaultdict(float)
    for lot in hh.lots:
        if lot.symbol in quotes:
            invested[lot.account_id] += lot.qty * quotes[lot.symbol].price
    out = []
    for a in hh.accounts.values():
        reserve = a.cash_reserve
        if reserve is None:
            reserve = defaults["reserve_pct"] * (invested[a.id] + a.cash)
        sweep = defaults["default_yield"] if a.sweep_yield is None else a.sweep_yield
        excess = a.cash - reserve
        drag = excess * (alternative - sweep)
        if excess <= 0 or drag < MIN_DRAG_USD:
            continue
        out.append(Finding(
            hh.id, a.id, "cash", None, "ready", round(drag, 2),
            {
                "cash": round(a.cash, 2),
                "reserve": round(reserve, 2),
                "excess": round(excess, 2),
                "sweep_yield": sweep,
                "sweep_assumed": a.sweep_yield is None,
                "alternative_yield": round(alternative, 5),
                "bill_as_of": bill.as_of,
            },
        ))
    return out


def load_book(store: Store, household_id: str | None = None, today: date | None = None) -> list[Household]:
    year = (today or trade_date()).year
    where, params = ("WHERE h.id = ?", [household_id]) if household_id else ("", [])
    households: dict[str, Household] = {}
    for r in store.rows(f"SELECT * FROM households h {where} ORDER BY id", params):
        fields = TaxProfile.__dataclass_fields__
        profile, entered = TaxProfile(**{k: r[k] for k in fields}), r["tax_year"]
        closed = entered is not None and entered < year
        households[r["id"]] = Household(
            r["id"], roll_forward(profile, year - entered) if closed else profile,
            rolled_from=entered if closed else None)
    join = f"JOIN accounts a ON a.id = x.account_id JOIN households h ON h.id = a.household_id {where}"
    for r in store.rows(
        f"SELECT a.* FROM accounts a JOIN households h ON h.id = a.household_id {where} ORDER BY a.id", params
    ):
        owner = households[r.pop("household_id")]
        owner.accounts[r["id"]] = Account(**r)
    for r in store.rows(f"SELECT x.*, h.id AS hh FROM lots x {join} ORDER BY x.id", params):
        households[r.pop("hh")].lots.append(Lot(**r))
    for r in store.rows(
        f"SELECT x.account_id, x.trade_date, x.side, x.symbol, x.qty, x.realized, x.reinvest, h.id AS hh "
        f"FROM activity x {join} ORDER BY x.trade_date, x.id", params
    ):
        households[r.pop("hh")].trades.append(Trade(**r))
    return list(households.values())


def load_quotes(store: Store) -> dict[str, Quote]:
    return {r["symbol"]: Quote(r["price"], r["as_of"], r["source"])
            for r in store.rows("SELECT * FROM quotes")}


def run_scan(store: Store, trigger: str, today: date | None = None) -> dict:
    """Scan every household for a sale on `today`, by default the next possible trade date."""
    today = today or trade_date()
    book = load_book(store, today=today)
    quotes = load_quotes(store)
    findings = [f for hh in book for f in scan_harvest(hh, quotes, today) + scan_cash(hh, quotes)]
    scan_id = uuid.uuid4().hex
    with store.tx() as con:
        con.execute("INSERT INTO scans VALUES (?, ?, ?, ?, ?, ?)",
                    [scan_id, datetime.now(UTC), today, trigger, len(book), len(findings)])
        if findings:
            con.executemany(
                "INSERT INTO findings VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [[scan_id, f.household_id, f.account_id, f.kind, f.symbol, f.status, f.value,
                  json.dumps(f.detail, default=str)] for f in findings])
        # Keep 90 days of history; findings are cheap to recompute.
        old = datetime.now(UTC) - timedelta(days=90)
        con.execute("DELETE FROM findings WHERE scan_id IN (SELECT id FROM scans WHERE ran_at < ?)", [old])
        con.execute("DELETE FROM scans WHERE ran_at < ?", [old])
    return {"id": scan_id, "households": len(book), "findings": len(findings), "as_of": today}
