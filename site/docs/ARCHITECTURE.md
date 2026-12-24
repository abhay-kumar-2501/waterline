# How Waterline is built

Waterline finds money that investments lose without anyone noticing: tax that could be canceled, interest that was never earned and companies owned more often than their owner thinks. It has two parts, built together and served as one folder.

| Part | Reader | What it does |
|---|---|---|
| The website | Someone who has never thought about any of this | Explains each idea with one example portfolio, and lets the reader work it out by dragging something |
| The tool | Someone who does this for a living | Does the same work for one client at a time, from a brokerage file or a sample, and hands over the trades |

The example portfolio and the sample clients are made up. The prices, fund holdings and tax rules are real. Both parts use the same calculations, so the example shows the same plan in the tool as on the website.

## The website

Each page answers one question. Its heading is the answer, worked out live, so it changes when the reader changes anything that matters to it.

| Page | Question | What the reader can change |
|---|---|---|
| Opening page | What is above water, and what is below? | Seven years of dates, purchases or whole companies, a play button, every block |
| Tax losses | How much tax do the losing purchases cancel, and how much of it is only postponed? | Filing status, wages, profit already taken and how long it was held, each purchase, the day of the sale, automatic reinvesting, the pension |
| Idle cash | What has uninvested money cost? | The amount, the start, the account's rate |
| Big moves | How can everything change without a huge tax bill? | The last year, the yearly tax limit, wages, the year wages stop, the pension, the date to look at |
| Inside the funds | What does the portfolio really own? | Any company, two arrangements of the same chart, any two of 29 funds |
| Privacy | How can this work without knowing whose file it is? | A line across a statement, a note, an account number, a secret phrase |

The order is a story. Each page ends with a link to the next, and the last one leads to the tool.

## The tool

Every page is about the client that is open, whose name and value stand under the bar at the top. "How it works" in that bar leads to the page of the website that explains the one on screen.

| Page | Answers | What can be changed |
|---|---|---|
| Clients | What is there to do for this client? | The client: one of 150 samples, or files and pasted rows |
| Losses | What does selling the losing purchases save this year? | The whole tax year, the day of the sale, each purchase |
| Cash | What would Treasury bills pay instead? | The amount, the account's rate, the start, the tax year |
| Plan | How does everything reach the goal within a yearly tax limit? | The goal, the cash to keep, the limit, the last year, income now and after the wages stop |
| Funds | Which companies are inside? | A company to look up, any two of 29 funds |

"The tax year" means filing status, wages and pensions, interest, dividends, profit taken so far, and losses from earlier years. Changes are kept for each client while the page is open, and "Undo changes" puts back what the client started with. Losses and Plan give their trades as rows for a spreadsheet, or as a CSV file.

## Rules for words and pictures

For both parts:

- A sentence with a number in it stays true for every client and every setting.
- How to read a picture is said above it, never below.
- A number appears once on a page. A second mention has to add something.
- There are no footnotes, no "read more" and no side boxes.
- No chart needs a mouse. Each one can be read by touch, and with the arrow keys, as a table, or because its numbers are written on it.

The website reads like a story:

- One idea at a time: a heading with the finding, a short introduction, a sentence with the controls in it, a picture, a little prose.
- Every section has the same shape. On a wide screen its heading and controls stand on the left, and the words and the picture that belong to them on the right. On a phone they follow each other. `app/ui/Page.tsx` holds that layout, so no page has one of its own.
- Every technical term is explained the first time by what it does: "buying the very same thing back would undo the loss" comes before "wash-sale rule".
- Detail for professionals sits in the same sentences everyone reads.

The tool reads like a worksheet:

- The answer in one line, then labeled fields on the left and what comes of them on the right, then anything that needs the full width.
- Tables before prose. What an advisor has to check before trading stands in a short list at the end.
- `app/tool/Tool.tsx` holds that layout, and `app/tool/Fields.tsx` the fields.

## The look

It comes from nautical charts, where every color has one job.

| Color | Job |
|---|---|
| Blue | Under water: worth less than it cost, or money missed |
| Gold | Above water: profit, tax saved, interest earned |
| Magenta | Something the reader can change or press, and nothing else |
| Slate | Telling things apart when nothing is won or lost |

