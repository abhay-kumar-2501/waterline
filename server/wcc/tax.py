"""Federal capital-gain netting (Schedule D order) for one tax year."""

from __future__ import annotations

from dataclasses import dataclass, replace

ORDINARY_OFFSET_CAP = 3_000.0  # IRC 1211(b); 1,500 if married filing separately


@dataclass(frozen=True)
class TaxProfile:
    """Rates are all-in marginal rates (federal + NIIT + state) as fractions."""

    st_rate: float = 0.408
    lt_rate: float = 0.238
    ordinary_rate: float = 0.37
    ytd_st: float = 0.0
    ytd_lt: float = 0.0
    carry_st: float = 0.0  # loss carryforwards, stored as positive numbers
    carry_lt: float = 0.0


@dataclass(frozen=True)
class YearResult:
    taxable_st: float
    taxable_lt: float
    ordinary_offset: float
    carry_st: float
    carry_lt: float
    tax: float

    @property
    def taxable_gain(self) -> float:
        return self.taxable_st + self.taxable_lt


def net_year(
    st: float,
    lt: float,
    carry_st: float,
    carry_lt: float,
    profile: TaxProfile,
) -> YearResult:
    """Net one year's signed short- and long-term results.

    Carryforwards keep their character. Each side is netted within itself first,
    then across. What is left of a loss offsets ordinary income up to the cap
    (short-term first) and the remainder carries forward.
    """
    net_st = st - carry_st
    net_lt = lt - carry_lt
    gain_st, loss_st = max(net_st, 0.0), max(-net_st, 0.0)
    gain_lt, loss_lt = max(net_lt, 0.0), max(-net_lt, 0.0)

    cross = min(loss_st, gain_lt)
    loss_st, gain_lt = loss_st - cross, gain_lt - cross
    cross = min(loss_lt, gain_st)
    loss_lt, gain_st = loss_lt - cross, gain_st - cross

    from_st = min(loss_st, ORDINARY_OFFSET_CAP)
    from_lt = min(loss_lt, ORDINARY_OFFSET_CAP - from_st)
    offset = from_st + from_lt
    tax = (
        gain_st * profile.st_rate
        + gain_lt * profile.lt_rate
        - offset * profile.ordinary_rate
    )
    return YearResult(gain_st, gain_lt, offset, loss_st - from_st, loss_lt - from_lt, tax)


def roll_forward(profile: TaxProfile, years: int) -> TaxProfile:
    """Close `years` tax years: net what was realized and keep only the carryforwards."""
    for _ in range(years):
        r = net_year(profile.ytd_st, profile.ytd_lt, profile.carry_st, profile.carry_lt, profile)
        profile = replace(profile, ytd_st=0.0, ytd_lt=0.0, carry_st=r.carry_st, carry_lt=r.carry_lt)
    return profile


@dataclass(frozen=True)
class HarvestValue:
    tax_saved: float  # this year, in dollars
    carried: float  # extra loss carried forward, not yet worth anything


def harvest_value(st_loss: float, lt_loss: float, profile: TaxProfile) -> HarvestValue:
    """What realizing these losses (positive numbers) changes for this year."""
    p = profile
    before = net_year(p.ytd_st, p.ytd_lt, p.carry_st, p.carry_lt, p)
    after = net_year(p.ytd_st - st_loss, p.ytd_lt - lt_loss, p.carry_st, p.carry_lt, p)
    return HarvestValue(
        tax_saved=before.tax - after.tax,
        carried=(after.carry_st + after.carry_lt) - (before.carry_st + before.carry_lt),
    )
