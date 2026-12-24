"""Writes a redacted batch from the browser into DuckDB."""

from __future__ import annotations

import hashlib
from collections import Counter
from datetime import UTC, date, datetime, time
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from .catalog import normalize
from .db import Store
from .guard import valid_symbol
from .taxdates import market_today

AccountId = Annotated[str, StringConstraints(pattern=r"^A-[0-9A-F]{12}$")]
HouseholdId = Annotated[str, StringConstraints(pattern=r"^H-[0-9A-F]{8}$")]
Money = Annotated[float, Field(ge=-1e12, le=1e12, allow_inf_nan=False)]
Quantity = Annotated[float, Field(gt=0, le=1e12, allow_inf_nan=False)]


class Strict(BaseModel):
    # Unknown fields are refused, so a new browser field cannot leak by accident.
    model_config = ConfigDict(extra="forbid")


class _Symbol(Strict):
    symbol: Annotated[str, StringConstraints(max_length=12)]

    @field_validator("symbol")
    @classmethod
    def known_shape(cls, v: str) -> str:
        v = normalize(v)
        if not valid_symbol(v):
            raise ValueError("not a ticker or CUSIP")
        return v


class AccountIn(Strict):
    id: AccountId
    household: HouseholdId
    kind: Literal["taxable", "ira", "roth", "other_deferred"]
    cash: Money | None = None
    sweep_yield: Annotated[float, Field(ge=0, le=0.2)] | None = None


class LotIn(_Symbol):
    account: AccountId
    qty: Quantity
    basis: Annotated[float, Field(ge=0, le=1e12)] | None = None
    acquired: date | None = None
    price: Annotated[float, Field(gt=0, le=1e9)] | None = None


class ActivityIn(_Symbol):
    account: AccountId
    date: date
    side: Literal["buy", "sell"]
    qty: Quantity
    realized: Money | None = None
    reinvest: bool = False


class Batch(Strict):
    kind: Literal["positions", "activity"]
    as_of: date
    covers_from: date | None = None
    covers_to: date | None = None
    accounts: Annotated[list[AccountIn], Field(min_length=1, max_length=5000)]
    lots: Annotated[list[LotIn], Field(max_length=200_000)] = []
    activity: Annotated[list[ActivityIn], Field(max_length=200_000)] = []

    @model_validator(mode="after")
    def consistent(self) -> Batch:
        ids = {a.id for a in self.accounts}
        if any(r.account not in ids for r in [*self.lots, *self.activity]):
            raise ValueError("row refers to an account that is not in the batch")
        latest = date.fromordinal(market_today().toordinal() + 1)
        dates = [self.as_of, self.covers_to, *(r.acquired for r in self.lots), *(r.date for r in self.activity)]
        if any(d and d > latest for d in dates):
            raise ValueError("a date is in the future")
        if self.kind == "activity" and not (self.covers_from and self.covers_to):
            raise ValueError("activity needs the period it covers")
        return self

    @property
    def symbols(self) -> set[str]:
        return {r.symbol for r in [*self.lots, *self.activity]}


def _ids(prefix: str, keys: list[tuple]) -> list[str]:
    """Stable ids; identical rows in one file get distinct ones."""
    seen: Counter = Counter()
    out = []
    for key in keys:
        seen[key] += 1
        out.append(prefix + hashlib.sha256(repr((key, seen[key])).encode()).hexdigest()[:20])
    return out


def store_batch(store: Store, b: Batch) -> dict:
    with store.tx() as con:
        for a in b.accounts:
            con.execute("INSERT INTO households (id) VALUES (?) ON CONFLICT DO NOTHING", [a.household])
            con.execute(
                "INSERT INTO accounts (id, household_id, kind) VALUES (?, ?, ?) "
                "ON CONFLICT (id) DO UPDATE SET household_id = excluded.household_id, kind = excluded.kind",
                [a.id, a.household, a.kind])
            if a.sweep_yield is not None:
                con.execute("UPDATE accounts SET sweep_yield = ? WHERE id = ?", [a.sweep_yield, a.id])

        if b.kind == "positions":
            # A positions file is a full snapshot of each account in it.
            con.executemany("DELETE FROM lots WHERE account_id = ?", [[a.id] for a in b.accounts])
            con.executemany("UPDATE accounts SET cash = ?, positions_as_of = ? WHERE id = ?",
                            [[a.cash or 0.0, b.as_of, a.id] for a in b.accounts])
            ids = _ids("L", [(r.account, r.symbol, r.acquired, r.qty, r.basis) for r in b.lots])
            if ids:
                con.executemany("INSERT INTO lots VALUES (?, ?, ?, ?, ?, ?)", [
                    [i, r.account, r.symbol, r.qty, r.basis, r.acquired]
                    for i, r in zip(ids, b.lots, strict=True)])
            # Custodian prices fill gaps (bonds, mostly); a live quote always wins.
            closing = datetime.combine(b.as_of, time(21, 0), UTC)
            prices = {r.symbol: r.price for r in b.lots if r.price}
            if prices:
                con.executemany(
                    "INSERT INTO quotes VALUES (?, ?, ?, 'custodian') ON CONFLICT (symbol) DO UPDATE "
                    "SET price = excluded.price, as_of = excluded.as_of "
                    "WHERE quotes.source = 'custodian' AND quotes.as_of <= excluded.as_of",
                    [[s, p, closing] for s, p in prices.items()])
        else:
            ids = _ids("T", [(r.account, r.date, r.side, r.symbol, r.qty) for r in b.activity])
            if ids:
                con.executemany(
                    "INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE "
                    "SET realized = coalesce(excluded.realized, activity.realized)", [
                        [i, r.account, r.date, r.side, r.symbol, r.qty, r.realized, r.reinvest]
                        for i, r in zip(ids, b.activity, strict=True)])
            for a in b.accounts:
                _extend_coverage(con, a.id, b.covers_from, b.covers_to)
            reinvested = {r.account for r in b.activity if r.reinvest}
            if reinvested:
                con.executemany("UPDATE accounts SET drip = TRUE WHERE id = ?", [[a] for a in reinvested])
    return {"accounts": len(b.accounts), "lots": len(b.lots), "activity": len(b.activity)}


def _extend_coverage(con, account: str, start: date, end: date) -> None:
    """Join the new period to the recorded one only if they touch.

    With a hole between them, keep the later period: it is the one that can prove
    the last 30 days.
    """
    have = con.execute("SELECT activity_from, activity_to FROM accounts WHERE id = ?", [account]).fetchone()
    if have and have[0] and have[1]:
        if start.toordinal() <= have[1].toordinal() + 1 and have[0].toordinal() <= end.toordinal() + 1:
            start, end = min(start, have[0]), max(end, have[1])
        elif have[1] > end:
            return
    con.execute("UPDATE accounts SET activity_from = ?, activity_to = ? WHERE id = ?", [start, end, account])