Where a chart shows money, area is dollars. The scale along the edge is the black and white bar of a sea chart. There is one typeface, Commissioner, with its flared style for headings. The page is white, without cards or decoration, and a dark bar at the top marks the tool.

Everything above is defined once, in `app/design.ts`. Tailwind, the charts and the 3D scene all read from it.

## How it is put together

```mermaid
flowchart LR
  sec[Fund filings at the SEC] -->|scripts/build-data.ts| data[app/data]
  data -->|scripts/build-plans.ts| plans[2,121 solved plans]
  data --> engine[app/engine]
  plans --> engine
  engine --> website[Website: app/pages]
  engine --> tool[Tool: app/tool]
  choices[What the reader changed] --> engine
  file[A brokerage file] -->|app/privacy, inside the browser| client[Client]
  samples[Sample clients] --> client
  client --> engine
```

| Folder | Holds |
|---|---|
| `app/engine` | Every calculation. No page elements, so the same files run in the page, in tests and in scripts. Only `usePlan.ts` needs React |
| `app/data` | The example portfolio (`example.ts`) and its statement (`statement.ts`), the sample clients (`samples.ts`), names of common funds and the job each one does (`names.ts`), what to buy instead of a losing holding (`swaps.ts`), prices, fund holdings, solved plans |
| `app/privacy` | Reading and cleaning a brokerage file |
| `app/pages` | The website, one file for each page. The opening page also draws `app/scene`, the 3D water |
| `app/tool` | The tool: one file for each page, what a client is (`client.ts`), and which one is open (`store.ts`, `desk.ts`) |
| `app/charts`, `app/ui` | Pictures, and shared parts such as the numbers inside sentences |
| `scripts` | Builds the data and the plans |
| `checks`, `tests` | Everything that proves the numbers |

`app/router.ts` lists the pages of both parts. Each has its own link, such as `#idle-cash` or `#tool-cash`. The links hold the page and nothing else.

**Language and libraries.** All of it is TypeScript, and the project has no HTML or CSS files: the page comes from `app/page.ts`, and Tailwind is configured in `tailwind.config.ts`. React draws the pages, Three.js the water, visx scales and d3 the charts, TanStack Table the sortable list, Radix the menus and sliders, HiGHS (compiled to WebAssembly) solves the plans, and PDF.js reads statements. The build writes the license of each of them to `licenses.txt`.

**Speed.** Each page loads its own code when it is opened, and the website does not load the tool. The 3D scene draws only while it is on the screen, and for readers whose device asks for less motion only when something in it changes.

**Where it runs.** The build is a folder of static files that link to each other by relative paths, so it works on any host, at the top of a domain or in a folder of one. There is no server and no request to any other site. It needs a browser from 2024 or later. `vercel.json`, at the top of the repository, has the settings for Vercel: files in `assets` have a hash of their content in their name and are kept for a year, and everything else is checked for a newer version on each visit. Its headers include a policy that lets the pages load files from their own address and nothing else. It makes three exceptions: WebAssembly for the solver, styles written into the page by its frame, React and Radix, and the icon, which is part of the page itself.

## One client

Everything in the tool works on a `Client` (`app/tool/client.ts`): purchases in taxed accounts, holdings in retirement accounts, recent purchases that could block a loss, cash in each kind of account, a tax year, and the day the prices are from. `fromSample` makes one from the example or a sample client, `fromFile` from a brokerage file. No page has to ask which it was in order to calculate.

What the advisor decides about a client is kept apart, as `Work`: the tax year, the sale, the cash, the goal and the limits. `startFor` works out what it starts with.

### From a file to a client

1. `read-file.ts` turns a CSV into rows. For a PDF, `pdf.ts` gets the words and their positions, and `pdf-rows.ts` lines them up under their headings again. Several files, or pasted rows, are read together.
2. `statement-file.ts` keeps the columns on its list and drops the rest. The result is a `Statement`: holdings, purchases, cash and kinds of accounts, with a count of whatever could not be used.
3. `findings.ts` sorts those into purchases with a known cost and value, recent purchases, and what the file leaves open. Accounts with a tax return of their own, such as a child's, are left out.
4. `fromFile` makes the `Client`. It is worth what the file says, not what the prices on this site say. A file knows nothing about income, so the tax year starts from round numbers, $120,000 of wages on a joint return, until somebody changes them.

