/** Codes that stand in for account numbers: HMAC with SHA-256, shortened to twelve characters. */
import { hmac } from "@noble/hashes/hmac.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** Spaces and dashes do not matter, so 4417-8823 and 44178823 are the same account. */
export const codeFor = (account: string, key: Uint8Array): string => {
  const plain = account.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const code = bytesToHex(hmac(sha256, key, utf8ToBytes(plain)).slice(0, 6)).toUpperCase();
  return `A-${code.match(/.{4}/g)!.join("-")}`;
};

/** Rounds of PBKDF2 between a phrase and its key. Nobody notices them once, but somebody guessing phrases has to pay for them every time. */
export const ROUNDS = 600_000;
const SALT = utf8ToBytes("Waterline account codes");

/** The same phrase makes the same key on any computer, so nothing has to be stored. */
export async function keyFrom(phrase: string): Promise<Uint8Array> {
  const words = new Uint8Array(utf8ToBytes(phrase.normalize("NFKC")));
  try {
    const key = await crypto.subtle.importKey("raw", words, "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(SALT), iterations: ROUNDS }, key, 256));
  } catch {
    // Browsers offer their own only on secure pages, and some refuse an empty phrase.
    return pbkdf2Async(sha256, words, SALT, { c: ROUNDS, dkLen: 32 });
  }
}

/** The phrase the page opens with, and its key worked out beforehand. */
export const PHRASE = "seven gulls on a red boat";
export const KEY = hexToBytes("1b28710275ba48f96f659d0645a516b540984868fddcb222aad8438c5a583690");
