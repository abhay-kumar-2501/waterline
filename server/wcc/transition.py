"""Multi-year, capital-gains-budgeted transition to a target allocation.

Two CVXPY solves, then an independent replay:

1. A mixed-integer linear program (HiGHS) minimizes drift from target plus
   discounted tax and trading cost. Binaries make two rules exact that a convex
   relaxation gets wrong: Schedule D netting with carryforwards (otherwise the
   solver can "prepay" tax to bank a fictitious loss and slip past a later
   year's budget), and never buying a security in the same tranche that sells a
   substantially identical one at a loss.
2. With those binaries fixed the problem is a convex QP. Clarabel re-solves it
   with tracking variance added, using two years of daily returns.
3. Trades are rounded to whole shares and replayed through `tax.net_year` and
   the wash-sale rules. A plan that fails the replay is reported as failed.

Assumptions, all surfaced to the caller: every security appreciates at the same
constant `growth`, taxes are paid from outside the accounts, and dividends and
new deposits are ignored.
"""

from __future__ import annotations

import math
import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date

import cvxpy as cp
import numpy as np

from . import catalog
from .db import Store
from .scan import Household, Quote, coverage_gaps, recent_purchases, restricted_groups
from .tax import ORDINARY_OFFSET_CAP, net_year
from .taxdates import clear_date, in_wash_window, is_long_term, tranche_dates

CASH = "CASH"
DISCOUNT = 0.97
PRIORITIES = {"tax": 0.15, "balanced": 0.6, "speed": 3.0}


class PlanError(ValueError):
    """The request cannot be planned; the message is safe to show."""


@dataclass
class Request:
    targets: dict[str, float]
    budgets: list[float]  # net taxable gain allowed per tax year, in dollars
    growth: float = 0.05
    priority: str = "balanced"
    allow_short_term_gains: bool = False
    cost_bps: float = 3.0


@dataclass
class _Lot:
    id: str
    account: int
    symbol: int
    qty: float
    basis: float
    acquired: date | None
    sellable: bool


@dataclass
class _Setup:
    hh: Household
    req: Request
    today: date
    dates: list[date]
    symbols: list[str]
    weights: np.ndarray
    price0: np.ndarray
    lift: np.ndarray  # growth factor per tranche
    accounts: list[str]
    cash0: np.ndarray
    lots: list[_Lot]
    total: float
    no_buy: np.ndarray  # [symbol, tranche]
    no_loss_sale: np.ndarray  # [symbol, tranche]
    warnings: list[str] = field(default_factory=list)

    @property
    def T(self) -> int:
        return len(self.dates)

    def gain(self, lot: _Lot, t: int) -> float:
        return lot.qty * self.price0[lot.symbol] * self.lift[t] - lot.basis

    def short(self, lot: _Lot, t: int) -> bool:
        # An undated lot is taxed as short-term, the more expensive case.
        return lot.acquired is None or not is_long_term(lot.acquired, self.dates[t])