A file's name can hold a person's name, so the client is called "Your file". It lives in the memory of the tab and is gone when that closes. Nothing is written to the browser's storage or to the address. When a new version replaces a page that is open on claude.ai, that page can carry over what the reader changed, and `desk.ts` leaves out everything that belongs to a file.

## How a plan is solved

`findPlan` in `app/engine/plan.ts` takes a `PlanInput` and looks for whole shares to sell and buy on each date, so that as little money as possible sits in the wrong place for as short as possible, within the yearly tax limit. It first solves the plan with fractions of a share, which no real plan can beat, and so knows how far from the best its answer could be. Then it settles one year at a time. It stops after a fixed amount of work rather than a number of seconds, so a slow computer finds the same plan as a fast one.

For the website the input comes from `planFor` in `example.ts`. For a client, `planInput` makes it:

- **`prices`** holds what a file says each holding is worth, as cents for a number of shares. Whatever is not in it has its price on September 30.
- **`goal` and `alike`** turn a goal such as "half in US stocks" into funds. Money for stocks goes into the fund the client already has the most of for that job, so nothing is sold to buy its twin. Money for bonds always goes into one broad fund, so that an older one can be sold at a loss.
- **`whole`** marks many small purchases that count as one. The smallest purchases, as reinvested dividends leave behind, are put together when they are the same holding and are taxed alike on every date, until about 70 pieces are left or one of each kind. The solver sells such a group in one go or keeps it, and the proof of how good the plan is counts every purchase on its own.
- **`retirementCash`** is uninvested money inside retirement accounts. Each kind of account pays for its own purchases, so it can only buy there.

Very large holdings are traded in blocks of ten, a hundred or more shares, because the solver only counts to 100,000. The last block to go takes the odd shares with it.

Solving takes from a moment to a few seconds, and up to about 20 for a file with thousands of purchases. For the example with its own income and goal, every combination of last year, yearly limit and last year with wages on Big moves was solved in advance: 2,121 plans, replayed from their share counts, which is instant. Everything else is solved when it is asked for, in a worker, so the page never freezes, and the last plan for the same portfolio stays on show until the new one is ready.

## How the numbers stay right

**No rounding on the way.** Everything is counted in whole numbers: money in cents, shares in thousandths for the example and the planner, and in millionths for the tool's clients, because files list tiny fractions. While a tax is being worked out it is held in millionths of a cent, and it is rounded once, at the end.

**Every tax is worked out twice.** `tax.ts` follows the official worksheets line by line. `slices.ts` stacks the year's income, cuts it wherever a rate changes and adds up the pieces, which are also the blocks the reader sees, and then asks whether the alternative minimum tax is more. The two must agree to the cent, and the end of the website's Tax losses page shows them doing so for 150 invented returns.

**A third program checks both.** `checks/independent.py` was written from the text of the law, in another language, without sight of the site's code. It covers tax returns, sales with the purchases around them, and what a sale costs in a later year.

