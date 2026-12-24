import type { Payload } from "./privacy/payload";

export type FindingStatus = "ready" | "locked" | "unverified";

export interface HouseholdRow {
  id: string;
  accounts: number;
  cash: number;
  loss: number;
  tax_saved: number;
  carried: number;
  cash_drag: number;
  ready: number;
  locked: number;
  unverified: number;
}
export interface Book {
  as_of: string;
  households: HouseholdRow[];
  symbols: string[];
  prices: (number | null)[];
  lots: {
    id: string[]; household: number[]; symbol: number[]; qty: number[];
    basis: (number | null)[]; age: (number | null)[]; taxable: boolean[];
  };
  flags: Record<string, FindingStatus>;
}
export interface HarvestDetail {
  lots: string[]; qty: number; price: number; proceeds: number; loss: number; st_loss: number; lt_loss: number; carried: number;
  blockers: { account: string; symbol: string; qty: number; date: string; clears: string; in_ira: boolean }[];
  clears: string | null; swap: string | null; trade_date: string; no_buy_until: string; drip_accounts: string[]; reasons: string[];
}
export interface CashDetail {
  cash: number; reserve: number; excess: number; sweep_yield: number; sweep_assumed: boolean; alternative_yield: number;
}
export type Finding = { account_id: string; status: FindingStatus; value: number } & (
  | { kind: "harvest"; symbol: string; detail: HarvestDetail }
  | { kind: "cash"; symbol: null; detail: CashDetail }
);
export interface Profile {
  st_rate: number; lt_rate: number; ordinary_rate: number;
  ytd_st: number; ytd_lt: number; carry_st: number; carry_lt: number;
}
export interface Household {
  id: string;
  note: string;
  synthetic: boolean;
  /** The next session an order can trade in. Findings and plans assume it. */
  trade_date: string;
  /** A closed tax year whose figures were netted into the carryforwards. */
  rolled_from: number | null;
  profile: Profile;
  accounts: { id: string; kind: string; cash: number; drip: boolean; positions_as_of: string | null; activity_to: string | null }[];
  positions: { account: string; symbol: string; qty: number; basis: number | null; lots: number; price: number | null }[];
  findings: Finding[];
  totals: Omit<HouseholdRow, "id" | "accounts" | "cash">;
  restricted: { group: string; symbol: string; sold: string; until: string; assumed: boolean }[];
  gaps: { account: string; from: string | null; to: string | null; need_from: string; need_to: string }[];
}
export interface Status {
  prices: { as_of: string | null; synthetic: boolean; count: number; error: string | null; market_open: boolean };
  nport: { funds: number; oldest: string | null; newest: string | null; error: string | null; failed: Record<string, string> };
  scan: { ran_at: string; as_of: string } | null;
  guard: "loading" | "ready" | "failed";
  offline: boolean;
  synthetic_households: number;
}
export interface Model { id: string; name: string; weights: Record<string, number> }
export interface Trade { account: string; symbol: string; qty: number; value: number; st_gain?: number; lt_gain?: number }
export interface PlanYear {
  date: string; year: number; sells: Trade[]; buys: Trade[]; budget: number; taxable_gain: number;
  ordinary_offset: number; carry_out: number; tax: number; drift: number; tracking_error: number | null; cash: number;
}
export interface Plan {
  years: PlanYear[];
  start: { drift: number; tracking_error: number | null; value: number };
  total_tax: number;
  sell_now: { tax: number; taxable_gain: number };
  checks: { name: string; ok: boolean; problems: string[] }[];
  ok: boolean;
  warnings: string[];
  solver: { stages: string[]; status: string; seconds: number };
}
export interface LookThrough {
  total: number;
  top: { name: string; value: number; share: number; via: Record<string, number> }[];
  opaque: { symbol: string; value: number }[];
  filings: { symbol: string; report_date: string }[];
  swaps: { from: string; to: string; overlap: number | null }[];
}

export class ApiError extends Error {}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("The local server is not answering. Start it with: python -m wcc");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const found = data?.entities?.length ? ` Found: ${data.entities.join(", ").toLowerCase().replaceAll("_", " ")}.` : "";
    throw new ApiError((data?.detail ?? `The local server returned an error (${r.status}).`) + found);
  }
  return data as T;
}

export const api = {
  status: () => call<Status>("GET", "/status"),
  book: () => call<Book>("GET", "/book"),
  accounts: () => call<{ id: string; household: string; kind: string }[]>("GET", "/accounts"),
  household: (id: string) => call<Household>("GET", `/households/${id}`),
  lookThrough: (id: string) => call<LookThrough>("GET", `/households/${id}/look-through`),
  saveProfile: (id: string, p: Profile) => call("PUT", `/households/${id}/profile`, p),
  saveNote: (id: string, note: string) => call("PUT", `/households/${id}/note`, { note }),
  remove: (id: string) => call("DELETE", `/households/${id}`),
  models: () => call<Model[]>("GET", "/models"),
  plan: (body: object) => call<Plan>("POST", "/transition", body),
  ingest: (p: Payload) => call<{ accounts: number; lots: number; activity: number }>("POST", "/ingest", p),
  scan: () => call("POST", "/scan"),
  refresh: () => call("POST", "/refresh"),
};