def _prepare(hh: Household, quotes: dict[str, Quote], req: Request, today: date) -> _Setup:
    targets = {(CASH if s.upper() == CASH else catalog.normalize(s)): w
               for s, w in req.targets.items() if w > 0}
    if not targets or any(w < 0 for w in req.targets.values()):
        raise PlanError("Target weights must be positive.")
    if abs(sum(targets.values()) - 1) > 0.005:
        raise PlanError(f"Target weights add up to {sum(targets.values()):.1%}, not 100%.")
    norm = sum(targets.values())
    targets = {s: w / norm for s, w in targets.items()}
    if not 1 <= len(req.budgets) <= 6:
        raise PlanError("Plan between 1 and 6 tax years.")
    if any(b < 0 for b in req.budgets):
        raise PlanError("Gains budgets cannot be negative.")
    if req.priority not in PRIORITIES:
        raise PlanError(f"Unknown priority {req.priority!r}.")
    missing = [s for s in targets if s != CASH and s not in quotes]
    if missing:
        raise PlanError(f"No price for target {', '.join(missing)}.")

    accounts = [a.id for a in hh.accounts.values() if a.kind == "taxable"]
    if not accounts:
        raise PlanError("This household has no taxable account to transition.")
    warnings: list[str] = []
    held = [lot for lot in hh.lots if lot.account_id in accounts]
    unpriced = sorted({lot.symbol for lot in held if lot.symbol not in quotes})
    if unpriced:
        warnings.append(f"No price for {', '.join(unpriced)}; left out of the plan.")
    held = [lot for lot in held if lot.symbol in quotes]
    symbols = sorted({lot.symbol for lot in held} | (targets.keys() - {CASH}))
    index = {s: i for i, s in enumerate(symbols)}
    lots = [_Lot(lot.id, accounts.index(lot.account_id), index[lot.symbol], lot.qty,
                 lot.basis if lot.basis is not None else 0.0, lot.acquired, lot.basis is not None)
            for lot in held]
    if any(not lot.sellable for lot in lots):
        warnings.append("Lots without a cost basis are held, not sold.")
    if any(lot.acquired is None for lot in lots):
        warnings.append("Lots without an acquisition date are treated as short-term.")

    dates = tranche_dates(today, len(req.budgets))
    price0 = np.array([quotes[s].price for s in symbols])
    lift = np.array([(1 + req.growth) ** ((d - dates[0]).days / 365.25) for d in dates])
    cash0 = np.array([max(hh.accounts[a].cash, 0.0) for a in accounts])
    total = float(sum(lot.qty * price0[lot.symbol] for lot in lots) + cash0.sum())
    if total <= 0:
        raise PlanError("The taxable accounts are empty.")

    gaps = coverage_gaps(hh, today)
    restricted = restricted_groups(hh, today)
    purchases = recent_purchases(hh, today)
    no_buy = np.zeros((len(symbols), len(dates)), bool)
    no_loss = np.zeros_like(no_buy)
    for i, s in enumerate(symbols):
        group = catalog.identity_group(s)
        for t, day in enumerate(dates):
            if group in restricted and day < restricted[group]["until"]:
                no_buy[i, t] = True
            if any(catalog.identity_group(p.symbol) == group and day < clear_date(p.trade_date)
                   for p in purchases):
                no_loss[i, t] = True
    if gaps:
        no_loss[:, 0] = True
        warnings.append("Activity does not cover the last 30 days, so the first tranche takes no losses "
                        "and its purchases are not checked against earlier loss sales.")
    drip = [a.id for a in hh.accounts.values() if a.drip]
    if drip:
        warnings.append(f"Turn off dividend reinvestment in {', '.join(drip)} before selling at a loss.")
    return _Setup(hh, req, today, dates, symbols,
                  np.array([targets.get(s, 0.0) for s in symbols]),
                  price0, lift, accounts, cash0, lots, total, no_buy, no_loss, warnings)


@dataclass
class _Model:
    problem: cp.Problem
    sell: cp.Variable
    buy: list[cp.Variable]
    binaries: dict[str, cp.Variable]


