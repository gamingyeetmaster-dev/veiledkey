/**
 * Input parsing: Bitcoin mainnet addresses and raw public keys.
 *
 * References
 * - Base58Check, P2PKH (0x00) and P2SH (0x05) versions: BIP-13 and the Bitcoin developer reference.
 * - Bech32 and SegWit v0 programs: BIP-173 and BIP-141.
 * - Bech32m for witness versions 1 and above: BIP-350.
 * - Taproot outputs (witness v1, 32-byte program): BIP-341.
 *
 * Everything here runs locally. Inputs that look like secret material are
 * rejected before any network request is built (see secrets.ts), and an entry
 * the engine does not recognise is never repeated back.
 */
export { looksLikeSeedPhrase } from "./secrets.ts";
import { bech32, bech32m, createBase58check } from "@scure/base";
import {
  bytesToHex,
  concatBytes,
  hash160,
  hexToBytes,
  isHex,
  sha256Bytes,
} from "./bytes.ts";
import { parsePublicKey } from "./secp256k1.ts";
import { findSecret, SECRET_MESSAGE, type SecretHit, type SecretScanOptions } from "./secrets.ts";
import type {
  ParseError,
  ParseErrorCode,
  ParseResult,
  ParsedTarget,
  ScriptType,
} from "./types.ts";

const b58c = createBase58check(sha256Bytes);

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** Version bytes of BIP-32 / SLIP-132 extended keys. */
const EXTENDED_PRIVATE = new Set([
  "0488ade4", // xprv
  "049d7878", // yprv
  "04b2430c", // zprv
  "0295b005", // Yprv
  "02aa7a99", // Zprv
  "04358394", // tprv
  "044a4e28", // uprv
  "045f18bc", // vprv
  "024285b5", // Uprv
  "02575048", // Vprv
]);
const EXTENDED_PUBLIC = new Set([
  "0488b21e", // xpub
  "049d7cb2", // ypub
  "04b24746", // zpub
  "0295b43f", // Ypub
  "02aa7ed3", // Zpub
  "043587cf", // tpub
  "044a5262", // upub
  "045f1cf6", // vpub
  "024289ef", // Upub
  "02575483", // Vpub
]);

/**
 * How a rejected entry is shown back.
 * - echo:   the text passed an address checksum, so it is a well-formed public
 *           address (for another network, say) and can be repeated
 * - hide:   anything else, including a string that only looks like an address
 *           but fails its checksum; only its length is reported, because a
 *           piece of a line-wrapped private key looks exactly like that
 * - secret: it looks like secret material and is withheld entirely
 */
type Show = "echo" | "hide" | "secret";

function fail(input: string, code: ParseErrorCode, message: string, show: Show = "hide"): ParseResult {
  // An entry the engine does not recognise is never reproduced in results or
  // reports: it could be a secret in a form the detector does not know.
  const shown =
    show === "echo" ? input : show === "secret" ? "[withheld]" : `[${input.length}-character entry not shown]`;
  const error: ParseError = { input: shown, code, message, secret: show === "secret" };
  return { ok: false, error };
}

function failSecret(input: string): ParseResult | null {
  const hit = findSecret(input, { addressField: true });
  return hit ? fail(input, hit.code, hit.message, "secret") : null;
}

function scriptFor(type: ScriptType, program: Uint8Array, witnessVersion?: number): Uint8Array {
  switch (type) {
    case "p2pkh":
      // OP_DUP OP_HASH160 <20> OP_EQUALVERIFY OP_CHECKSIG
      return concatBytes(Uint8Array.of(0x76, 0xa9, 0x14), program, Uint8Array.of(0x88, 0xac));
    case "p2sh":
      // OP_HASH160 <20> OP_EQUAL
      return concatBytes(Uint8Array.of(0xa9, 0x14), program, Uint8Array.of(0x87));
    case "p2pk":
      // <pubkey> OP_CHECKSIG
      return concatBytes(Uint8Array.of(program.length), program, Uint8Array.of(0xac));
    default: {
      // Witness program: OP_n <program>. OP_0 is 0x00, OP_1..OP_16 are 0x51..0x60.
      const v = witnessVersion ?? 0;
      const op = v === 0 ? 0x00 : 0x50 + v;
      return concatBytes(Uint8Array.of(op, program.length), program);
    }
  }
}

