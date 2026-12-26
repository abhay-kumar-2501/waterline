# Waterline

Waterline finds the money that investments lose without anyone noticing: tax that could be canceled, interest that was never earned and a move to a better mix of investments that costs less tax when it is spread over years.

| Part | What it is |
|---|---|
| The website, in `site/` | Explains it. Six interactive pages about one example portfolio, with real prices, for anyone who wants to understand it |
| The tool, also in `site/` | Does the work. Five pages for an advisor, for one client at a time: a brokerage file, or one of 150 sample clients |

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

The files in `samples/` are for the tests, and for trying the tool. Every person in them is invented.
