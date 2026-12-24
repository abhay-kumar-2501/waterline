/**
 * Rebuilds app/data from public SEC filings (Form N-PORT): `npm run data`.
 *
 * Every price is the value a fund reported for a holding divided by the number of shares it held, which gives
 * the closing price on that date to the cent. Filings are cached, so later runs take seconds.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { day, iso, tradingDayFrom } from "../app/engine/dates.ts";
import { BILL_FUNDS, EXTRA, FUNDS, NAMESAKES, PRICED_BY, SAME_COMPANY, SECURITIES } from "./catalog.ts";
import { bestName, cleanName, fullName } from "./names.ts";
import { history, link, report, reports, type Filing, type Holding } from "./sec.ts";
import TICKERS from "./tickers.json" with { type: "json" };

const OUT = join(import.meta.dirname, "..", "app", "data");
const TODAY = "2026-09-30";
const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const fail = (why: string): never => {
  throw new Error(why);
};

const [spy, ...others] = await Promise.all(PRICED_BY.map(history));
others.push(await Promise.all(EXTRA.map((x) => report(link(x.cik, x.accession)))));
const dates = spy.map((f) => f.asOf);
if (dates.at(-1) !== TODAY) fail(`Newest filing is ${dates.at(-1)}, expected ${TODAY}`);

// ---- Prices ----

const on = (fund: Filing[], date: string) => fund.find((f) => f.asOf === date);
const findHolding = (id: string, date: string): Holding | undefined => {
  for (const fund of [spy, ...others]) {
    const h = on(fund, date)?.holdings.find((x) => x.id === id && x.units === "NS" && x.balance > 0);
    if (h) return h;
  }
};

function priceSeries(ticker: string) {
  const s = SECURITIES[ticker];
  const close = dates.map((date) => {
    const h = s.ids.map((id) => findHolding(id, date)).find(Boolean);
    if (!h) return null;
    const price = (h.value / h.balance) * 100;
    // One fund once closed halfway between two cents. That date stays empty.
    if (s.kind === "fund" && Math.abs((price % 1) - 0.5) < 0.02) return null;
    if (Math.abs(price - Math.round(price)) > 0.02) fail(`${ticker} on ${date} is not a whole cent: ${price}`);
    return Math.round(price);
  });
  // Shares today for each share held on that date.
  const factor = dates.map((date) =>
    Object.entries(s.splits ?? {}).reduce((f, [from, ratio]) => (date < from ? f * ratio : f), 1),
  );
  // A split we missed, or invented, would leave a jump: in SPY's share count for a stock, in the price for a fund.
  const shares = dates.map((date) => (s.kind === "stock" ? on(spy, date)?.holdings.find((h) => s.ids.includes(h.id!))?.balance : undefined));
  for (let i = 1; i < dates.length; i++) {
    const [before, after] = s.kind === "stock" ? [shares[i - 1], shares[i]] : [close[i], close[i - 1]];
    if (!before || !after) continue;
    const jump = (after / before) * (factor[i] / factor[i - 1]);
    const most = s.kind === "stock" ? 1.6 : 2.2;
    if (jump > most || jump < 1 / most) fail(`${ticker} changes by ${jump.toFixed(2)} into ${dates[i]}: check its splits`);
  }
  if (close.at(-1) === null) fail(`${ticker} has no price today`);
  return { name: s.name, kind: s.kind, close, factor };
}
const prices = Object.fromEntries(Object.keys(SECURITIES).map((t) => [t, priceSeries(t)]));

// ---- Three-month Treasury bills ----

const billFilings = (await Promise.all(BILL_FUNDS.map(history))).flat();
const bills = dates.map((date) => {
  // A bill is paid for on the next business day, and earns from then on.
  const settles = iso(tradingDayFrom(day(date) + 1));
  const best = billFilings
    .filter((f) => f.asOf === date)
    .flatMap((f) => f.holdings)
    .filter((h) => h.matures && h.units === "PA" && h.balance > 0)
    .map((h) => ({ days: daysBetween(settles, h.matures!), price: h.value / h.balance }))
    .sort((a, b) => Math.abs(a.days - 91) - Math.abs(b.days - 91))[0];
  if (!best) fail(`No bill on ${date}`);
  // Price of $1 repaid at maturity, in hundred-millionths of a dollar.
  return { days: best.days, price: Math.round(best.price * 1e8) };
});

// ---- What each fund owns today, company by company ----

const latest = async (series: string) => {
  for (const link of await reports(series)) {
    const f = await report(link);
    if (f.asOf === TODAY) return f;
    if (f.asOf < TODAY) break;
  }
  return fail(`${series} has no report for ${TODAY}`);
};
const funds = await Promise.all(Object.entries(FUNDS).map(async ([t, f]) => ({ t, f, report: await latest(f.series) })));

// Two holdings are the same company if they share a legal entity number or the issuer part of the CUSIP.
const parent = new Map<string, string>();
const root = (k: string): string => {
  const up = parent.get(k) ?? k;
  return up === k ? k : root(up);
};
const issuer = (id: string) => (id.length === 9 ? `C${id.slice(0, 6)}` : `I${id}`);
const keys = (h: Holding) => [h.lei && `L${h.lei}`, h.id && issuer(h.id)].filter(Boolean) as string[];
const equity = (f: Filing) => f.holdings.filter((h) => h.kind === "EC" && h.weight > 0 && keys(h).length);
for (const { report: f } of funds) for (const h of equity(f)) {
  const [a, b] = keys(h);
  if (b) parent.set(root(b), root(a));
}
for (const [first, ...others] of SAME_COMPANY) for (const id of others) parent.set(root(issuer(id)), root(issuer(first)));

interface Company {
  /** What each report calls it. */
  names: string[];
  /** Its largest weight in any fund, in all and for each share class. */
  most: number;
  shares: Map<string, number>;
}
const companies = new Map<string, Company>();
const byFund = funds.map(({ t, report: f }) => {
  const own = new Map<string, number>();
  for (const h of equity(f)) {
    const k = root(keys(h)[0]);
    own.set(k, (own.get(k) ?? 0) + h.weight);
    const c: Company = companies.get(k) ?? { names: [], most: 0, shares: new Map() };
    companies.set(k, c);
    c.names.push(h.name);
    c.most = Math.max(c.most, h.weight);
    if (h.cusip) c.shares.set(h.cusip, Math.max(c.shares.get(h.cusip) ?? 0, h.weight));
  }
  return { t, own };
});
const order = [...companies.keys()].sort((a, b) => companies.get(b)!.most - companies.get(a)!.most);
const index = new Map(order.map((k, i) => [k, i]));

