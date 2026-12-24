# How Waterline is built

Waterline is a website that shows what a wealth advisor's software would find in one family's investments: tax they could cancel, interest they never got, and companies they own more often than they think. The family is invented. The prices, fund holdings and tax rules are real.

It is written for two readers at once, and neither gets a section of their own.

| Reader | Should leave with |
|---|---|
| Someone who has never thought about any of this | The idea on each page, and the feeling of having worked it out by dragging something |
| Someone who does this for a living | Numbers they can check, the rule behind each one, and a tool that reads their own client's file without sending it anywhere |

## The seven pages

Each page answers one question. Its heading is the answer, worked out live, so it changes when the reader changes anything.

| Page | Question | What the reader can move |
|---|---|---|
| The family | What is above water, and what is below? | Seven years of dates, purchases or whole companies, a play button, every block |
| Tax losses | How much tax do their losing purchases cancel, and how much of it is only postponed? | Filing status, wages, profit already taken, each purchase, the day of the sale, automatic reinvesting, the pension |
| Idle cash | What has uninvested money cost them? | The amount, the start, the account's rate |
| Big moves | How do they change everything without a huge tax bill? | The last year, the yearly tax limit, wages, the year wages stop, the pension, the date to look at |
| Inside the funds | What do they really own? | Any company, two arrangements of the same chart, any two of 29 funds, a search through 10,192 companies by name or symbol |
| Privacy | How can this work without knowing who they are? | A line across a statement, a text box, an account number, a secret phrase, their own file and the income that belongs to it |
| Every family | Whom should an advisor call first, and what can be sold today? | The smallest gain worth a call, what counts, sorting, any of 150 families, the size of a loss |

The order is a story. The first four pages are about one family, the fifth looks inside what they own, the sixth points out that the reader still does not know their name, and the last shows 150 families at once. Each page ends with a link to the next.

## Rules for words and pictures

- One idea at a time: a heading with the finding, a short introduction, a sentence with the controls in it, a picture, a little prose.
- Every section has the same shape. On a wide screen its heading and controls stand on the left, and the words and the picture that belong to them on the right. On a phone they follow each other. `app/ui/Page.tsx` holds that layout, so no page has one of its own.
- Every technical term is explained the first time by what it does: "buying back what you just sold would undo the loss" comes before "wash-sale rule".
- Detail for professionals sits in the same sentences everyone reads. There are no footnotes, no "read more" and no side boxes.
- How to read a picture is said above it, never below.
- A number appears once on a page. A second mention has to add something.
- No chart needs a mouse. Each one can be read by touch, and with the arrow keys, as a table, or because its numbers are written on it.

## The look

It comes from nautical charts, where every color has one job.

| Color | Job |
|---|---|
| Blue | Under water: worth less than they paid, or money missed |
| Gold | Above water: profit, tax saved, interest earned |
| Magenta | Something the reader can change, and nothing else |
| Slate | Telling things apart when nothing is won or lost |

Where a chart shows money, area is dollars. The scale along the edge is the black and white bar of a sea chart. There is one typeface, Commissioner, with its flared style for headings. The page is white, without cards or decoration.

Everything above is defined once, in `app/design.ts`. Tailwind, the charts and the 3D scene all read from it.

## How it is put together

```mermaid
flowchart LR
  sec[Fund filings at the SEC] -->|scripts/build-data.ts| data[app/data]
  data -->|scripts/build-plans.ts| plans[2,121 solved plans]
  data --> engine[app/engine]
  plans --> engine
  engine --> pages[Pages and charts]
  choices[What the reader chose] --> engine
  file[The reader's own file] -->|app/privacy, inside the browser| engine
```

The result is a folder of static files. There is no server and no request to any other site, so it works from any host and with the network off. It needs a browser from 2024 or later.

| Folder | Holds |
|---|---|
| `app/engine` | Every calculation. No React, so the same files run in the page, in tests and in scripts |
| `app/data` | The family, the 150 families, prices, fund holdings, solved plans |
| `app/privacy` | Reading and cleaning a brokerage file |
| `app/pages` | One file per page |
| `app/charts`, `app/scene`, `app/ui` | Pictures, the 3D water, and shared parts such as the numbers inside sentences |
| `scripts` | Builds the data and the plans |
| `checks`, `tests` | Everything that proves the numbers |

**Language and libraries.** All of it is TypeScript, and the project has no HTML or CSS files: the page comes from `app/page.ts`, and Tailwind is configured in `tailwind.config.ts`. React draws the pages, Three.js the water, visx scales and d3 the charts, TanStack Table the sortable list, Radix the menus and sliders, HiGHS (compiled to WebAssembly) solves the plans, and PDF.js reads statements. The build writes the license of each of them to `licenses.txt`.

**Speed.** Each page loads its own code when it is opened. The 3D scene draws only while it is on the screen, and for readers whose device asks for less motion only when something in it changes. Solving a plan takes seconds, so every position of the three controls on the big moves page was solved in advance and is replayed from its share counts, which is instant. The solver itself runs only when a reader enters another income, filing status or pension, in a worker, so the page never freezes.

## How the numbers stay right

