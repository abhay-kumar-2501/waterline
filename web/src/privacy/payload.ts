/** Builds the only object that leaves the browser, then checks it for leaks. */
import type { AccountKind, Extraction } from "./extract";
import { normalizeId, type Hasher } from "./vault";
import { validCusip } from "./values";

export interface AccountChoice {
  raw: string; // account number, from the file or typed in; hashed, never sent
  household: string; // already a hash or a random id
  kind: AccountKind;
}

export interface Payload {
  kind: "positions" | "activity";
  as_of: string;
  covers_from?: string;
  covers_to?: string;
  accounts: { id: string; household: string; kind: AccountKind; cash?: number; sweep_yield?: number }[];
  lots: { account: string; symbol: string; qty: number; basis: number | null; acquired: string | null; price: number | null }[];
  activity: { account: string; date: string; side: "buy" | "sell"; symbol: string; qty: number; realized: number | null; reinvest: boolean }[];
}

export class LeakError extends Error {}

export async function buildPayload(
  x: Extraction, choices: AccountChoice[], hasher: Hasher, asOf: string, period: [string, string] | null,
): Promise<Payload> {
  const ids = await Promise.all(choices.map((c) => hasher.account(c.raw, c.household)));
  const payload: Payload = {
    kind: x.kind,
    as_of: asOf,
    ...(period && { covers_from: period[0], covers_to: period[1] }),
    accounts: choices.map((c, i) => ({
      id: ids[i],
      household: c.household,
      kind: c.kind,
      ...(x.accounts[i].cash !== null && { cash: x.accounts[i].cash! }),
      ...(x.accounts[i].sweepYield !== null && { sweep_yield: x.accounts[i].sweepYield! }),
    })),
    lots: x.lots.map(({ account, symbol, qty, basis, acquired, price }) => ({ account: ids[account], symbol, qty, basis, acquired, price })),
    activity: x.activity.map(({ account, date, side, symbol, qty, realized, reinvest }) => ({ account: ids[account], date, side, symbol, qty, realized, reinvest })),
  };
  assertClean(payload, [...x.identityCells, ...choices.map((c) => c.raw)]);
  return payload;
}

const ALLOWED: Record<string, (s: string) => boolean> = {
  kind: (s) => /^(positions|activity|taxable|ira|roth|other_deferred)$/.test(s),
  id: (s) => /^A-[0-9A-F]{12}$/.test(s),
  account: (s) => /^A-[0-9A-F]{12}$/.test(s),
  household: (s) => /^H-[0-9A-F]{8}$/.test(s),
  symbol: (s) => /^[A-Z]{1,5}(-[A-Z]{1,2})?$/.test(s) || validCusip(s),
  side: (s) => /^(buy|sell)$/.test(s),
};
for (const k of ["as_of", "covers_from", "covers_to", "acquired", "date"]) ALLOWED[k] = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * Two independent checks: every string must match its field's exact shape, and
 * no value from an identity column may appear in any string of the output.
 */
export function assertClean(payload: Payload, identities: string[]): void {
  const strings: string[] = [];
  const walk = (node: unknown, key: string): void => {
    if (Array.isArray(node)) node.forEach((n) => walk(n, key));
    else if (node && typeof node === "object") Object.entries(node).forEach(([k, v]) => walk(v, k));
    else if (typeof node === "string") {
      if (!ALLOWED[key]?.(node)) throw new LeakError(`The "${key}" field has an unexpected value. Nothing was sent.`);
      strings.push(node);
    }
  };
  walk(payload, "");
  const blob = new Set(strings.map(normalizeId));
  for (const raw of identities) {
    const id = normalizeId(raw);
    if (id.length >= 4 && blob.has(id)) throw new LeakError("An account identifier appeared in the output. Nothing was sent.");
  }
}
