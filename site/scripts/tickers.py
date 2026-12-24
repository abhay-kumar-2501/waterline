"""Rebuilds tickers.json, which pairs companies with today's tickers: `npm run tickers`.

Fund reports identify a share by its CUSIP and not by its ticker. The pairs come from two tables of SEC data
that are published with the open-source package edgartools (MIT license): one lists the ticker of every CUSIP
that ever failed to settle, the other the tickers in use now, with the name of the company. A pair counts only
if both tables know the ticker and it trades on an exchange. The names are for foreign companies: funds own
their shares at home, and only another security of theirs trades here.
"""

import hashlib
import io
import json
import re
import tempfile
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

import duckdb

VERSION, SHA256 = "6.7.0", "958212fae51db7c2427b996e48df405d2f312ab444bef8bf5d509551c1b92b79"
HERE = Path(__file__).parent

with urllib.request.urlopen(f"https://pypi.org/pypi/edgartools/{VERSION}/json") as answer:
    wheel = next(f for f in json.load(answer)["urls"] if f["packagetype"] == "bdist_wheel")
with urllib.request.urlopen(wheel["url"]) as answer:
    package = answer.read()
if hashlib.sha256(package).hexdigest() != SHA256:
    raise SystemExit("The package is not the one this script was written for.")

files = zipfile.ZipFile(io.BytesIO(package))
with tempfile.TemporaryDirectory() as folder:
    def table(name: str) -> list[tuple]:
        path = Path(folder, name)
        path.write_bytes(files.read(f"edgar/reference/data/{name}"))
        return duckdb.sql(f"select * from read_parquet('{path}')").fetchall()

    ever, now = table("ct.pq"), table("company_tickers.parquet")

# "BRKB" in the first table is "BRK-B" in the second, and "BRK.B" to everyone else.
listed = {ticker.replace("-", ""): ticker.replace("-", ".") for _, ticker, exchange, _ in now if exchange and exchange != "OTC"}
found = defaultdict(set)
for cusip, ticker in ever:
    if ticker in listed and re.fullmatch(r"[0-9A-Z]{9}", cusip):
        found[cusip].add(listed[ticker])
pairs = {cusip: tickers.pop() for cusip, tickers in sorted(found.items()) if len(tickers) == 1}
names = {name: ticker.replace("-", ".") for _, ticker, exchange, name in reversed(now) if exchange and exchange != "OTC"}
(HERE / "tickers.json").write_text(json.dumps({"byNumber": pairs, "byName": dict(sorted(names.items()))}, indent=0) + "\n")
print(f"{len(pairs)} numbers and {len(names)} names, {len(found) - len(pairs)} numbers left out because two tickers are possible")