/** Companies the site names elsewhere keep that name here. */
const known = new Map(Object.values(SECURITIES).filter((s) => s.kind === "stock").map((s) => [root(issuer(s.ids[0])), s.name]));
const taken = new Set<string>();
const names = order.map((k) => {
  const short = known.get(k) ?? bestName(companies.get(k)!.names);
  const name = taken.has(short.toLowerCase()) ? fullName(companies.get(k)!.names) : short;
  taken.add(name.toLowerCase());
  return name;
});
/** "GOOGL GOOG": the ticker of every share class, the most widely held first. */
const byNumber = TICKERS.byNumber as Record<string, string>;
const byName = new Map(Object.entries(TICKERS.byName).map(([name, ticker]) => [cleanName(name).toLowerCase(), ticker]));
const numbered = order.map((k) => {
  const shares = [...companies.get(k)!.shares].sort(([, a], [, b]) => b - a);
  return [...new Set(shares.map(([id]) => byNumber[id]).filter(Boolean))];
});
const used = new Set([...numbered.flat(), ...NAMESAKES]);
const tickers = numbered.map((own, i) => {
  const abroad = byName.get(names[i].toLowerCase());
  return own.length ? own.join(" ") : abroad && !used.has(abroad) ? abroad : "";
});

const save = (name: string, data: unknown) => writeFile(join(OUT, name), JSON.stringify(data));
await save("market.json", { dates, prices, bills });
await save("funds.json", {
  asOf: TODAY,
  companies: names,
  tickers,
  // Which company each stock on the site belongs to.
  stocks: Object.fromEntries(
    Object.entries(SECURITIES)
      .filter(([, x]) => x.kind === "stock")
      .map(([t, x]) => [t, index.get(root(issuer(x.ids[0]))) ?? fail(`${t} is in none of the funds`)]),
  ),
  funds: Object.fromEntries(
    byFund.map(({ t, own }) => {
      const rows = [...own].map(([k, w]) => [index.get(k)!, Math.round(w * 1e8)] as const).sort((a, b) => a[0] - b[0]);
      // Company numbers are stored as steps from the one before, and weights in hundred-millionths of the fund.
      return [t, { name: FUNDS[t].name, tracks: FUNDS[t].tracks, step: rows.map((r, i) => r[0] - (rows[i - 1]?.[0] ?? 0)), weight: rows.map((r) => r[1]) }];
    }),
  ),
});
console.log(`${dates.length} dates, ${Object.keys(prices).length} securities, ${funds.length} funds, ${order.length} companies, ${tickers.filter(Boolean).length} of them with a ticker`);