def _build(s: _Setup, fixed: dict[str, np.ndarray] | None, cov: np.ndarray | None) -> _Model:
    """Assemble the program in units of portfolio value.

    With `fixed` the binaries are constants and the result is convex.
    """
    n, m, T, L = len(s.symbols), len(s.accounts), s.T, len(s.lots)
    p = s.hh.profile
    unit = s.total
    binaries: dict[str, cp.Variable] = {}

    def flag(name: str, size: int):
        if fixed is not None:
            return fixed[name]
        binaries[name] = cp.Variable(size, boolean=True)
        return binaries[name]

    sell = cp.Variable((max(L, 1), T), nonneg=True)  # fraction of each lot
    buy = [cp.Variable((n, m), nonneg=True) for _ in range(T)]  # value at that tranche's prices
    cons = [cp.sum(sell, axis=1) <= 1]
    cost = s.req.cost_bps / 1e4

    gains = np.array([[s.gain(lot, t) for t in range(T)] for lot in s.lots]).reshape(L, T) / unit
    value0 = np.array([lot.qty * s.price0[lot.symbol] for lot in s.lots]) / unit
    is_short = np.array([[s.short(lot, t) for t in range(T)] for lot in s.lots], bool).reshape(L, T)
    owner = np.zeros((m, max(L, 1)))
    kind = np.zeros((n, max(L, 1)))
    for k, lot in enumerate(s.lots):
        owner[lot.account, k] = 1
        kind[lot.symbol, k] = 1

    banned = np.zeros((max(L, 1), T))
    for k, lot in enumerate(s.lots):
        for t in range(T):
            loss = gains[k, t] < 0
            if (not lot.sellable
                    or (loss and s.no_loss_sale[lot.symbol, t])
                    or (gains[k, t] > 1e-12 and is_short[k, t] and not s.req.allow_short_term_gains)):
                banned[k, t] = 1
    if L == 0:
        banned[:] = 1
        value0 = np.zeros(1)
        gains, is_short = np.zeros((1, T)), np.zeros((1, T), bool)
    cons.append(cp.multiply(banned, sell) == 0)

    # A security with no target weight is never bought.
    for t in range(T):
        stop = (s.no_buy[:, t] | (s.weights == 0)).astype(float)
        cons.append(cp.multiply(np.repeat(stop[:, None], m, axis=1), buy[t]) == 0)

    # No loss sale and purchase of substantially identical securities together.
    groups = [catalog.identity_group(x) for x in s.symbols]
    pairs = []
    for t in range(T):
        for g in sorted(set(groups)):
            members = [i for i, x in enumerate(groups) if x == g]
            losers = [k for k, lot in enumerate(s.lots)
                      if lot.symbol in members and gains[k, t] < 0 and not banned[k, t]]
            buyers = [i for i in members if s.weights[i] > 0 and not s.no_buy[i, t]]
            if losers and buyers:
                pairs.append((t, losers, buyers))
    if pairs:
        z = flag("wash", len(pairs))
        for j, (t, losers, buyers) in enumerate(pairs):
            cons.append(sell[losers, t] <= z[j])
            cons.append(cp.sum(buy[t][buyers, :]) <= 2 * (1 - z[j]))

    # Cash and holdings, both deflated by the growth factor.
    drift, risk = [], []
    cash = s.cash0 / unit
    left = 1 - cp.cumsum(sell, axis=1)
    bought = 0
    turnover = 0
    for t in range(T):
        raised = owner @ cp.multiply(value0, sell[:, t])
        spent = cp.sum(buy[t], axis=0)
        cash = cash + (1 - cost) * raised - (1 + cost) * spent
        cons.append(cash >= 0)
        turnover += cp.sum(raised) + cp.sum(spent)
        bought = bought + cp.sum(buy[t], axis=1)
        active = kind @ cp.multiply(value0, left[:, t]) + bought - s.weights
        cash_weight = 1 - float(s.weights.sum())
        drift.append(0.5 * (cp.norm1(active) + cp.abs(cp.sum(cash) - cash_weight)))
        if cov is not None:
            risk.append(cp.sum_squares(np.linalg.cholesky(cov).T @ active))

    tax_terms, over = _tax_program(s, sell, gains, is_short, flag, cons)

    urgency = PRIORITIES[s.req.priority]
    # Half the weight goes on where the plan ends, half on how fast it gets there.
    path = np.full(T, 0.5 / T)
    path[-1] += 0.5
    objective = urgency * sum(path[t] * drift[t] for t in range(T)) + tax_terms + cost * turnover
    if risk:
        objective += urgency * 10 * sum(path[t] * risk[t] for t in range(T))
    return _Model(cp.Problem(cp.Minimize(objective), cons + over), sell, buy, binaries)


def _opening(s: _Setup) -> tuple[float, float]:
    """Realized gains already on the books for the first tranche's tax year."""
    p = s.hh.profile
    same_year = s.dates[0].year == s.today.year
    return (p.ytd_st, p.ytd_lt) if same_year else (0.0, 0.0)