function makeTarget(
  input: string,
  display: string,
  inputKind: "address" | "pubkey",
  scriptType: ScriptType,
  program: Uint8Array,
  extra: Partial<ParsedTarget> = {},
): ParsedTarget {
  const script = scriptFor(scriptType, program, extra.witnessVersion);
  return {
    input,
    display,
    inputKind,
    scriptType,
    scriptPubKey: bytesToHex(script),
    scriptHash: bytesToHex(sha256Bytes(script)),
    program: bytesToHex(program),
    ...extra,
  };
}

function tryBase58(input: string): ParseResult | null {
  if (!BASE58_RE.test(input)) return null;
  let payload: Uint8Array;
  try {
    payload = b58c.decode(input);
  } catch {
    // Valid alphabet but the checksum did not verify. It is never repeated
    // back: a fragment of a private key that was wrapped onto a second line
    // has the length and first character of an address about 1 time in 30.
    if (input.length >= 26 && input.length <= 35 && /^[13]/.test(input)) {
      return fail(input, "bad_checksum", "Checksum does not match. Check the address for a typo.");
    }
    return null;
  }
  const version = payload[0];
  const body = payload.subarray(1);

  // WIF private keys: version 0x80 (mainnet) or 0xef (testnet), 32 bytes, optional 0x01 suffix.
  if ((version === 0x80 || version === 0xef) && (body.length === 32 || body.length === 33)) {
    return fail(input, "secret_private_key", SECRET_MESSAGE.secret_private_key, "secret");
  }

  if (payload.length === 78) {
    const ver = bytesToHex(payload.subarray(0, 4));
    // In a BIP-32 serialisation, byte 45 is 0x00 for a private key and 0x02 or
    // 0x03 for a public key. That settles it for version bytes not listed above.
    const isPublic = EXTENDED_PUBLIC.has(ver) || (!EXTENDED_PRIVATE.has(ver) && (payload[45] === 0x02 || payload[45] === 0x03));
    if (isPublic) {
      return {
        ok: false,
        error: {
          input: "[extended public key not shown]",
          code: "extended_public_key",
          message:
            "Extended public keys (xpub, ypub, zpub) are not accepted. An xpub reveals the public keys of every address in the wallet, so sharing one is itself a form of exposure. Paste the individual addresses instead.",
          secret: false,
        },
      };
    }
    if (EXTENDED_PRIVATE.has(ver) || payload[45] === 0x00) {
      return fail(input, "secret_extended_private_key", SECRET_MESSAGE.secret_extended_private_key, "secret");
    }
  }

  if (body.length === 20) {
    if (version === 0x00) return { ok: true, target: makeTarget(input, input, "address", "p2pkh", body) };
    if (version === 0x05) return { ok: true, target: makeTarget(input, input, "address", "p2sh", body) };
    if (version === 0x6f || version === 0xc4) {
      return fail(input, "wrong_network", "This is a testnet address. Only Bitcoin mainnet is supported.", "echo");
    }
    return fail(input, "wrong_network", "This Base58 address does not use a Bitcoin mainnet version byte.", "echo");
  }
  return fail(input, "bad_format", "Not a recognised Bitcoin address.");
}

