# Waterline

Waterline finds the money that investments lose without anyone noticing: tax that could be canceled, interest that was never earned, and a move to a better mix of investments that costs less tax when it is spread over years.

| Part | What it is |
|---|---|
| The website, in `site/` | Explains it. Six interactive pages about one example portfolio, with real prices, for anyone who wants to understand it |
| The tool, also in `site/` | Does the work. Five pages for an advisor, for one client at a time: a brokerage file, or one of 150 sample clients |
| The command center, in `server/` and `web/` | The same kind of work for a whole book of clients, on the advisor's own computer |

## The website and the tool

They are one folder of static files, with no server and no requests to other sites. A link at the top of each leads to the other. A brokerage file opened in the tool is read inside the browser, never sent anywhere, and forgotten when the tab closes. [How it is built](site/docs/ARCHITECTURE.md) describes the pages, the look, the calculations and how they are proved.

### Put it on Vercel

1. On Vercel, add a new project and import this repository.
2. Leave every setting as it is, with the root directory at the top of the repository, and deploy.

`vercel.json` holds the settings: how to build the site, how long browsers may keep each file, and a policy that stops the pages from loading anything from elsewhere. From then on, Vercel builds the site again after every push. GitHub tests each push too, but Vercel does not wait for the result.

### Or on any other host

Needs Node 22.22 or later.

```bash
npm --prefix site ci && npm --prefix site run build
```

The finished site is in `site/dist`. Put what is in that folder on any host for static files, at the top of a domain or in a folder of one. It works without the headers in `vercel.json`, but they are worth copying if the host allows it.

### Work on it

```bash
npm --prefix site ci
```

```bash
npm --prefix site run dev
```

These prove the numbers. The second one needs Python 3 as well.

```bash
npm --prefix site test
```

```bash
npm --prefix site run check
```

`check:model` compares every tax with Tax-Calculator, an open model of federal taxes. Point `PYTHON` at a Python that has `taxcalc`.

```bash
npm --prefix site run check:model
```

`check:plans` finds its own answer with a second solver, which needs `ortools`. Point `PYTHON` at a Python that has it, or only the replay runs.

```bash
npm --prefix site run check:plans
```

`check:funds`, `check:bonds` and `check:prices` read the original SEC filings. Download them first with `npm --prefix site run data`, and put your firm's name and an address in `SEC_USER_AGENT`, as the SEC asks.

## The command center

A local-first app for wealth advisors. It finds idle sweep cash and wash-sale-safe tax losses across a book of households, and plans multi-year moves to a model portfolio inside a yearly capital-gains budget.

Everything runs on one computer. Client names and account numbers never leave the browser tab.

### Run it

Needs [uv](https://docs.astral.sh/uv/) and Node 22 or later.

```bash
uv sync
```

```bash
npm --prefix web ci && npm --prefix web run build
```

```bash
uv run python -m wcc.demo
```

```bash
uv run python -m wcc
```

Open http://127.0.0.1:8787. The first start spends a few minutes loading fund holdings from the SEC; everything else works meanwhile.

The demo step is optional. It fills the database with 150 invented households whose lots are priced from real Yahoo history. Like a real book, it goes stale: run it again on a later day, or its losses will show as unverified because recent activity is missing.

Files to try on the Import page are in `samples/`, and every person in them is invented. This dates them to the latest market close:

```bash
uv run python samples/make_samples.py
```

| Setting | Meaning |
|---|---|
| `SEC_USER_AGENT` | Name and contact address the SEC asks automated clients to send. Set this to your firm's. |
| `WCC_DB` | Database path. Default `data/book.duckdb`. |
| `WCC_PORT` | Default `8787`. The server listens on 127.0.0.1 only. |
| `WCC_OFFLINE=1` | Turns both feeds off. |

The scan runs at 4:20 PM New York time on trading days while the app is open, and catches up at the next start if it was closed. To run it from cron instead, use `python -m wcc scan` with the app closed, because DuckDB allows one process at a time.

Findings and plans are dated to the next session an order can trade in. A scan after Friday's close describes a sale on Monday, and its wash-sale window runs from Monday.

### How privacy works

1. **Browser.** The CSV or PDF is parsed in the page. `web/src/privacy/extract.ts` is an allowlist: it keeps ticker, quantity, basis, dates, price, cash and account type. Everything else stays in the tab, including text the redaction patterns miss.
2. **Hashing.** Account and household identifiers become HMAC-SHA-256 hashes. The key is non-extractable and lives in that browser profile, so the database alone cannot be reversed.
3. **Outgoing check.** Every string in the payload must match its field's exact shape, and no value from an identity column may appear in it. You see the full payload before saving.
4. **Presidio.** The local server runs Microsoft Presidio again before writing. It rejects the whole batch or note if anything looks personal. If Presidio cannot start, saving is off.

Presidio is a Python library, so it runs on your computer beside the browser, not inside it.

What to know before using real data:

- The database is **pseudonymous, not anonymous**. Holdings, tax lots and tax rates are still confidential client data. Only your user account can read the database files, but they are not encrypted, so use full-disk encryption.
- Clearing the browser's site data destroys the hashing key. Later imports then create new accounts.
- Yahoo receives the ticker symbols you hold, and the SEC receives fund lookups. Neither receives quantities or households.

### What the numbers mean

**Tax-loss harvesting.** A finding is `ready` only if no substantially identical security was bought in any imported account, IRAs included, in the last 30 days, *and* activity has been imported for that whole period. Otherwise it is `locked`, with the first clear date, or `unverified`. Funds that track the same index count as identical; edit the groups in `server/wcc/catalog.json`. The IRS has not published a bright-line test for ETFs, so review that file with compliance.

"Tax saved" nets the loss against realized gains in Schedule D order, plus up to $3,000 of ordinary income. Fill in each household's tax profile or it assumes no realized gains. Harvesting lowers basis, so part of the benefit is deferral. When a tax year closes, the gains you entered for it are netted into the carryforwards, and the Tax profile tab asks you to check them.

**Cash drag.** Cash above a 2% reserve, times the 13-week T-bill yield less 0.20% less the sweep yield. If the file has no sweep yield, 0.05% is assumed and labeled.

**Transitions.** CVXPY solves a mixed-integer program (HiGHS) for drift, tax and cost, then a quadratic program (Clarabel) that adds tracking error. The trades are rounded to whole shares and replayed through separate tax and wash-sale code; a plan that fails is marked as failed. It assumes uniform growth, taxes paid from outside the accounts, and no dividends or deposits.

**ETF holdings.** From SEC Form N-PORT. Only quarter-end reports are public, about 60 days late, so holdings are two to five months old. Companies are matched across funds by legal entity identifier. Shares held directly are matched by company name, so a company whose SEC name differs from the name funds use is listed separately.

### Limits

- Yahoo's endpoint is unofficial and its terms cover personal use. For a client-facing practice, replace `server/wcc/prices.py` with a licensed feed; everything else reads the `quotes` and `closes` tables.
- Only imported accounts are checked for wash sales. Options, held-away and unlinked spouse accounts are not.
- PDF import needs a text layer and a one-line table header. Scans are refused. Prefer CSV.
- This is decision support, not tax advice.

### Tests

```bash
uv run pytest
```

```bash
npm --prefix web test
```

`web/e2e/import.mjs` drives the real app in Chromium, records every request, and fails if any contains an identifier from the sample files. The top of the file says how to run it.
