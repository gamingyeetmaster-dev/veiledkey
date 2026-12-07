/**
 * Shared types for the exposure engine.
 *
 * The engine is pure TypeScript with no DOM or framework dependencies so the
 * same code runs in the browser, in tests and in the command-line runner.
 */

export const METHODOLOGY_VERSION = "1.0.0";

/** Locking-script families the engine can classify. */
export type ScriptType =
  | "p2pk"
  | "p2pkh"
  | "p2sh"
  | "p2wpkh"
  | "p2wsh"
  | "p2tr"
  | "witness_unknown";

/**
 * Deterministic exposure classes. Each maps to exactly one rule in rules.ts.
 *
 * - exposed_script   the public key is part of the locking script itself
 * - exposed_spent    a confirmed spend from this script revealed its key(s)
 * - exposed_pending  an unconfirmed spend has broadcast the key(s)
 * - exposed_linked   the same public key is revealed elsewhere in the assessed set
 * - not_exposed      hashed script with no spend on record
 * - unknown          no rule decides it: an undefined witness program, a revealed
 *                    script with no public key, or a public key with no output on-chain
 */
export type ExposureClass =
  | "exposed_script"
  | "exposed_spent"
  | "exposed_pending"
  | "exposed_linked"
  | "not_exposed"
  | "unknown";

export type RuleId = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7";

export interface ParsedTarget {
  /** The exact string the user supplied, trimmed. */
  input: string;
  /** Canonical display form: the address, or the public key hex for P2PK. */
  display: string;
  inputKind: "address" | "pubkey";
  scriptType: ScriptType;
  /** Hex of the locking script (scriptPubKey). */
  scriptPubKey: string;
  /** SHA-256 of the locking script, the lookup key Esplora-style indexers use. */
  scriptHash: string;
  /** Witness version for SegWit programs. */
  witnessVersion?: number;
  /** Hex of the 20- or 32-byte hash / witness program, when applicable. */
  program?: string;
  /** For pubkey input: the key as supplied (hex). */
  publicKey?: string;
}

export type ParseErrorCode =
  | "empty"
  | "secret_private_key"
  | "secret_extended_private_key"
  | "secret_seed_phrase"
  | "extended_public_key"
  | "ambiguous_hex"
  | "wrong_network"
  | "bad_checksum"
  | "bad_format"
  | "bad_public_key";

export interface ParseError {
  /**
   * What to show for the rejected entry. The original text only when it is
   * recognisably a public address or key; otherwise a placeholder, because an
   * unrecognised entry could be a secret.
   */
  input: string;
  code: ParseErrorCode;
  message: string;
  /** True when the input looked like secret material and must never be sent anywhere. */
  secret: boolean;
  /**
   * Where the entry stood in the pasted text, counting from 1, so an entry
   * that is not shown can still be found and corrected.
   */
  position?: number;
}

export type ParseResult =
  | { ok: true; target: ParsedTarget }
  | { ok: false; error: ParseError };

/**
 * Output statistics for one script. The *_sum fields are cumulative satoshi
 * totals; busy exchange addresses exceed 2^53, so they are held as bigint and
 * only the (small) differences are converted to numbers.
 */
export interface TxoStats {
  funded_txo_count: number;
  funded_txo_sum: bigint;
  spent_txo_count: number;
  spent_txo_sum: bigint;
  tx_count: number;
}

export interface ScriptStats {
  chain: TxoStats;
  mempool: TxoStats;
}

export interface ChainTip {
  height: number;
  hash: string;
}

export type RevealKind =
  | "p2pkh"
  | "p2wpkh"
  | "p2sh-p2wpkh"
  | "p2sh-multisig"
  | "p2sh-p2wsh-multisig"
  | "p2wsh-multisig"
  | "p2sh-script"
  | "p2sh-p2wsh-script"
  | "p2wsh-script";

/** On-chain proof that a spend revealed the script's public key(s). */
export interface RevealEvidence {
  txid: string;
  vin: number;
  confirmed: boolean;
  blockHeight?: number;
  blockTime?: number;
  kind: RevealKind;
  /** Public keys found in the revealed script or witness, hex. */
  publicKeys: string[];
  /** Present for multisig scripts. */
  threshold?: { m: number; n: number };
  /**
   * False only when the revealed script contains no signature-checking opcode,
   * so that no key is involved in spending it. True for every single-key type.
   */
  checksSignature: boolean;
  /**
   * True when the engine re-hashed the revealed key or script and it matched
   * the address. Evidence that fails this check is discarded, never reported.
   */
  verified: true;
}

export interface LinkedExposure {
  /** The public key shared with another assessed script. */
  publicKey: string;
  /** Where that key is revealed. */
  revealedBy: string;
  relation: string;
}

export interface CrossCheck {
  source: string;
  status: "match" | "mismatch" | "unavailable";
  detail?: string;
}

export interface Finding {
  target: ParsedTarget;
  exposure: ExposureClass;
  ruleId: RuleId;
  /** Confirmed balance in satoshis. */
  confirmedSats: number;
  /** Net unconfirmed change in satoshis (can be negative). */
  pendingSats: number;
  /** Confirmed + pending, floored at zero. */
  balanceSats: number;
  /** balanceSats if the key is exposed, otherwise 0. */
  exposedSats: number;
  /** Unspent outputs at this script, counting unconfirmed deposits and spends. */
  utxoCount: number;
  /** Confirmed outputs already spent from this script. */
  spentCount: number;
  pendingSpendCount: number;
  everFunded: boolean;
  evidence?: RevealEvidence;
  /** Why evidence is absent when the class is exposed_spent / exposed_pending. */
  evidenceNote?: string;
  linked?: LinkedExposure;
  crossCheck?: CrossCheck;
  notes: string[];
  source: string;
}

export interface FailedTarget {
  target: ParsedTarget;
  error: string;
}

export interface FeeRates {
  fastest: number;
  hour: number;
  economy: number;
  source: string;
}

export interface RemediationLine {
  display: string;
  scriptType: ScriptType;
  /** Balance behind the exposed key at this script, in satoshis. Lines are ordered by it, largest first. */
  exposedSats: number;
  utxoCount: number;
  /** Estimated virtual size of one sweep transaction, or null when script-dependent. */
  vbytes: number | null;
  note?: string;
}

export interface RemediationPlan {
  lines: RemediationLine[];
  totalVbytes: number;
  /** Lines whose size could not be estimated. */
  unestimated: number;
  feeSats?: { fastest: number; hour: number; economy: number };
  rates?: FeeRates;
}

export interface PortfolioSummary {
  assessed: number;
  failed: number;
  totalSats: number;
  exposedSats: number;
  notExposedSats: number;
  unknownSats: number;
  /** Share of assessed value behind an exposed key, 0–1; null when totalSats is 0. */
  exposedShare: number | null;
  byClass: Record<ExposureClass, { count: number; sats: number }>;
  byScript: Partial<Record<ScriptType, { count: number; sats: number; exposedSats: number }>>;
}

export interface Assessment {
  methodologyVersion: string;
  generatedAt: string;
  tip: ChainTip | null;
  primarySource: string;
  findings: Finding[];
  failed: FailedTarget[];
  rejected: ParseError[];
  summary: PortfolioSummary;
  remediation: RemediationPlan;
}
