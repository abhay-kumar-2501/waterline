import { bare } from "./names.ts";

/**
 * What to buy the same day, so that the money stays invested: the sector's fund in place of one company, and a fund on
 * a different index in place of a fund.
 */
export interface Swap {
  name: string;
  ticker: string;
}
const technology = { name: "Technology fund", ticker: "XLK" };
const software = { name: "Software company fund", ticker: "IGV" };
const chips = { name: "Chip maker fund", ticker: "SOXX" };
const media = { name: "Media and phone company fund", ticker: "XLC" };
const spending = { name: "Consumer spending fund", ticker: "XLY" };
const everyday = { name: "Everyday goods fund", ticker: "XLP" };
const health = { name: "Health care fund", ticker: "XLV" };
const finance = { name: "Bank and insurance fund", ticker: "XLF" };
const industry = { name: "Industrial company fund", ticker: "XLI" };
const wholeMarket = { name: "Whole US market fund", ticker: "VTI" };
const bonds = { name: "Broader US bond fund", ticker: "IUSB" };
const abroad = { name: "Another overseas fund", ticker: "IEFA" };
const emerging = { name: "Another emerging markets fund", ticker: "VWO" };
const small = { name: "Another small company fund", ticker: "VB" };

export const SWAPS: Readonly<Record<string, Swap>> = bare({
  AAPL: technology,
  MSFT: software,
  ADBE: software,
  NVDA: chips,
  INTC: chips,
  GOOGL: media,
  META: media,
  DIS: media,
  VZ: media,
  CMCSA: media,
  NFLX: media,
  AMZN: { name: "Retail company fund", ticker: "XRT" },
  HD: spending,
  MCD: spending,
  NKE: spending,
  SBUX: spending,
  COST: everyday,
  WMT: everyday,
  PG: everyday,
  KO: everyday,
  TGT: everyday,
  JNJ: health,
  PFE: health,
  JPM: finance,
  V: finance,
  PYPL: finance,
  UPS: industry,
  BA: industry,
  SPY: wholeMarket,
  VOO: wholeMarket,
  IVV: wholeMarket,
  QQQ: { name: "Fast-growing company fund", ticker: "VUG" },
  XLK: { name: "Broader technology fund", ticker: "VGT" },
  XLF: { name: "Broader financial fund", ticker: "VFH" },
  XLE: { name: "Broader energy fund", ticker: "VDE" },
  MDY: { name: "Another mid-size company fund", ticker: "VO" },
  SPSM: small,
  IWM: small,
  SPDW: abroad,
  SPEM: emerging,
  RWR: { name: "Broader real estate fund", ticker: "VNQ" },
  SPAB: bonds,
  AGG: bonds,
  BND: bonds,
  SPTL: { name: "20-year Treasury fund", ticker: "TLT" },
  JNK: { name: "Another high-risk bond fund", ticker: "HYG" },
});