def _effective_budgets(s: _Setup) -> list[float]:
    """Budgets, raised where gains already realized exceed them."""
    p = s.hh.profile
    base = net_year(*_opening(s), p.carry_st, p.carry_lt, p).taxable_gain
    out = list(s.req.budgets)
    if base > out[0]:
        note = (f"Gains already realized in {s.dates[0].year} (${base:,.0f} after carryforwards) are over that "
                f"year's budget, so its trades add no net gain.")
        if note not in s.warnings:
            s.warnings.append(note)
        out[0] = base
    return out


def _tax_program(s: _Setup, sell, gains, is_short, flag, cons):
    """Schedule D netting, exactly as in `tax.net_year`, as linear constraints."""
    T, unit, p = s.T, s.total, s.hh.profile
    cap = ORDINARY_OFFSET_CAP / unit
    big = 1.05 * (np.abs(gains).max(axis=1).sum()
                  + (abs(p.ytd_st) + abs(p.ytd_lt) + p.carry_st + p.carry_lt) / unit) + cap
    pos, neg = cp.Variable((2, T), nonneg=True), cp.Variable((2, T), nonneg=True)
    cross = cp.Variable((2, T), nonneg=True)  # row 0: ST loss vs LT gain; row 1: the reverse
    offset = cp.Variable((2, T), nonneg=True)
    carry = [p.carry_st / unit, p.carry_lt / unit]
    opening = _opening(s)
    side = [flag("side_st", T), flag("side_lt", T)]
    used = [flag("cross_st", T), flag("cross_lt", T)]
    capped = [flag("cap_st", T), flag("cap_lt", T)]
    rate = (p.st_rate, p.lt_rate)
    objective, over = 0, []
    for t, budget in enumerate(_effective_budgets(s)):
        taxable = 0
        for c, mask in enumerate((is_short[:, t], ~is_short[:, t])):
            net = gains[:, t] * mask @ sell[:, t] - carry[c]
            if t == 0:
                net = net + opening[c] / unit
            o = 1 - c
            cons += [
                net == pos[c, t] - neg[c, t],
                pos[c, t] <= big * side[c][t],
                neg[c, t] <= big * (1 - side[c][t]),
                # cross = min(loss of this character, gain of the other)
                cross[c, t] <= neg[c, t],
                cross[c, t] <= pos[o, t],
                neg[c, t] - cross[c, t] <= big * used[c][t],
                pos[o, t] - cross[c, t] <= big * (1 - used[c][t]),
            ]
        room = cap
        for c in (0, 1):
            rest = neg[c, t] - cross[c, t]
            cons += [
                # offset = min(remaining loss, remaining cap), short-term first
                offset[c, t] <= rest,
                offset[c, t] <= room,
                offset[c, t] >= rest - big * capped[c][t],
                offset[c, t] >= room - cap * (1 - capped[c][t]),
            ]
            room = room - offset[c, t]
            carry[c] = rest - offset[c, t]
            gain = pos[c, t] - cross[1 - c, t]
            taxable += gain
            objective += DISCOUNT**t * (rate[c] * gain - p.ordinary_rate * offset[c, t])
        over.append(taxable <= budget / unit)
    # Losses still unused at the end are worth something, but not full value.
    objective -= 0.5 * DISCOUNT**T * p.lt_rate * (carry[0] + carry[1])
    return objective, over


