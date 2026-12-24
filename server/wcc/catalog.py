"""Security reference data: index groups, swap candidates and model portfolios."""

from __future__ import annotations

import json
from functools import lru_cache
from importlib import resources


@lru_cache
def load() -> dict:
    return json.loads(resources.files("wcc").joinpath("catalog.json").read_text())


@lru_cache
def _issuer_groups() -> dict[str, str]:
    return {s: f"issuer:{group[0]}" for group in load()["same_issuer"] for s in group}


def normalize(symbol: str) -> str:
    """Yahoo's spelling: class shares use a dash (BRK.B and BRK/B become BRK-B)."""
    return symbol.strip().upper().replace(".", "-").replace("/", "-")


def is_fund(symbol: str) -> bool:
    return symbol in load()["funds"]


def identity_group(symbol: str) -> str:
    """Securities sharing a group are treated as substantially identical."""
    fund = load()["funds"].get(symbol)
    if fund:
        return f"index:{fund['index_group']}"
    return _issuer_groups().get(symbol, f"security:{symbol}")


def category(symbol: str) -> str | None:
    fund = load()["funds"].get(symbol)
    return fund["category"] if fund else load()["stocks"].get(symbol)


def swap_candidates(symbol: str) -> list[str]:
    """Funds with similar exposure that are not in the same identity group."""
    funds = load()["funds"]
    wanted = category(symbol) or "us_large_blend"
    group = identity_group(symbol)
    return [s for s, f in funds.items() if f["category"] == wanted and identity_group(s) != group]


def models() -> dict:
    return load()["models"]


def sweep_defaults() -> dict:
    return load()["sweep"]
