/**
 * Remediation estimate: the cost of moving balances that sit behind exposed
 * keys to fresh, never-used P2WPKH addresses.
 *
 * Sizes follow BIP-141 virtual-size accounting with 72-byte signatures and
 * compressed public keys, built from the same components the Bitcoin Optech
 * transaction size calculator lists. They are planning figures, not quotes.
 */
import type { FeeRates, Finding, RemediationLine, RemediationPlan } from "./types.ts";

/** One P2WPKH output: 8-byte value, 1-byte length, 22-byte script. */
const P2WPKH_OUTPUT_VB = 31;
/** Standardness limit: 400,000 weight units. */
const MAX_STANDARD_VB = 100000;

const SIG_PUSH = 73; // 1-byte push + 72-byte DER signature with sighash flag
const OUTPOINT_SEQ = 40; // 36-byte outpoint + 4-byte sequence
const COMPRESSED_KEY_PUSH = 34; // 1-byte push + 33-byte key
const UNCOMPRESSED_KEY_PUSH = 66; // 1-byte push + 65-byte key

function varintSize(n: number): number {
  return n < 253 ? 1 : n <= 0xffff ? 3 : 5;
}

function pushPrefix(len: number): number {
  return len <= 75 ? 1 : len <= 255 ? 2 : 3;
}

/** Bytes a public key occupies when pushed, from its hex encoding. */
function keyPush(hex: string): number {
  return hex.length === 130 ? UNCOMPRESSED_KEY_PUSH : COMPRESSED_KEY_PUSH;
}

/** OP_m, one push per key, OP_n, OP_CHECKMULTISIG. Keys default to compressed when not known. */
function multisigScriptLen(n: number, keys: string[]): number {
  const pushed =
    keys.length === n ? keys.reduce((sum, k) => sum + keyPush(k), 0) : n * COMPRESSED_KEY_PUSH;
  return 1 + pushed + 1 + 1;
}

export interface InputSize {
  /** Virtual bytes of one input. */
  vbytes: number;
  /** True when the input carries witness data, which adds the SegWit marker and flag to the transaction. */
  witness: boolean;
}

/** Size of one input spending this finding's script, or null when the script's shape is not known. */
export function inputSize(f: Finding): InputSize | null {
  switch (f.target.scriptType) {
    case "p2pkh": {
      // 40 + 1 + (73 + key push). The key is uncompressed (or hybrid) for some old addresses.
      const key = f.evidence?.publicKeys[0];
      const longKey =
        (key !== undefined && key.length === 130) ||
        f.linked?.relation === "P2PKH, uncompressed key" ||
        f.linked?.relation === "P2PKH, hybrid key";
      return { vbytes: OUTPOINT_SEQ + 1 + SIG_PUSH + (longKey ? UNCOMPRESSED_KEY_PUSH : COMPRESSED_KEY_PUSH), witness: false };
    }
    case "p2pk":
      return { vbytes: OUTPOINT_SEQ + 1 + SIG_PUSH, witness: false }; // the key is in the output being spent
    case "p2wpkh":
      return { vbytes: 68, witness: true }; // 41 + (1 + 73 + 34) / 4
    case "p2tr":
      return { vbytes: 57.5, witness: true }; // 41 + (1 + 1 + 64) / 4, key-path spend
    case "p2sh":
    case "p2wsh": {
      const ev = f.evidence;
      // 40 + 1 + 23 + 108 / 4. Known from a spend, or from the key that links this address.
      if (ev?.kind === "p2sh-p2wpkh" || (!ev && f.linked?.relation === "P2SH-wrapped P2WPKH")) {
        return { vbytes: 91, witness: true };
      }
      if (!ev || !ev.threshold) return null;
      const { m, n } = ev.threshold;
      const scriptLen = multisigScriptLen(n, ev.publicKeys);
      // Witness: item count, empty dummy, m signatures, script with its length prefix.
      const witness = 1 + 1 + m * SIG_PUSH + varintSize(scriptLen) + scriptLen;
      if (ev.kind === "p2wsh-multisig") return { vbytes: OUTPOINT_SEQ + 1 + witness / 4, witness: true };
      if (ev.kind === "p2sh-p2wsh-multisig") return { vbytes: OUTPOINT_SEQ + 1 + 35 + witness / 4, witness: true };
      if (ev.kind === "p2sh-multisig") {
        const scriptSig = 1 + m * SIG_PUSH + pushPrefix(scriptLen) + scriptLen;
        return { vbytes: OUTPOINT_SEQ + varintSize(scriptSig) + scriptSig, witness: false };
      }
      return null;
    }
    default:
      return null;
  }
}

