/** What the site prices and looks inside. CUSIPs identify securities; series numbers identify funds at the SEC. */
interface Security {
  name: string;
  kind: "stock" | "fund";
  ids: string[];
  /** Split dates, with new shares per old share. */
  splits?: Record<string, number>;
}
const stock = (name: string, id: string | string[], splits?: Security["splits"]): Security => ({ name, kind: "stock", ids: [id].flat(), splits });
const fund = (name: string, id: string, splits?: Security["splits"]): Security => ({ name, kind: "fund", ids: [id], splits });

export const SECURITIES: Record<string, Security> = {
  AAPL: stock("Apple", "037833100", { "2020-08-31": 4 }),
  MSFT: stock("Microsoft", "594918104"),
  NVDA: stock("Nvidia", "67066G104", { "2021-07-20": 4, "2024-06-10": 10 }),
  AMZN: stock("Amazon", "023135106", { "2022-06-06": 20 }),
  GOOGL: stock("Alphabet", "02079K305", { "2022-07-18": 20 }),
  META: stock("Meta", "30303M102"),
  JPM: stock("JPMorgan Chase", "46625H100"),
  COST: stock("Costco", "22160K105"),
  JNJ: stock("Johnson & Johnson", "478160104"),
  WMT: stock("Walmart", "931142103", { "2024-02-26": 3 }),
  HD: stock("Home Depot", "437076102"),
  PG: stock("Procter & Gamble", "742718109"),
  KO: stock("Coca-Cola", "191216100"),
  V: stock("Visa", "92826C839"),
  MCD: stock("McDonald's", "580135101"),
  NKE: stock("Nike", "654106103"),
  PFE: stock("Pfizer", "717081103"),
  DIS: stock("Disney", "254687106"),
  PYPL: stock("PayPal", "70450Y103"),
  ADBE: stock("Adobe", "00724F101"),
  INTC: stock("Intel", "458140100"),
  SBUX: stock("Starbucks", "855244109"),
  TGT: stock("Target", "87612E106"),
  UPS: stock("UPS", "911312106"),
  BA: stock("Boeing", "097023105"),
  VZ: stock("Verizon", "92343V104"),
  CMCSA: stock("Comcast", "20030N101"),
  NFLX: stock("Netflix", "64110L106", { "2025-11-17": 10 }),
  SPY: fund("S&P 500 fund", "78462F103"),
  XLK: fund("Technology fund", "81369Y803", { "2025-12-05": 2 }),
  XLF: fund("Bank and insurance fund", "81369Y605"),
  XLE: fund("Energy fund", "81369Y506", { "2025-12-05": 2 }),
  MDY: fund("Mid-size company fund", "78467Y107"),
  SPSM: fund("Small company fund", "78468R853"),
  SPDW: fund("Overseas fund", "78463X889"),
  SPEM: fund("Emerging markets fund", "78463X509"),
  RWR: fund("Real estate fund", "78464A607"),
  SPAB: fund("US bond fund", "78464A649"),
  IUSB: fund("Broader US bond fund", "46434V613"),
  SPTL: fund("Long-term Treasury fund", "78464A664"),
  JNK: fund("High-risk bond fund", "78468R622"),
};

/** Share classes and rights that belong to one company, although no report ties them together with a legal entity number. */
export const SAME_COMPANY = [
  ["00091F304", "KYG1R79P1022"],
  ["CNE0000016L5", "CNE000000R44"],
  ["CNE000000GG0", "CNE000000C66"],
  ["CNE000000K82", "CNE000000MD5"],
  ["CNE1000030S9", "CNE100007DJ5"],
  ["KR7290650001", "KRA2906501G7"],
  ["LU0445408270", "LU3002292475", "LU3003426809"],
];

/** Tickers of companies that only share a name with one in the funds: a brewer in Chile, a pipeline in Texas, a maker of carbon black. */
export const NAMESAKES = ["CCU", "GEL", "OEC"];

