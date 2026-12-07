/**
 * Evidence extraction.
 *
 * Given transactions returned by an indexer, find an input that spends the
 * assessed script and read the public key(s) that spend revealed. Nothing is
 * taken on trust: the revealed key or script is hashed locally and must match
 * the address, otherwise the evidence is discarded.
 */
import { bytesToHex, equalBytes, hash160, hexToBytes, isHex, sha256Bytes } from "./bytes.ts";
import { keyCommitmentsInScript, keysInScript, looksLikeKey, pushes } from "./script.ts";
import { isValidPublicKey } from "./secp256k1.ts";
import type { ParsedTarget, RevealEvidence, RevealKind } from "./types.ts";

export interface IndexerVin {
  txid?: string;
  vout?: number;
  prevout?: { scriptpubkey?: string; value?: number } | null;
  scriptsig?: string;
  witness?: string[];
}

export interface IndexerTx {
  txid: string;
  vin: IndexerVin[];
  status?: { confirmed?: boolean; block_height?: number; block_time?: number };
}

interface Reveal {
  kind: RevealKind;
  publicKeys: string[];
  threshold?: { m: number; n: number };
  /** False only for a revealed script that contains no signature check at all. */
  checksSignature: boolean;
}

function hexOk(s: unknown): s is string {
  return typeof s === "string" && isHex(s);
}

function lastWitness(vin: IndexerVin): Uint8Array | null {
  const w = vin.witness;
  if (!Array.isArray(w) || w.length === 0) return null;
  const last = w[w.length - 1];
  return hexOk(last) ? hexToBytes(last) : null;
}

/** P2WPKH-style witness: [signature, pubkey]. Returns the key if it hashes to `expected`. */
function witnessKey(vin: IndexerVin, expected: Uint8Array): string | null {
  const w = vin.witness;
  if (!Array.isArray(w) || w.length !== 2 || !hexOk(w[1])) return null;
  const key = hexToBytes(w[1]);
  if (!equalBytes(hash160(key), expected)) return null;
  const hex = bytesToHex(key);
  return isValidPublicKey(hex) ? hex : null;
}

/** Hex-decoded witness items other than the last (the last is the witness script). */
function witnessArgs(vin: IndexerVin): Uint8Array[] {
  const w = vin.witness;
  if (!Array.isArray(w)) return [];
  return w.slice(0, -1).filter(hexOk).map((h) => hexToBytes(h));
}

/**
 * Reads the keys a revealed redeem or witness script publishes.
 *
 * Keys written in the script are taken from it directly: the script hashes to
 * the address, so they are tied to it. A key that the spending input supplied
 * is listed in one case only: the script holds the key's hash in the
 * pay-to-key-hash pattern (see `keyCommitmentsInScript`) and the item hashes
 * to it. Every listed key is therefore tied to the address by a hash that is
 * recomputed here, and none rests on the explorer's word.
 *
 * Anything else in the input is not reported as a key, even where the script
 * must have used it (a lone OP_CHECKSIG takes its key from the input, but
 * nothing in the address commits to which key). A script that checks a
 * signature but whose key cannot be tied to it this way still counts as
 * exposed, because a spend of it published a key; the finding says the key
 * was not read. A script with no signature check uses no key.
 */
function fromScript(
  scriptHex: string,
  prefix: "p2sh" | "p2sh-p2wsh" | "p2wsh",
  stack: Uint8Array[],
): Reveal {
  const found = keysInScript(scriptHex);
  const kind = `${prefix}-${found.kind}` as RevealKind;
  const keys = [...found.publicKeys];
  const add = (item: Uint8Array) => {
    const hex = bytesToHex(item);
    if (!keys.includes(hex)) keys.push(hex);
  };
  if (found.kind === "script" && found.checksSignature) {
    const commits = keyCommitmentsInScript(scriptHex);
    for (const item of stack) {
      if (!looksLikeKey(item)) continue;
      const h160 = hash160(item);
      const h256 = sha256Bytes(item);
      if (commits.hash160.some((x) => equalBytes(x, h160)) || commits.sha256.some((x) => equalBytes(x, h256))) add(item);
    }
  }
  return { kind, publicKeys: keys, threshold: found.threshold, checksSignature: found.checksSignature };
}