def covariance(store: Store, symbols: list[str]) -> tuple[np.ndarray | None, list[str]]:
    """Annualized covariance of daily returns, shrunk 10% toward its diagonal."""
    rows = store.rows(
        "SELECT symbol, day, adj_close FROM closes WHERE list_contains(?::VARCHAR[], symbol) ORDER BY day",
        [symbols])
    series: dict[str, dict] = defaultdict(dict)
    for r in rows:
        series[r["symbol"]][r["day"]] = r["adj_close"]
    thin = [x for x in symbols if len(series[x]) < 120]
    if thin:
        return None, thin
    days = sorted(set.intersection(*(set(series[x]) for x in symbols)))
    if len(days) < 120:
        return None, symbols
    days = days[-505:]  # two years of returns
    prices = np.array([[series[x][d] for d in days] for x in symbols])
    cov = np.atleast_2d(np.cov(np.diff(np.log(prices), axis=1))) * 252
    cov = 0.9 * cov + 0.1 * np.diag(np.diag(cov))
    return cov + 1e-8 * np.eye(len(symbols)), []


def _solve(model: _Model, solver: str, **options) -> str:
    try:
        model.problem.solve(solver=solver, **options)
    except cp.SolverError:
        return "solver_error"
    return model.problem.status if model.sell.value is not None else (model.problem.status or "failed")


def plan(hh: Household, quotes: dict[str, Quote], req: Request, today: date,
         store: Store | None = None) -> dict:
    began = time.perf_counter()
    s = _prepare(hh, quotes, req, today)
    milp = _build(s, None, None)
    status = _solve(milp, cp.HIGHS, time_limit=20.0, mip_rel_gap=1e-3)
    if milp.sell.value is None:
        raise PlanError(f"No feasible plan was found ({status}).")
    if status != cp.OPTIMAL:
        s.warnings.append("The solver hit its time limit; this plan is feasible but may not be the best one.")
    chosen, stages = milp, ["HiGHS MILP"]

    cov, thin = covariance(store, s.symbols) if store else (None, s.symbols)
    if cov is None:
        s.warnings.append(f"Tracking error not modeled: under 120 days of price history for {', '.join(thin[:4])}"
                          + ("…." if len(thin) > 4 else "."))
    else:
        fixed = {k: np.round(v.value) for k, v in milp.binaries.items()}
        qp = _build(s, fixed, cov)
        if _solve(qp, cp.CLARABEL) in (cp.OPTIMAL, cp.OPTIMAL_INACCURATE):
            chosen = qp
            stages.append("Clarabel QP")
        else:
            s.warnings.append("The tracking-error refinement did not converge; showing the first-stage plan.")

    tranches = _round(s, np.clip(chosen.sell.value, 0, 1), [np.maximum(b.value, 0) for b in chosen.buy])
    result = _replay(s, tranches, cov)
    return {
        "household": hh.id,
        **result,
        "sell_now": _sell_now(s),
        "assumptions": {"growth": req.growth, "priority": req.priority, "cost_bps": req.cost_bps,
                        "allow_short_term_gains": req.allow_short_term_gains},
        "warnings": s.warnings,
        "solver": {"stages": stages, "status": status, "seconds": round(time.perf_counter() - began, 2)},
    }