/** Funds to look inside, under the names the rest of the site uses. `tracks` is the index; two funds on one index count as the same thing for wash sales. */
export const FUNDS: Record<string, { name: string; series: string; tracks: string }> = {
  SPY: { name: "S&P 500 fund", series: "0000884394", tracks: "S&P 500" },
  VOO: { name: "Vanguard S&P 500 fund", series: "S000002839", tracks: "S&P 500" },
  IVV: { name: "iShares S&P 500 fund", series: "S000004310", tracks: "S&P 500" },
  VTI: { name: "Whole US market fund", series: "S000002848", tracks: "Morningstar US Total Market" },
  ITOT: { name: "iShares whole US market fund", series: "S000004317", tracks: "S&P Total Market" },
  SPTM: { name: "S&P 1500 fund", series: "S000006973", tracks: "S&P Composite 1500" },
  QQQ: { name: "Nasdaq-100 fund", series: "S000101292", tracks: "Nasdaq-100" },
  VUG: { name: "Fast-growing company fund", series: "S000002842", tracks: "Morningstar US Large Cap Growth" },
  SPYG: { name: "S&P 500 growth fund", series: "S000006984", tracks: "S&P 500 Growth" },
  IWF: { name: "Russell 1000 growth fund", series: "S000004346", tracks: "Russell 1000 Growth" },
  MGK: { name: "Largest growth company fund", series: "S000019700", tracks: "Morningstar US Mega Cap Growth" },
  VTV: { name: "Value company fund", series: "S000002840", tracks: "Morningstar US Large Cap Value" },
  SPYV: { name: "S&P 500 value fund", series: "S000006985", tracks: "S&P 500 Value" },
  XLK: { name: "Technology fund", series: "S000006415", tracks: "Technology Select Sector Index" },
  SMH: { name: "VanEck chip maker fund", series: "S000034411", tracks: "MVIS US Listed Semiconductor 25" },
  SOXX: { name: "Chip maker fund", series: "S000004354", tracks: "NYSE Semiconductor" },
  XLC: { name: "Media and phone company fund", series: "S000062095", tracks: "Communication Services Select Sector Index" },
  XLY: { name: "Consumer spending fund", series: "S000006408", tracks: "Consumer Discretionary Select Sector Index" },
  XLP: { name: "Everyday goods fund", series: "S000006409", tracks: "Consumer Staples Select Sector Index" },
  XLV: { name: "Health care fund", series: "S000006412", tracks: "Health Care Select Sector Index" },
  XLF: { name: "Bank and insurance fund", series: "S000006411", tracks: "Financial Select Sector Index" },
  XLE: { name: "Energy fund", series: "S000006410", tracks: "Energy Select Sector Index" },
  XLI: { name: "Industrial company fund", series: "S000006413", tracks: "Industrial Select Sector Index" },
  IWM: { name: "Russell 2000 fund", series: "S000004344", tracks: "Russell 2000" },
  IJR: { name: "iShares small company fund", series: "S000004313", tracks: "S&P SmallCap 600" },
  SPSM: { name: "Small company fund", series: "S000041317", tracks: "S&P SmallCap 600" },
  VEA: { name: "Vanguard overseas fund", series: "S000004386", tracks: "FTSE Developed All Cap ex US" },
  SPDW: { name: "Overseas fund", series: "S000014038", tracks: "S&P Developed ex US BMI" },
  SPEM: { name: "Emerging markets fund", series: "S000014048", tracks: "S&P Emerging BMI" },
};

/** Funds that hold Treasury bills of every length up to three months. */
export const BILL_FUNDS = ["S000017326", "S000069594"];

/**
 * Funds whose quarterly reports price what we need: SPY for stocks, State Street's funds of funds for its own funds, and
 * one of BlackRock's for the broader bond fund.
 */
export const PRICED_BY = ["0000884394", "S000033062", "S000054091", "S000033060", "S000033059", "S000045356"];

/** Reports by other funds, for a date when none of the usual ones held a security. */
export const EXTRA = [
  // The US bond fund on March 31, 2022.
  { cik: "1504079", accession: "0001145549-22-028675" },
];
