/**
 * Keyed hashing of account and household identifiers.
 *
 * The HMAC key is generated here, marked non-extractable and kept in IndexedDB.
 * It never reaches the server, so the database alone cannot be reversed by
 * trying every account number. Clearing site data destroys the key: old hashes
 * stay valid but later imports get new ones.
 */
export interface Hasher {
  account(raw: string, householdId: string): Promise<string>;
  household(raw: string): Promise<string>;
}

export const normalizeId = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** A masked number such as "...123" is shared by many clients. */
export const isMasked = (raw: string) => normalizeId(raw).replace(/^X+/, "").length < 6;

export function createHasher(key: CryptoKey): Hasher {
  const mac = async (text: string, bytes: number) => {
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
    return [...sig.slice(0, bytes)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  };
  return {
    // Masked numbers are salted with the household so two clients cannot collide.
    account: async (raw, household) =>
      `A-${await mac(`account|${normalizeId(raw)}|${isMasked(raw) ? household : ""}`, 6)}`,
    household: async (raw) => `H-${await mac(`household|${raw.trim().toLowerCase().replace(/\s+/g, " ")}`, 4)}`,
  };
}

export const randomHousehold = () =>
  `H-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

export const newKey = () =>
  crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]) as Promise<CryptoKey>;

export async function openVault(): Promise<Hasher> {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("waterline-vault", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const run = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) =>
    new Promise<T>((ok, fail) => {
      const req = f(db.transaction("keys", mode).objectStore("keys"));
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
  let key = await run<CryptoKey | undefined>("readonly", (s) => s.get("hmac"));
  if (!key) {
    const fresh = await newKey();
    // `add` fails if another tab won the race; then use that tab's key.
    await run("readwrite", (s) => s.add(fresh, "hmac")).catch(() => undefined);
    key = (await run<CryptoKey | undefined>("readonly", (s) => s.get("hmac"))) ?? fresh;
  }
  db.close();
  return createHasher(key);
}