function tryBech32(input: string): ParseResult | null {
  const lower = input.toLowerCase();
  const upper = input.toUpperCase();
  if (!/^(bc|tb|bcrt)1/.test(lower)) return null;
  // BIP-173: mixed-case strings are invalid.
  if (input !== lower && input !== upper) {
    return fail(input, "bad_format", "Bech32 addresses must be all lower case or all upper case.");
  }

  let decoded: { prefix: string; words: number[] } | null = null;
  let encoding: "bech32" | "bech32m" | null = null;
  try {
    decoded = bech32.decode(lower as `${string}1${string}`, 90);
    encoding = "bech32";
  } catch {
    try {
      decoded = bech32m.decode(lower as `${string}1${string}`, 90);
      encoding = "bech32m";
    } catch {
      return fail(input, "bad_checksum", "Checksum does not match. Check the address for a typo.");
    }
  }
  // From here on the checksum has verified, so the text is a well-formed
  // address of some kind and can be repeated back in an error.
  const show: Show = "echo";
  if (!lower.startsWith("bc1")) {
    return fail(input, "wrong_network", "This is a testnet, signet or regtest address. Only Bitcoin mainnet is supported.", show);
  }
  // BIP-173: the human-readable part of a mainnet address is exactly "bc".
  // The separator is the last "1" in the string, so "bc1x1..." has the part "bc1x".
  if (decoded.prefix !== "bc") {
    return fail(input, "bad_format", 'Not a Bitcoin mainnet SegWit address: the part before the last "1" must be "bc".', show);
  }
  if (decoded.words.length < 1) {
    return fail(input, "bad_format", "Not a valid SegWit address.", show);
  }
  const version = decoded.words[0];
  let program: Uint8Array;
  try {
    // fromWords rejects non-zero padding and over-long padding as BIP-173 requires.
    program = bech32.fromWords(decoded.words.slice(1));
  } catch {
    return fail(input, "bad_format", "Not a valid SegWit address (invalid padding).", show);
  }
  if (version > 16) return fail(input, "bad_format", "Invalid witness version.", show);
  if (program.length < 2 || program.length > 40) {
    return fail(input, "bad_format", "Invalid witness program length.", show);
  }
  // BIP-350: version 0 must use Bech32, versions 1+ must use Bech32m.
  if (version === 0 && encoding !== "bech32") {
    return fail(input, "bad_checksum", "Witness version 0 addresses must use Bech32, not Bech32m.", show);
  }
  if (version !== 0 && encoding !== "bech32m") {
    return fail(input, "bad_checksum", "Witness version 1 and above must use Bech32m (BIP-350).", show);
  }
  if (version === 0) {
    if (program.length === 20) {
      return { ok: true, target: makeTarget(input, lower, "address", "p2wpkh", program, { witnessVersion: 0 }) };
    }
    if (program.length === 32) {
      return { ok: true, target: makeTarget(input, lower, "address", "p2wsh", program, { witnessVersion: 0 }) };
    }
    return fail(input, "bad_format", "Witness version 0 programs must be 20 or 32 bytes (BIP-141).", show);
  }
  if (version === 1 && program.length === 32) {
    return { ok: true, target: makeTarget(input, lower, "address", "p2tr", program, { witnessVersion: 1 }) };
  }
  return {
    ok: true,
    target: makeTarget(input, lower, "address", "witness_unknown", program, { witnessVersion: version }),
  };
}

function tryHex(raw: string): ParseResult | null {
  // A public key is sometimes written with a leading 0x.
  const input = raw.replace(/^0x/i, "");
  if (!isHex(input) || input.length === 0) return null;
  if (input.length === 64) {
    return fail(input, "ambiguous_hex", SECRET_MESSAGE.ambiguous_hex, "secret");
  }
  if (input.length === 66 || input.length === 130) {
    const key = parsePublicKey(input);
    if (!key) {
      // Not repeated back: hex that is not a point on the curve is not known to be public.
      return fail(
        input,
        "bad_public_key",
        "This is not a valid secp256k1 public key (the point is not on the curve or the prefix is wrong).",
      );
    }
    const hex = input.toLowerCase();
    const bytes = hexToBytes(hex);
    return {
      ok: true,
      target: makeTarget(input, hex, "pubkey", "p2pk", bytes, { publicKey: hex, program: undefined }),
    };
  }
  // Other lengths fall through: a Base58 address can, in principle, consist only of hex characters.
  return null;
}

/** Parses one candidate string into a classified target, or a precise rejection. */
export function parseInput(raw: string): ParseResult {
  const input = raw.trim();
  if (!input) return fail(input, "empty", "Nothing to check.");
  // Secret shapes are checked first, on the raw text, before anything else looks at it.
  const secret = failSecret(input);
  if (secret) return secret;
  if (/\s/.test(input)) return fail(input, "bad_format", "Not a recognised Bitcoin address.");
  // Hex before Bech32: a hex string can begin with "bc1".
  return (
    tryHex(input) ??
    tryBech32(input) ??
    tryBase58(input) ??
    fail(input, "bad_format", "Not a recognised Bitcoin address or public key.")
  );
}

export interface SplitResult {
  /** Unique candidate strings in first-seen order. */
  candidates: string[];
  /** For each candidate, its place among all entries in the text, counting from 1. */
  positions: number[];
  duplicates: number;
  /**
   * Secret-shaped material found anywhere in the text. When it is a private
   * key, extended private key or seed phrase, no candidates are returned.
   */
  secret: SecretHit | null;
  seedPhraseDetected: boolean;
}

