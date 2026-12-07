/**
 * Minimal secp256k1 public-key validation.
 *
 * Only what the engine needs: checking that a serialized public key is a real
 * point on the curve, and converting between compressed and uncompressed
 * encodings. No private-key operations exist anywhere in this codebase.
 *
 * Curve: y^2 = x^3 + 7 over F_p, p = 2^256 - 2^32 - 977 (SEC 2, section 2.4.1).
 */
import { bytesToHex, hexToBytes, isHex } from "./bytes.ts";

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;

function mod(a: bigint): bigint {
  const r = a % P;
  return r >= 0n ? r : r + P;
}

function powMod(base: bigint, exp: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = mod(result * b);
    b = mod(b * b);
    e >>= 1n;
  }
  return result;
}

function toBig(bytes: Uint8Array): bigint {
  return BigInt("0x" + (bytesToHex(bytes) || "0"));
}

function to32(n: bigint): Uint8Array {
  return hexToBytes(n.toString(16).padStart(64, "0"));
}

/** Returns y for a given x with the requested parity, or null if x is not on the curve. */
function liftX(x: bigint, odd: boolean): bigint | null {
  if (x >= P) return null;
  const rhs = mod(x * x * x + 7n);
  // p ≡ 3 (mod 4), so a square root, if one exists, is rhs^((p+1)/4).
  const y = powMod(rhs, (P + 1n) / 4n);
  if (mod(y * y) !== rhs) return null;
  const isOdd = (y & 1n) === 1n;
  return isOdd === odd ? y : P - y;
}

export interface PublicKeyInfo {
  compressed: string;
  uncompressed: string;
  /** The 65-byte hybrid encoding (0x06 for even y, 0x07 for odd y). */
  hybrid: string;
  /** Which encoding was supplied. */
  encoding: "compressed" | "uncompressed" | "hybrid";
  wasCompressed: boolean;
}

/**
 * Parses a SEC-encoded public key: 33-byte compressed (0x02/0x03), 65-byte
 * uncompressed (0x04) or 65-byte hybrid (0x06/0x07). Hybrid keys are rare but
 * valid in pre-SegWit scripts, so a spend can reveal one. Returns null when
 * the encoding is wrong or the point is not on the curve.
 */
export function parsePublicKey(hex: string): PublicKeyInfo | null {
  if (!isHex(hex)) return null;
  const bytes = hexToBytes(hex);
  if (bytes.length === 33 && (bytes[0] === 0x02 || bytes[0] === 0x03)) {
    const x = toBig(bytes.subarray(1));
    const y = liftX(x, bytes[0] === 0x03);
    if (y === null) return null;
    const xy = bytesToHex(to32(x)) + bytesToHex(to32(y));
    return {
      compressed: bytesToHex(bytes),
      uncompressed: "04" + xy,
      hybrid: ((y & 1n) === 1n ? "07" : "06") + xy,
      encoding: "compressed",
      wasCompressed: true,
    };
  }
  if (bytes.length === 65 && (bytes[0] === 0x04 || bytes[0] === 0x06 || bytes[0] === 0x07)) {
    const x = toBig(bytes.subarray(1, 33));
    const y = toBig(bytes.subarray(33));
    if (x >= P || y >= P) return null;
    if (mod(y * y) !== mod(x * x * x + 7n)) return null;
    const odd = (y & 1n) === 1n;
    // A hybrid prefix must agree with the parity of y.
    if (bytes[0] === 0x06 && odd) return null;
    if (bytes[0] === 0x07 && !odd) return null;
    const xy = bytesToHex(bytes.subarray(1));
    return {
      compressed: (odd ? "03" : "02") + bytesToHex(to32(x)),
      uncompressed: "04" + xy,
      hybrid: (odd ? "07" : "06") + xy,
      encoding: bytes[0] === 0x04 ? "uncompressed" : "hybrid",
      wasCompressed: false,
    };
  }
  return null;
}

/**
 * True when a 32-byte value is the x-coordinate of a point on the curve.
 * BIP-341 requires this of a Taproot output key; an output whose program
 * fails the check cannot be spent.
 */
export function isValidXOnly(hex: string): boolean {
  if (!isHex(hex) || hex.length !== 64) return false;
  return liftX(toBig(hexToBytes(hex)), false) !== null;
}

export function isValidPublicKey(hex: string): boolean {
  return parsePublicKey(hex) !== null;
}