**So does a model made by others.** `checks/model.ts` puts the same made-up returns through [Tax-Calculator](https://github.com/PSLmodels/Tax-Calculator), which policy researchers use. It works in fractions of a cent, so each of its figures has to lie within half a cent.

**A date for every sale.** `clearDay` finds the first day on which no purchase within 30 days blocks a loss, in any of the accounts. Each purchase gets its own, so whatever is free can be sold today while the rest waits. In the list of samples, `enough` then finds the fewest sales, largest losses first, that bring at least 99% of the saving, because the rest often only cancels profit that would have been taxed at 0%.

**What a plan does outside the tax return.** Medicare premiums rise in steps two years after a year with a high income. `reasons.ts` works them out beside the plan rather than inside it, and says when a little profit could wait a year and stay under a step. State tax, Social Security and health insurance subsidies depend on things Waterline does not know, so it names them without a number.

**Interest follows the bill.** A Treasury bill is paid for on the next business day and earns from then on, so its days are counted from there. Left out, that detail makes every rate too low, by up to 0.17 percentage points.

**A solved plan is not trusted.** Its share counts are replayed through the full tax return, year by year, in exact cents, and only those figures are shown. If rounding ever puts a year over its limit, it is solved again with a little less room. A separate program replays them again, and a second solver looks for anything better.

| Command | What it proves |
|---|---|
| `npm test` | The rules, one by one, and that every stored plan stays within its limit |
| `npm run check` | The site and the independent program agree on random tax returns and sales |
| `npm run check:model` | Tax-Calculator makes the same of the same returns |
| `npm run check:plans` | Plans replay to the same cents, and are as close to the best as they say. After `--`, `clients`, `files`, `profits` or `odd` checks plans for sample clients, made-up brokerage files, any mix of earlier profits and losses, and portfolios at the edge |
| `npm run check:funds` | Prices, overlaps and interest, read again from the raw filings |
| `npm run check:bonds` | Each bond fund shares about half of its money with the one that replaces it, loan by loan |
| `npm run check:prices` | The same prices in another company's filings |

**What it assumes.** Federal tax for 2026, without credits, business income or itemized deductions. Later years use today's prices, dividends and rules. State tax is left out.

## Where the data comes from

US funds report every holding to the SEC on Form N-PORT. The value of a holding divided by its number of shares is that day's closing price, so the same reports give both what the 29 funds hold and what every stock was worth at 29 quarter ends. The data runs to September 30, 2026, the latest reports that were public.

A fund's report names a company the way the fund does, so one company can appear under many spellings, and shares of one company under several numbers. `scripts/build-data.ts` joins them by legal entity number, and `scripts/names.ts` picks a plain name for each. Symbols are not in the reports. They come from two tables of SEC data in the open-source package edgartools, and `npm run tickers` reads them again.

The website describes one fixed day, so that everyone sees the same story and every sentence stays true. The sample clients use the same day, and a file uses its own. To move the site to a new quarter:

1. Change `TODAY` in `scripts/build-data.ts`, the recent purchases in `app/data/example.ts`, the day a retirement account was filled in `app/data/statement.ts`, the dates in `app/charts/WashChart.tsx` and `app/charts/CashChart.tsx`, and the date in `app/ui/Footer.tsx`.
2. For a new tax year, put the new figures in `app/engine/law.ts` and, separately, in `checks/independent.py`, and move the years in `app/choices.ts`.
3. Run `npm run tickers` and `npm run data`, then `npm run plans`, which solves all 2,121 plans again.
4. Run every check in the table above.

## Privacy

A brokerage file is read inside the browser and sent nowhere. It works from a list of what may stay: symbol, shares, cost, dates, value and the kind of account. Everything else is dropped, including things nobody thought to look for. Account numbers are used only to tell accounts apart.

The website's Privacy page also shows how an account can be recognized next month without keeping its number. A secret phrase is turned into a key (PBKDF2, 600,000 rounds), and the key into a code for each account (HMAC with SHA-256), so the same phrase gives the same codes on any computer and nothing has to be stored. The tool does not need this, because it forgets a file when the tab closes.

Brokerages lay their files out in many ways: one account or several, headings in the middle, a date in the title or none, trades instead of holdings, PDF pages without lines. `statement-file.ts` looks for the columns it knows under any of their usual names, and `statement-date.ts` for the day the file describes. Whatever it cannot use, it counts and says so, because a loss that looks safe only for lack of data is worse than no answer. Shares without a purchase date, for example, leave the same investment's losses "unknown" until 30 days after the day the file describes, since everything in it was bought by then. `app/engine/same.ts` knows which symbols stand for the same investment under the wash-sale rule, such as two classes of one company's shares or two funds on one index.

Free text has no columns to choose from. There, `redact.ts` looks for details by their shape, such as phone and card numbers, and for names and places with the help of word lists. The Privacy page lets the reader try it. Rules like these miss some names, and the page says so.