/** Splits pasted text (newlines, commas, semicolons, spaces, CSV cells) into candidates. */
export function splitInput(text: string, scan: Pick<SecretScanOptions, "wordlists"> = {}): SplitResult {
  const secret = findSecret(text, { ...scan, addressField: true });
  if (secret && secret.code !== "ambiguous_hex") {
    return { candidates: [], positions: [], duplicates: 0, secret, seedPhraseDetected: secret.code === "secret_seed_phrase" };
  }
  const seen = new Set<string>();
  const candidates: string[] = [];
  const positions: number[] = [];
  let entries = 0;
  let duplicates = 0;
  for (const token of text.split(/[\s,;"'|]+/)) {
    const t = token
      .trim()
      // A BIP-21 payment link carries the address between "bitcoin:" and "?".
      .replace(/^bitcoin:/i, "")
      .replace(/\?.*$/, "")
      // Brackets and sentence punctuation around an address are not part of it.
      .replace(/^[([{<]+/, "")
      .replace(/[)\]}>.:]+$/, "");
    if (!t) continue;
    entries += 1;
    // Bech32 is case-insensitive; Base58 is not.
    const key = /^(bc|tb|bcrt)1/i.test(t) ? t.toLowerCase() : t;
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    candidates.push(t);
    positions.push(entries);
  }
  return { candidates, positions, duplicates, secret, seedPhraseDetected: false };
}

function p2pkhAddress(h: Uint8Array): string {
  return b58c.encode(concatBytes(Uint8Array.of(0x00), h));
}
function p2shAddress(h: Uint8Array): string {
  return b58c.encode(concatBytes(Uint8Array.of(0x05), h));
}
function p2wpkhAddress(h: Uint8Array): string {
  return bech32.encode("bc", [0, ...bech32.toWords(h)]);
}

export interface SiblingScript {
  relation: string;
  target: ParsedTarget;
}

/**
 * Every single-key locking script that the same private key controls.
 *
 * One key can sit behind several different addresses: P2PK and P2PKH for the
 * compressed, uncompressed and (rare) hybrid encodings, plus P2WPKH and
 * P2SH-wrapped P2WPKH for the compressed encoding. Once the key is public
 * through any one of them, all of them are exposed. Taproot outputs are
 * omitted because they commit to a tweaked key.
 */
export function siblingScripts(publicKeyHex: string): SiblingScript[] {
  const key = parsePublicKey(publicKeyHex);
  if (!key) return [];
  const comp = hexToBytes(key.compressed);
  const uncomp = hexToBytes(key.uncompressed);
  const hybrid = hexToBytes(key.hybrid);
  const hComp = hash160(comp);
  const hUncomp = hash160(uncomp);
  const out: SiblingScript[] = [];
  const add = (relation: string, r: ParseResult) => {
    if (r.ok) out.push({ relation, target: r.target });
  };
  add("P2PK, compressed key", parseInput(key.compressed));
  add("P2PK, uncompressed key", parseInput(key.uncompressed));
  add("P2PKH, compressed key", parseInput(p2pkhAddress(hComp)));
  add("P2PKH, uncompressed key", parseInput(p2pkhAddress(hUncomp)));
  add("P2PK, hybrid key", parseInput(key.hybrid));
  add("P2PKH, hybrid key", parseInput(p2pkhAddress(hash160(hybrid))));
  add("P2WPKH", parseInput(p2wpkhAddress(hComp)));
  const redeem = concatBytes(Uint8Array.of(0x00, 0x14), hComp);
  add("P2SH-wrapped P2WPKH", parseInput(p2shAddress(hash160(redeem))));
  return out;
}

export const SCRIPT_LABEL: Record<ScriptType, string> = {
  p2pk: "P2PK",
  p2pkh: "P2PKH",
  p2sh: "P2SH",
  p2wpkh: "P2WPKH",
  p2wsh: "P2WSH",
  p2tr: "P2TR (Taproot)",
  witness_unknown: "Unknown witness program",
};

export const SCRIPT_LONG: Record<ScriptType, string> = {
  p2pk: "Pay to public key",
  p2pkh: "Pay to public key hash",
  p2sh: "Pay to script hash",
  p2wpkh: "Pay to witness public key hash",
  p2wsh: "Pay to witness script hash",
  p2tr: "Pay to Taproot",
  witness_unknown: "Future SegWit version",
};