**No rounding on the way.** Everything is counted in whole numbers: money in cents, the family's shares in thousandths, the shares in a reader's own file in millionths. While a tax is being worked out it is held in millionths of a cent, and it is rounded once, at the end.

**Every tax is worked out twice.** `tax.ts` follows the official worksheets line by line. `slices.ts` stacks the year's income, cuts it wherever a rate changes and adds up the pieces, which are also the blocks the reader sees, and then asks whether the alternative minimum tax is more. The two must agree to the cent, and the last page shows them doing so for 150 families.

**A third program checks both.** `checks/independent.py` was written from the text of the law, in another language, without sight of the site's code. It covers tax returns, sales with the purchases around them, and what a sale costs in a later year.

**So does a model made by others.** `checks/model.ts` puts the same made-up returns through [Tax-Calculator](https://github.com/PSLmodels/Tax-Calculator), which policy researchers use. It works in fractions of a cent, so each of its figures has to lie within half a cent.

**A date for every sale.** `clearDay` finds the first day on which nothing the household bought within 30 days blocks a loss. Each purchase gets its own, so whatever is free can be sold today while the rest waits. `enough` then finds the fewest sales, largest losses first, that bring at least 99% of the saving, because the rest often only cancels profit that would have been taxed at 0%.

**What a plan does outside the tax return.** Medicare premiums rise in steps two years after a year with a high income. `reasons.ts` works them out beside the plan rather than inside it, and says when a little profit could wait a year and stay under a step. State tax, Social Security and health insurance subsidies depend on things the page does not know, so it names them without a number.

**Interest follows the bill.** A Treasury bill is paid for on the next business day and earns from then on, so its days are counted from there. Left out, that detail makes every rate too low, by up to 0.17 percentage points.

**A solved plan is not trusted.** Its share counts are replayed through the full tax return, year by year, and only those figures are shown. A separate program replays them again, and a second solver looks for anything better.

| Command | What it proves |
|---|---|
| `npm test` | The rules, one by one, and that every stored plan stays within its limit |
| `npm run check` | The site and the independent program agree on random tax returns and sales |
| `npm run check:model` | Tax-Calculator makes the same of the same returns |
| `npm run check:plans` | Plans replay to the same cents, and are as close to the best as they say |
| `npm run check:funds` | Prices, overlaps and interest, read again from the raw filings |
| `npm run check:bonds` | Each bond fund shares about half of its money with the one that replaces it, loan by loan |
| `npm run check:prices` | The same prices in another company's filings |

**What it assumes.** Federal tax for 2026, for people without children, business income or itemized deductions. Later years use today's prices, dividends and rules. State tax is left out, and the family lives in Texas, which has none on income.

## Where the data comes from

US funds report every holding to the SEC on Form N-PORT. The value of a holding divided by its number of shares is that day's closing price, so the same reports give both what the 29 funds hold and what every stock was worth at 29 quarter ends. The data runs to September 30, 2026, the latest reports that were public.

A fund's report names a company the way the fund does, so one company can appear under many spellings, and shares of one company under several numbers. `scripts/build-data.ts` joins them by legal entity number, and `scripts/names.ts` picks a plain name for each. Tickers are not in the reports. They come from two tables of SEC data in the open-source package edgartools, and `npm run tickers` reads them again.

The site describes one fixed day, so that everyone sees the same story and every sentence stays true. To move it to a new quarter:

1. Change `TODAY` in `scripts/build-data.ts`, the family's recent purchases in `app/data/example.ts`, the day his retirement account was filled in `app/data/statement.ts`, the dates in `app/charts/WashChart.tsx` and `app/charts/CashChart.tsx`, and the date in `app/ui/Footer.tsx`.
2. For a new tax year, put the new figures in `app/engine/law.ts` and, separately, in `checks/independent.py`.
3. Run `npm run tickers` and `npm run data`, then `npm run plans`, which takes about seven minutes.
4. Run every check in the table above.

## Privacy

A brokerage file is read inside the browser and sent nowhere. It works from a list of what may stay: symbol, shares, cost, dates, value and the kind of account. Everything else is dropped, including things nobody thought to look for. Account numbers become codes. A phrase the advisor chooses is turned into a key (PBKDF2, 600,000 rounds), and the key into a code for each account (HMAC with SHA-256), so the same phrase gives the same codes on any computer and nothing has to be stored.

Brokerages lay their files out in many ways: one account or several, headings in the middle, a date in the title or none, trades instead of holdings, PDF pages without lines. `statement-file.ts` looks for the columns it knows under any of their usual names, and `statement-date.ts` for the day the file describes. Whatever it cannot use, it counts and says so, because a loss that looks safe only for lack of data is worse than no answer. Shares without a purchase date, for example, leave the same investment's losses "unknown" until 30 days after the day the file describes, since everything in it was bought by then. `app/engine/same.ts` knows which symbols stand for the same investment under the wash-sale rule, such as two classes of one company's shares or two funds on one index.

Free text has no columns to choose from. There, `redact.ts` looks for details by their shape, such as phone and card numbers, and for names and places with the help of word lists. Rules like these miss some names, and the page says so.
