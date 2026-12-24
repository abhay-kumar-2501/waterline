/**
 * `npm run check:funds`: has funds.py read the raw SEC filings again and work out fund overlaps, the companies inside
 * the example's funds, prices and interest without any of the site's code. Needs the filings `npm run data` downloads.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOLDINGS } from "../app/data/example.ts";
import { idleCash, yearAhead } from "../app/engine/cash.ts";
import { compare, companyName, FUNDS, lookThrough } from "../app/engine/funds.ts";
import { DATES, priceToday, TICKERS } from "../app/engine/market.ts";
import { BILL_FUNDS, FUNDS as SERIES, SECURITIES } from "../scripts/catalog.ts";

const funds = [...FUNDS.values()];
const pairs = funds.flatMap((a, i) => funds.slice(i + 1).map((b) => ({ a: a.ticker, b: b.ticker, same: compare(a, b).same })));
const interest = DATES.slice(0, -1).flatMap((_, since) =>
  [1_00, 4_321_09, 140_000_00, 98_765_432_10].flatMap((amount) =>
    [0, 1, 35, 412].map((rate) => {
      const { bills, account } = idleCash(amount, since, rate);
      return { amount, since, rate, bills, account, ahead: yearAhead(amount, rate) };
    }),
  ),
);
const file = join(mkdtempSync(join(tmpdir(), "waterline-")), "funds.json");
writeFileSync(
  file,
  JSON.stringify({
    cache: join(import.meta.dirname, "..", ".cache", "sec"),
    today: DATES.at(-1),
    dates: DATES,
    billFunds: BILL_FUNDS,
    series: Object.fromEntries(Object.entries(SERIES).map(([t, f]) => [t, f.series])),
    prices: Object.fromEntries(TICKERS.map((t) => [t, { ids: SECURITIES[t].ids, cents: priceToday(t) }])),
    stocks: TICKERS.filter((t) => SECURITIES[t].kind === "stock"),
    holdings: HOLDINGS,
    inside: lookThrough(HOLDINGS).slice(0, 300).map((e) => ({ name: companyName(e.company), cents: e.total })),
    pairs,
    interest,
  }),
);
process.exitCode = spawnSync(process.env.PYTHON ?? "python3", [join(import.meta.dirname, "funds.py"), file], { stdio: "inherit" }).status ?? 1;
