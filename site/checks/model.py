"""Puts tax returns through Tax-Calculator and writes down what it makes of them, in cents. See model.ts."""

import json
import sys

import numpy as np
import pandas as pd
import taxcalc

YEAR = 2026
FILING = {"single": 1, "joint": 2, "head": 4}


def main(source: str, target: str) -> None:
    with open(source) as file:
        returns = json.load(file)
    cents = {key: np.array([r[key] for r in returns], dtype=float) for key in returns[0] if key != "status"}
    status = np.array([FILING[r["status"]] for r in returns])
    dollars = lambda *keys: sum(cents[k] * (-1 if k.startswith("carried") else 1) for k in keys) / 100  # noqa: E731
    people = pd.DataFrame(
        {
            "RECID": np.arange(1, len(returns) + 1),
            "MARS": status,
            "FLPDYR": YEAR,
            "XTOT": np.where(status == 1, 1, 2),
            # Young enough that no deduction for older people applies.
            "age_head": 40,
            "age_spouse": np.where(status == 2, 40, 0),
            "e00200": dollars("wages"),
            "e00200p": dollars("wages"),
            "e00300": dollars("interest"),
            "e00600": dollars("dividends"),
            "e00650": dollars("qualified"),
            # Schedule D, lines 7 and 15: each side after the losses carried in.
            "p22250": dollars("short", "carriedShort"),
            "p23250": dollars("long", "carriedLong"),
        }
    )
    records = taxcalc.Records(data=people, start_year=YEAR, gfactors=None, weights=None, adjust_ratios=None)
    model = taxcalc.Calculator(policy=taxcalc.Policy(), records=records, verbose=False)
    model.advance_to_year(YEAR)
    model.calc_all()
    minimum = model.array("c09600")
    regular = model.array("c05800") - minimum
    surtax = model.array("niit")
    results = {
        "income": model.array("c00100"),
        "taxable": model.array("c04800"),
        "regular": regular,
        "minimum": minimum,
        "surtax": surtax,
        "total": regular + minimum + surtax,
    }
    with open(target, "w") as file:
        json.dump({key: (value * 100).tolist() for key, value in results.items()}, file)
    print(f"Tax-Calculator {taxcalc.__version__}, law of {YEAR}")


main(*sys.argv[1:])
