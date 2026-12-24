/** A small client for the SEC's public fund filings (Form N-PORT). Responses are cached on disk. */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";

const CACHE = join(import.meta.dirname, "..", ".cache", "sec");
const AGENT = process.env.SEC_USER_AGENT ?? "waterline/1.0 (public research tool)";

export interface Holding {
  name: string;
  lei: string | null;
  /** CUSIP for US and Canadian issues, else ISIN. */
  id: string | null;
  cusip: string | null;
  kind: string;
  country: string;
  units: string;
  balance: number;
  value: number;
  /** Share of net assets, 0 to 1. */
  weight: number;
  matures: string | null;
}
export interface Filing {
  asOf: string;
  holdings: Holding[];
}

let last = Promise.resolve();
/** The SEC allows ten requests a second; this stays near six. */
const turn = () => (last = last.then(() => new Promise<void>((done) => setTimeout(done, 160))));

async function get(url: string, name: string): Promise<string> {
  const file = join(CACHE, name);
  if (existsSync(file)) return readFile(file, "utf8");
  await turn();
  const r = await fetch(url, { headers: { "User-Agent": AGENT } });
  if (!r.ok) throw new Error(`${r.status} from ${url}`);
  const text = await r.text();
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, text);
  return text;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tag) => tag === "invstOrSec" || tag === "entry",
});

export const link = (cik: string, accession: string) => ({
  url: `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replaceAll("-", "")}/primary_doc.xml`,
  name: `${accession}.xml`,
});

/** Links to a fund's public reports, newest first. */
export async function reports(series: string): Promise<{ filed: string; url: string; name: string }[]> {
  const feed = await get(
    `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${series}&type=NPORT-P&dateb=&owner=include&count=40&output=atom`,
    `${series}.atom`,
  );
  const entries: any[] = parser.parse(feed).feed.entry ?? [];
  return entries
    .map(({ content: c }) => {
      const cik = /\/data\/(\d+)\//.exec(c["filing-href"])![1];
      return { filed: c["filing-date"] as string, ...link(cik, c["accession-number"]) };
    })
    .sort((a, b) => b.filed.localeCompare(a.filed));
}

/** Reports write "N/A", zeros or "New Issuer: BB Company ID:71235362" for what they do not know. */
const known = (v: unknown): string | null => (typeof v === "string" && v && !/^(N\/A|XXXX|0+|New Issuer:.*)$/.test(v) ? v : null);

export async function report(link: { url: string; name: string }): Promise<Filing> {
  const form = parser.parse(await get(link.url, link.name)).edgarSubmission.formData;
  const rows: any[] = form.invstOrSecs?.invstOrSec ?? [];
  return {
    asOf: form.genInfo.repPdDate,
    holdings: rows.map((r) => {
      const isin = known(r.identifiers?.isin?.["@value"]);
      const cusip = known(r.cusip);
      return {
        name: known(r.name) ?? known(r.title) ?? "Unnamed holding",
        lei: known(r.lei),
        id: isin && !/^(US|CA)/.test(isin) ? isin : (cusip ?? isin?.slice(2, 11) ?? null),
        cusip,
        kind: r.assetCat ?? "",
        country: r.invCountry ?? "",
        units: r.units ?? "",
        balance: Number(r.balance ?? 0),
        value: Number(r.valUSD ?? 0),
        weight: Number(r.pctVal ?? 0) / 100,
        matures: known(r.debtSec?.maturityDt),
      };
    }),
  };
}

/** Every public report of a fund, one per date, oldest first. */
export async function history(series: string): Promise<Filing[]> {
  const byDate = new Map<string, Filing>();
  const all = await Promise.all((await reports(series)).map(report));
  for (const f of all) if (!byDate.has(f.asOf)) byDate.set(f.asOf, f);
  return [...byDate.values()].sort((a, b) => a.asOf.localeCompare(b.asOf));
}
