/** Common funds that the site has no prices of: a plain name for each, for when they turn up in a brokerage file. */
const US = "US stock fund";
const ABROAD = "overseas fund";
const EMERGING = "emerging markets fund";
const BONDS = "US bond fund";

/** A list to look symbols up in. Without what every object carries, since a file can hold any word where a symbol should be. */
export const bare = <T extends object>(list: T): T => Object.assign(Object.create(null) as T, list);

export const NAMES: Readonly<Record<string, string>> = bare({
  VOO: "Vanguard S&P 500 fund",
  IVV: "iShares S&P 500 fund",
  SPYM: "S&P 500 fund",
  SPLG: "S&P 500 fund",
  VFIAX: "Vanguard S&P 500 fund",
  FXAIX: "Fidelity S&P 500 fund",
  SWPPX: "Schwab S&P 500 fund",
  VTI: "Whole US market fund",
  VTSAX: "Vanguard whole US market fund",
  FSKAX: "Fidelity whole US market fund",
  SWTSX: "Schwab whole US market fund",
  FZROX: "Fidelity whole US market fund",
  ITOT: "iShares whole US market fund",
  SCHB: `Schwab ${US}`,
  SCHX: `Schwab large ${US}`,
  VV: `Vanguard large ${US}`,
  IWB: `iShares large ${US}`,
  VEA: `Vanguard ${ABROAD}`,
  VTMGX: `Vanguard ${ABROAD}`,
  VXUS: `Vanguard ${ABROAD}`,
  VTIAX: `Vanguard ${ABROAD}`,
  IEFA: `iShares ${ABROAD}`,
  EFA: `iShares ${ABROAD}`,
  IXUS: `iShares ${ABROAD}`,
  SCHF: `Schwab ${ABROAD}`,
  FSPSX: `Fidelity ${ABROAD}`,
  FTIHX: `Fidelity ${ABROAD}`,
  VWO: `Vanguard ${EMERGING}`,
  VEMAX: `Vanguard ${EMERGING}`,
  IEMG: `iShares ${EMERGING}`,
  EEM: `iShares ${EMERGING}`,
  SCHE: `Schwab ${EMERGING}`,
  AGG: `iShares ${BONDS}`,
  BND: `Vanguard ${BONDS}`,
  VBTLX: `Vanguard ${BONDS}`,
  SCHZ: `Schwab ${BONDS}`,
  FXNAX: `Fidelity ${BONDS}`,
  QQQ: "Nasdaq-100 fund",
  QQQM: "Nasdaq-100 fund",
  SPTM: "S&P 1500 fund",
  VUG: "Fast-growing company fund",
  SPYG: "S&P 500 growth fund",
  IWF: "Russell 1000 growth fund",
  MGK: "Largest growth company fund",
  VTV: "Value company fund",
  SPYV: "S&P 500 value fund",
  SMH: "VanEck chip maker fund",
  SOXX: "Chip maker fund",
  XLC: "Media and phone company fund",
  XLY: "Consumer spending fund",
  XLP: "Everyday goods fund",
  XLV: "Health care fund",
  XLI: "Industrial company fund",
  IWM: "Russell 2000 fund",
  IJR: "iShares small company fund",
});

/** Funds that do the same job in a portfolio, under the fund that new money for that job goes into. */
export const JOBS: Readonly<Record<string, readonly string[]>> = {
  SPY: ["SPY", "VOO", "IVV", "SPYM", "SPLG", "VFIAX", "FXAIX", "SWPPX", "VTI", "VTSAX", "FSKAX", "SWTSX", "FZROX", "ITOT", "SCHB", "SCHX", "VV", "IWB"],
  SPDW: ["SPDW", "VEA", "VTMGX", "VXUS", "VTIAX", "IEFA", "EFA", "IXUS", "SCHF", "FSPSX", "FTIHX"],
  SPEM: ["SPEM", "VWO", "VEMAX", "IEMG", "EEM", "SCHE"],
  IUSB: ["IUSB", "SPAB", "AGG", "BND", "VBTLX", "SCHZ", "FXNAX"],
};
const JOB = new Map(Object.entries(JOBS).flatMap(([job, funds]) => funds.map((f) => [f, job])));
/** The job a fund does, if it is one of these. */
export const jobFund = (ticker: string): string | undefined => JOB.get(ticker);