def _round(s: _Setup, sell: np.ndarray, buy: list[np.ndarray]) -> list[dict]:
    """Whole shares, then trim gains until each year is back inside its budget.

    Gains round down and losses round up, but the odd shares left by one year's
    rounding are sold in a later one, so a year can still end slightly over.
    """
    p = s.hh.profile
    budgets = _effective_budgets(s)
    carry_st, carry_lt = p.carry_st, p.carry_lt
    left = [lot.qty for lot in s.lots]
    cash = s.cash0.copy()
    fee = s.req.cost_bps / 1e4
    out = []
    for t in range(s.T):
        price = s.price0 * s.lift[t]
        sells, buys = [], []
        done = sell[:, : t + 1].sum(axis=1)
        for k, lot in enumerate(s.lots):
            want = sell[k, t] * lot.qty
            if want < max(0.02, 1e-4 * lot.qty):
                continue
            if done[k] > 1 - 1e-3:
                qty = left[k]
            else:
                whole = math.floor(want + 1e-3) if s.gain(lot, t) >= 0 else math.ceil(want - 1e-3)
                qty = min(whole, left[k])
            if qty <= 0:
                continue
            sells.append({"lot": k, "qty": qty})

        def realized(st: float, lt: float) -> tuple[float, float]:
            for x in sells:
                lot = s.lots[x["lot"]]
                g = s.gain(lot, t) * x["qty"] / lot.qty
                st, lt = (st + g, lt) if s.short(lot, t) else (st, lt + g)
            return st, lt

        opening = _opening(s) if t == 0 else (0.0, 0.0)
        year = net_year(*realized(*opening), carry_st, carry_lt, p)
        # Trim the lots with the least gain per share first: finer steps.
        for x in sorted(sells, key=lambda x: s.gain(s.lots[x["lot"]], t) / s.lots[x["lot"]].qty):
            lot = s.lots[x["lot"]]
            per_share = s.gain(lot, t) / lot.qty
            over = year.taxable_gain - budgets[t]
            if over <= 0:
                break
            if per_share <= 0:
                continue
            x["qty"] = max(0.0, x["qty"] - math.ceil(over / per_share))
            year = net_year(*realized(*opening), carry_st, carry_lt, p)
        carry_st, carry_lt = year.carry_st, year.carry_lt
        sells = [x for x in sells if x["qty"] > 0]
        for x in sells:
            lot = s.lots[x["lot"]]
            left[x["lot"]] -= x["qty"]
            cash[lot.account] += x["qty"] * price[lot.symbol] * (1 - fee)

        for a in range(len(s.accounts)):
            want = {i: buy[t][i, a] * s.total * s.lift[t] for i in range(len(s.symbols))}
            want = {i: v for i, v in want.items() if v > 50}
            need = sum(want.values()) * (1 + fee)
            scale = min(1.0, cash[a] / need) if need else 0.0
            for i, v in want.items():
                qty = math.floor(v * scale / price[i] + 1e-6)
                if qty > 0:
                    cash[a] -= qty * price[i] * (1 + fee)
                    buys.append({"account": a, "symbol": i, "qty": qty})
        out.append({"sells": sells, "buys": buys})
    return out