/** Virtual bytes of one input, or null when the script's shape is not known. */
export function inputVbytes(f: Finding): number | null {
  return inputSize(f)?.vbytes ?? null;
}

export interface SweepSize {
  vbytes: number;
  transactions: number;
}

/**
 * Everything in a transaction that is not an input: version (4), input count,
 * output count (1), locktime (4), one P2WPKH output, and half a virtual byte
 * for the SegWit marker and flag when any input carries a witness.
 */
function fixedVbytes(inputs: number, witness: boolean): number {
  return 4 + varintSize(inputs) + 1 + 4 + (witness ? 0.5 : 0) + P2WPKH_OUTPUT_VB;
}

/** Size of sweeping `utxos` inputs of `inputVb` each into one output per transaction. */
export function sweepSize(utxos: number, inputVb: number, witness = false): SweepSize {
  if (utxos <= 0) return { vbytes: 0, transactions: 0 };
  // A transaction this large has more than 252 inputs, so its input count takes three bytes.
  const maxInputs = Math.max(1, Math.floor((MAX_STANDARD_VB - fixedVbytes(253, witness)) / inputVb));
  const transactions = Math.ceil(utxos / maxInputs);
  const lastInputs = utxos - (transactions - 1) * maxInputs;
  const one = (inputs: number) => Math.ceil(inputs * inputVb + fixedVbytes(inputs, witness));
  return { vbytes: (transactions - 1) * one(maxInputs) + one(lastInputs), transactions };
}

export function planRemediation(findings: Finding[], rates?: FeeRates): RemediationPlan {
  const lines: RemediationLine[] = [];
  let totalVbytes = 0;
  let unestimated = 0;

  // Largest exposed balance first: the order in which moving funds matters most.
  const ordered = findings
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.exposedSats > 0 && f.utxoCount > 0)
    .sort((a, b) => b.f.exposedSats - a.f.exposedSats || a.i - b.i);

  for (const { f } of ordered) {
    const size = inputSize(f);
    if (size === null) {
      unestimated += 1;
      lines.push({
        display: f.target.display,
        scriptType: f.target.scriptType,
        exposedSats: f.exposedSats,
        utxoCount: f.utxoCount,
        vbytes: null,
        note: "Input size depends on the script. Locate the revealing transaction to estimate it.",
      });
      continue;
    }
    const sweep = sweepSize(f.utxoCount, size.vbytes, size.witness);
    totalVbytes += sweep.vbytes;
    const notes: string[] = [];
    if (sweep.transactions > 1) notes.push(`Needs ${sweep.transactions} transactions to stay within standard size limits.`);
    if (rates && Math.ceil(sweep.vbytes * rates.economy) >= f.exposedSats) {
      notes.push("At current fee rates the sweep would cost at least as much as the balance.");
    }
    lines.push({
      display: f.target.display,
      scriptType: f.target.scriptType,
      exposedSats: f.exposedSats,
      utxoCount: f.utxoCount,
      vbytes: sweep.vbytes,
      note: notes.join(" ") || undefined,
    });
  }

  const plan: RemediationPlan = { lines, totalVbytes, unestimated };
  if (rates && totalVbytes > 0) {
    plan.rates = rates;
    plan.feeSats = {
      fastest: Math.ceil(totalVbytes * rates.fastest),
      hour: Math.ceil(totalVbytes * rates.hour),
      economy: Math.ceil(totalVbytes * rates.economy),
    };
  }
  return plan;
}

export const REMEDIATION_CAVEATS: string[] = [
  "Moving coins to a fresh hashed address removes long-exposure (at-rest) risk only. Bitcoin has no activated post-quantum signature scheme; BIP-360 is a draft.",
  "The sweep itself publishes the key while the transaction waits in the mempool. That short-exposure window cannot be avoided with current consensus rules.",
  "Send to an address that has never been used and never spend from it partially. Do not move funds to a Taproot (bc1p) address if the goal is to hide the key.",
  "Combining many outputs in one transaction links the addresses publicly. Weigh that against the fee saving.",
  "Estimates assume one sweep per address into a single P2WPKH output and 72-byte signatures. Key sizes are taken from the revealing transaction where one was found, and assumed compressed otherwise.",
];
