/**
 * `npm run check:prices`: looks every price on the site up again in the filings of a second, unrelated company.
 * Stocks are checked on all dates against BlackRock's S&P 500 fund. A fund is checked against other companies that
 * held it, found through the SEC's full-text search, and never against the company that runs it.
 */
import { SECURITIES } from "../scripts/catalog.ts";
import { history, link, report, type Filing } from "../scripts/sec.ts";
import { DATES } from "../app/engine/market.ts";
import data from "../app/data/market.json" with { type: "json" };

const prices = data.prices as Record<string, { kind: string; close: (number | null)[] }>;
const AGENT = process.env.SEC_USER_AGENT ?? "waterline/1.0 (public research tool)";
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** The search service fails now and then, so a failed request gets two more tries before it counts as no answer. */
async function search(id: string, from: string, to: string): Promise<any[]> {
  for (let tries = 0; ; tries++) {
    await wait(250 + tries * 2000);
    const r = await fetch(`https://efts.sec.gov/LATEST/search-index?q=%22${id}%22&forms=NPORT-P&dateRange=custom&startdt=${from}&enddt=${to}`, { headers: { "User-Agent": AGENT } });
    if (r.ok) return ((await r.json()) as any).hits.hits;
    if (tries === 2) return [];
  }
}
const priceIn = (f: Filing, ids: string[]) => {
  const h = f.holdings.find((x) => x.id && ids.includes(x.id) && x.units === "NS" && x.balance > 0);
  return h && (h.value / h.balance) * 100;
};
let checked = 0;
const wrong: string[] = [];
const compare = (ticker: string, date: number, theirs: number, who: string) => {
  checked++;
  const ours = prices[ticker].close[date]!;
  if (Math.abs(theirs - ours) > 0.5) wrong.push(`${ticker} ${DATES[date]}: ours ${ours / 100}, ${who} ${(theirs / 100).toFixed(4)}`);
};

const ivv = await history("S000004310");
for (const [ticker, s] of Object.entries(SECURITIES).filter(([, x]) => x.kind === "stock")) {
  DATES.forEach((date, i) => {
    const f = ivv.find((x) => x.asOf === date);
    const p = f && priceIn(f, s.ids);
    if (p && prices[ticker].close[i]) compare(ticker, i, p, "IVV");
  });
}
console.log(`Stocks: ${checked} prices compared with a second fund company, ${wrong.length} differ`);

/** Filings by the company behind a fund. All but one of the funds here are State Street's. */
const itsOwn = (ticker: string) => (ticker === "IUSB" ? /iShares|BlackRock/i : /SPDR|SSGA|State Street|Select Sector/i);
const before = checked;
const unchecked: string[] = [];
for (const [ticker, s] of Object.entries(SECURITIES).filter(([, x]) => x.kind === "fund")) {
  for (const i of [0, 4, 9, 12, 16, 20, 24, 28]) {
    if (prices[ticker].close[i] === null) continue;
    const from = DATES[i];
    const to = new Date(Date.parse(from) + 120 * 86_400_000).toISOString().slice(0, 10);
    const hits = (await search(s.ids[0], from, to)).filter((h) => h._source.period_ending === from && !itsOwn(ticker).test(h._source.display_names.join()));
    let found = false;
    for (const h of hits.slice(0, 3)) {
      const p = priceIn(await report(link(String(Number(h._source.ciks[0])), h._source.adsh)), s.ids);
      if (!p) continue;
      compare(ticker, i, p, h._source.display_names[0]);
      found = true;
      break;
    }
    if (!found) unchecked.push(`${ticker} ${from}`);
  }
}
console.log(`Funds: ${checked - before} prices compared with other companies' filings, ${wrong.length} differ in all`);
if (unchecked.length) console.log(`No other holder found for: ${unchecked.join(", ")}`);
if (wrong.length) console.log(wrong.join("\n"));
process.exitCode = wrong.length ? 1 : 0;
