from datetime import UTC, date, datetime, time

from wcc.scan import Account, Household, Lot, Quote, Trade
from wcc.tax import TaxProfile

TODAY = date(2026, 6, 15)  # a Monday


def quote(price: float, day: date = TODAY) -> Quote:
    return Quote(price, datetime.combine(day, time(19, 0), UTC))


def account(id="A1", kind="taxable", covered=True, **kw) -> Account:
    span = {"activity_from": date(2026, 1, 1), "activity_to": TODAY} if covered else {}
    return Account(id, kind, **{**span, **kw})


def household(accounts, lots=(), trades=(), **profile) -> Household:
    return Household("H1", TaxProfile(**profile), {a.id: a for a in accounts}, list(lots), list(trades))


def lot(symbol, qty, unit_basis, acquired=date(2024, 1, 10), account="A1", id=None) -> Lot:
    basis = None if unit_basis is None else qty * unit_basis
    return Lot(id or f"{account}-{symbol}-{acquired}-{qty}", account, symbol, qty, basis, acquired)


def trade(side, symbol, qty, day, realized=None, account="A1") -> Trade:
    return Trade(account, day, side, symbol, qty, realized)