def _replay(s: _Setup, tranches: list[dict], cov: np.ndarray | None) -> dict:
    """Execute the rounded trades with none of the solver's own arithmetic."""
    p = s.hh.profile
    left = [lot.qty for lot in s.lots]
    extra = np.zeros((len(s.symbols), len(s.accounts)))
    cash = s.cash0.copy()
    fee = s.req.cost_bps / 1e4
    carry_st, carry_lt = p.carry_st, p.carry_lt
    budgets = _effective_budgets(s)
    years, problems = [], defaultdict(list)
    loss_sales = [(t.symbol, t.trade_date) for t in s.hh.trades
                  if t.side == "sell" and (t.realized is None or t.realized < 0)]
    purchases = [(q.symbol, q.trade_date) for q in recent_purchases(s.hh, s.today)]

    def position() -> tuple[float, float | None]:
        held = extra.sum(axis=1)
        for k, lot in enumerate(s.lots):
            held[lot.symbol] += left[k]
        value = held * s.price0
        # Cash does not grow with prices; restate it in today's terms.
        idle = cash.sum() / s.lift[t] if t >= 0 else cash.sum()
        total = value.sum() + idle
        active = value / total - s.weights
        drift = 0.5 * (np.abs(active).sum() + abs(idle / total - (1 - s.weights.sum())))
        return float(drift), None if cov is None else float(math.sqrt(max(active @ cov @ active, 0)))

    t = -1
    start_drift, start_te = position()
    for t, trades in enumerate(tranches):
        day, price = s.dates[t], s.price0 * s.lift[t]
        st, lt = _opening(s) if t == 0 else (0.0, 0.0)
        lines: dict[tuple, dict] = {}
        for x in trades["sells"]:
            lot = s.lots[x["lot"]]
            if x["qty"] > left[x["lot"]] + 1e-9:
                problems["shares"].append(f"{s.symbols[lot.symbol]} oversold")
            left[x["lot"]] -= x["qty"]
            proceeds = x["qty"] * price[lot.symbol]
            gain = proceeds - lot.basis * x["qty"] / lot.qty
            short = s.short(lot, t)
            st, lt = (st + gain, lt) if short else (st, lt + gain)
            if gain < -0.005:
                loss_sales.append((s.symbols[lot.symbol], day))
            cash[lot.account] += proceeds * (1 - fee)
            line = lines.setdefault((lot.account, lot.symbol), {
                "account": s.accounts[lot.account], "symbol": s.symbols[lot.symbol],
                "qty": 0.0, "value": 0.0, "st_gain": 0.0, "lt_gain": 0.0, "lots": 0})
            line["qty"] += x["qty"]
            line["value"] += proceeds
            line["st_gain" if short else "lt_gain"] += gain
            line["lots"] += 1
        buys = []
        for x in trades["buys"]:
            symbol = s.symbols[x["symbol"]]
            value = x["qty"] * price[x["symbol"]]
            extra[x["symbol"], x["account"]] += x["qty"]
            cash[x["account"]] -= value * (1 + fee)
            purchases.append((symbol, day))
            buys.append({"account": s.accounts[x["account"]], "symbol": symbol,
                         "qty": x["qty"], "value": value})
        if (cash < -0.01).any():
            problems["cash"].append(f"{day.year} overdrawn")
        y = net_year(st, lt, carry_st, carry_lt, p)
        carry_st, carry_lt = y.carry_st, y.carry_lt
        if y.taxable_gain > budgets[t] + 1.0:
            problems["budget"].append(f"{day.year} over by ${y.taxable_gain - budgets[t]:,.0f}")
        drift, te = position()
        years.append({
            "date": day, "year": day.year,
            "sells": sorted(lines.values(), key=lambda r: -r["value"]),
            "buys": sorted(buys, key=lambda r: -r["value"]),
            "budget": s.req.budgets[t], "taxable_gain": y.taxable_gain,
            "taxable_st": y.taxable_st, "taxable_lt": y.taxable_lt,
            "ordinary_offset": y.ordinary_offset, "carry_out": carry_st + carry_lt,
            "tax": y.tax, "drift": drift, "tracking_error": te, "cash": float(cash.sum()),
        })
    for symbol, sold in loss_sales:
        for other, bought in purchases:
            # Pairs entirely in the past already happened; the plan did not cause them.
            if max(sold, bought) >= s.dates[0] and in_wash_window(sold, bought) \
                    and catalog.identity_group(symbol) == catalog.identity_group(other):
                problems["wash"].append(f"{symbol} sold {sold}, {other} bought {bought}")
    checks = [
        {"name": "No trade pushes a year's net gain over its budget", "problems": problems["budget"]},
        {"name": "No loss sale within 30 days of an identical purchase", "problems": problems["wash"]},
        {"name": "No lot is oversold and no account is overdrawn", "problems": problems["shares"] + problems["cash"]},
    ]
    return {
        "years": years,
        "start": {"drift": start_drift, "tracking_error": start_te, "value": s.total},
        "total_tax": sum(y["tax"] for y in years),
        "checks": [{**c, "ok": not c["problems"]} for c in checks],
        "ok": not any(problems.values()),
    }


def _sell_now(s: _Setup) -> dict:
    """For comparison: sell every overweight today, highest cost lots first."""
    p = s.hh.profile
    st, lt = _opening(s)
    for i, w in enumerate(s.weights):
        lots = [lot for lot in s.lots if lot.symbol == i and lot.sellable]
        excess = sum(lot.qty for lot in lots) * s.price0[i] - w * s.total
        for lot in sorted(lots, key=lambda x: -x.basis / x.qty):
            if excess <= 0:
                break
            part = min(1.0, excess / (lot.qty * s.price0[i]))
            excess -= part * lot.qty * s.price0[i]
            gain = part * s.gain(lot, 0)
            st, lt = (st + gain, lt) if s.short(lot, 0) else (st, lt + gain)
    y = net_year(st, lt, p.carry_st, p.carry_lt, p)
    return {"tax": y.tax, "taxable_gain": y.taxable_gain}