/** Reads and verifies what a single input reveals about `target`. */
export function extractReveal(target: ParsedTarget, vin: IndexerVin): Reveal | null {
  if (!target.program) return null;
  const program = hexToBytes(target.program);
  const scriptSig = hexOk(vin.scriptsig) ? vin.scriptsig : "";

  switch (target.scriptType) {
    case "p2pkh": {
      // Normally <signature> <public key>. Every push is tried, because a
      // non-standard scriptSig can carry more items after the key.
      const data = pushes(scriptSig);
      for (let i = data.length - 1; i >= 0; i--) {
        const key = data[i];
        if (!looksLikeKey(key) || !equalBytes(hash160(key), program)) continue;
        return { kind: "p2pkh", publicKeys: [bytesToHex(key)], checksSignature: true };
      }
      return null;
    }
    case "p2wpkh": {
      const key = witnessKey(vin, program);
      return key ? { kind: "p2wpkh", publicKeys: [key], checksSignature: true } : null;
    }
    case "p2sh": {
      // BIP-16: the redeem script is the last item the scriptSig pushes.
      const data = pushes(scriptSig);
      if (data.length < 1) return null;
      const redeem = data[data.length - 1];
      if (!equalBytes(hash160(redeem), program)) return null;
      // Wrapped P2WPKH: redeem script is OP_0 <20-byte key hash>.
      if (redeem.length === 22 && redeem[0] === 0x00 && redeem[1] === 0x14) {
        const key = witnessKey(vin, redeem.subarray(2));
        return key ? { kind: "p2sh-p2wpkh", publicKeys: [key], checksSignature: true } : null;
      }
      // Wrapped P2WSH: redeem script is OP_0 <32-byte script hash>.
      if (redeem.length === 34 && redeem[0] === 0x00 && redeem[1] === 0x20) {
        const ws = lastWitness(vin);
        if (!ws || !equalBytes(sha256Bytes(ws), redeem.subarray(2))) return null;
        return fromScript(bytesToHex(ws), "p2sh-p2wsh", witnessArgs(vin));
      }
      return fromScript(bytesToHex(redeem), "p2sh", data.slice(0, -1));
    }
    case "p2wsh": {
      const ws = lastWitness(vin);
      if (!ws || !equalBytes(sha256Bytes(ws), program)) return null;
      return fromScript(bytesToHex(ws), "p2wsh", witnessArgs(vin));
    }
    default:
      return null;
  }
}

/**
 * Searches transactions for a verified reveal of `target`'s key(s).
 * Confirmed spends are preferred over unconfirmed ones.
 */
export function findReveal(target: ParsedTarget, txs: IndexerTx[]): RevealEvidence | null {
  let pending: RevealEvidence | null = null;
  for (const tx of txs) {
    if (!tx || typeof tx.txid !== "string" || !/^[0-9a-f]{64}$/.test(tx.txid) || !Array.isArray(tx.vin)) {
      continue;
    }
    for (let i = 0; i < tx.vin.length; i++) {
      const vin = tx.vin[i];
      if (!vin || vin.prevout?.scriptpubkey !== target.scriptPubKey) continue;
      const reveal = extractReveal(target, vin);
      if (!reveal) continue;
      const confirmed = tx.status?.confirmed === true;
      const evidence: RevealEvidence = {
        txid: tx.txid,
        vin: i,
        confirmed,
        blockHeight: confirmed && Number.isSafeInteger(tx.status?.block_height) ? tx.status?.block_height : undefined,
        blockTime: confirmed && Number.isSafeInteger(tx.status?.block_time) ? tx.status?.block_time : undefined,
        kind: reveal.kind,
        publicKeys: reveal.publicKeys,
        threshold: reveal.threshold,
        checksSignature: reveal.checksSignature,
        verified: true,
      };
      if (confirmed) return evidence;
      pending ??= evidence;
    }
  }
  return pending;
}

export const REVEAL_LABEL: Record<RevealKind, string> = {
  p2pkh: "public key in the spending signature script",
  p2wpkh: "public key in the spending witness",
  "p2sh-p2wpkh": "wrapped SegWit: public key in the spending witness",
  "p2sh-multisig": "multisig redeem script",
  "p2sh-p2wsh-multisig": "wrapped SegWit multisig witness script",
  "p2wsh-multisig": "multisig witness script",
  "p2sh-script": "redeem script",
  "p2sh-p2wsh-script": "wrapped SegWit witness script",
  "p2wsh-script": "witness script",
};
