/**
 * A small, defensive Bitcoin Script reader.
 *
 * It only tokenises scripts and recognises standard multisig; it never
 * executes anything. Malformed or truncated scripts yield `malformed: true`
 * with whatever was readable.
 */
import { hexToBytes, isHex, bytesToHex } from "./bytes.ts";
import { isValidPublicKey } from "./secp256k1.ts";

export interface ScriptOp {
  opcode: number;
  /** Present for data pushes. */
  data?: Uint8Array;
}

export interface ParsedScript {
  ops: ScriptOp[];
  malformed: boolean;
}

const OP_0 = 0x00;
const OP_PUSHDATA1 = 0x4c;
const OP_PUSHDATA2 = 0x4d;
const OP_PUSHDATA4 = 0x4e;
const OP_1 = 0x51;
const OP_16 = 0x60;
const OP_2DROP = 0x6d;
const OP_DROP = 0x75;
const OP_DUP = 0x76;
const OP_EQUALVERIFY = 0x88;
const OP_SHA256 = 0xa8;
const OP_HASH160 = 0xa9;
const OP_CHECKSIG = 0xac;
const OP_CHECKSIGVERIFY = 0xad;
const OP_CHECKMULTISIG = 0xae;
const OP_CHECKMULTISIGVERIFY = 0xaf;

export function parseScript(hex: string): ParsedScript {
  if (!isHex(hex)) return { ops: [], malformed: true };
  const b = hexToBytes(hex);
  const ops: ScriptOp[] = [];
  let i = 0;
  while (i < b.length) {
    const opcode = b[i++];
    let len = -1;
    if (opcode >= 0x01 && opcode <= 0x4b) {
      len = opcode;
    } else if (opcode === OP_PUSHDATA1) {
      if (i + 1 > b.length) return { ops, malformed: true };
      len = b[i];
      i += 1;
    } else if (opcode === OP_PUSHDATA2) {
      if (i + 2 > b.length) return { ops, malformed: true };
      len = b[i] | (b[i + 1] << 8);
      i += 2;
    } else if (opcode === OP_PUSHDATA4) {
      if (i + 4 > b.length) return { ops, malformed: true };
      len = b[i] + b[i + 1] * 0x100 + b[i + 2] * 0x10000 + b[i + 3] * 0x1000000;
      i += 4;
    }
    if (opcode === OP_0) {
      // OP_0 pushes an empty byte string. BIP-16 treats the last item a
      // scriptSig pushes as the redeem script, and that item can be empty.
      ops.push({ opcode, data: new Uint8Array(0) });
    } else if (len >= 0) {
      if (i + len > b.length) return { ops, malformed: true };
      ops.push({ opcode, data: b.subarray(i, i + len) });
      i += len;
    } else {
      ops.push({ opcode });
    }
  }
  return { ops, malformed: false };
}

/** Data pushes of a script, in order. OP_0 counts as an empty push. */
export function pushes(hex: string): Uint8Array[] {
  return parseScript(hex)
    .ops.filter((o) => o.data !== undefined)
    .map((o) => o.data as Uint8Array);
}

/** True for a compressed, uncompressed or hybrid SEC encoding of a point on the curve. */
export function looksLikeKey(data: Uint8Array): boolean {
  const okShape =
    (data.length === 33 && (data[0] === 0x02 || data[0] === 0x03)) ||
    (data.length === 65 && (data[0] === 0x04 || data[0] === 0x06 || data[0] === 0x07));
  return okShape && isValidPublicKey(bytesToHex(data));
}

export interface ScriptKeys {
  kind: "multisig" | "script";
  publicKeys: string[];
  threshold?: { m: number; n: number };
  /** True when the script contains a signature-checking opcode, so spending it involves a key. */
  checksSignature: boolean;
}

/**
 * Extracts public keys from a redeem script or witness script.
 *
 * Standard bare multisig (`OP_m <key>... OP_n OP_CHECKMULTISIG`) is recognised
 * exactly. For any other script that contains a signature-checking opcode,
 * every push that is a valid curve point in SEC encoding is reported as a key
 * the script reveals, unless the script drops it straight away (a push
 * followed by OP_DROP, or one of the two before OP_2DROP, is a label, not a
 * key the script checks). A script with
 * no signature check uses no key, so a key-shaped push in it is data and is
 * not reported.
 */
export function keysInScript(hex: string): ScriptKeys {
  const { ops, malformed } = parseScript(hex);
  if (!malformed && ops.length >= 4) {
    const first = ops[0].opcode;
    const last = ops[ops.length - 1].opcode;
    const nOp = ops[ops.length - 2].opcode;
    const keyOps = ops.slice(1, ops.length - 2);
    if (
      last === OP_CHECKMULTISIG &&
      first >= OP_1 &&
      first <= OP_16 &&
      nOp >= OP_1 &&
      nOp <= OP_16 &&
      ops[0].data === undefined &&
      ops[ops.length - 2].data === undefined
    ) {
      const m = first - OP_1 + 1;
      const n = nOp - OP_1 + 1;
      if (keyOps.length === n && m <= n && keyOps.every((o) => o.data && looksLikeKey(o.data))) {
        return {
          kind: "multisig",
          publicKeys: keyOps.map((o) => bytesToHex(o.data as Uint8Array)),
          threshold: { m, n },
          checksSignature: true,
        };
      }
    }
  }
  const checksSignature = ops.some(
    (o) =>
      o.data === undefined &&
      (o.opcode === OP_CHECKSIG ||
        o.opcode === OP_CHECKSIGVERIFY ||
        o.opcode === OP_CHECKMULTISIG ||
        o.opcode === OP_CHECKMULTISIGVERIFY),
  );
  if (!checksSignature) return { kind: "script", publicKeys: [], checksSignature: false };
  // A push the script drops straight away: the one before OP_DROP, the two before OP_2DROP.
  const dropped = new Set<number>();
  ops.forEach((o, i) => {
    if (o.data !== undefined) return;
    const count = o.opcode === OP_DROP ? 1 : o.opcode === OP_2DROP ? 2 : 0;
    for (let back = 1; back <= count; back++) {
      if (ops[i - back]?.data === undefined) break;
      dropped.add(i - back);
    }
  });
  const keys = ops
    .filter((o, i) => o.data && looksLikeKey(o.data) && !dropped.has(i))
    .map((o) => bytesToHex(o.data as Uint8Array));
  return { kind: "script", publicKeys: [...new Set(keys)], checksSignature: true };
}

/**
 * Pushes that can commit to a public key supplied at spend time: 20 bytes for
 * a HASH160 of the key, 32 bytes for a SHA-256 of it.
 */
/**
 * Hashes of keys that a script takes from the spending input and then checks a
 * signature against. Only the pay-to-key-hash pattern counts:
 *
 *   OP_DUP OP_HASH160 <20 bytes> OP_EQUALVERIFY OP_CHECKSIG (or OP_CHECKSIGVERIFY)
 *   OP_DUP OP_SHA256  <32 bytes> OP_EQUALVERIFY OP_CHECKSIG (or OP_CHECKSIGVERIFY)
 *
 * There the item whose hash is compared is the same item the signature check
 * then uses as the public key. A hash compared in any other way (a hash lock,
 * say) may be the hash of a secret value, not of a key, and is not returned.
 */
export function keyCommitmentsInScript(hex: string): { hash160: Uint8Array[]; sha256: Uint8Array[] } {
  const { ops } = parseScript(hex);
  const hash160: Uint8Array[] = [];
  const sha256: Uint8Array[] = [];
  const plain = (i: number, opcode: number) => ops[i].data === undefined && ops[i].opcode === opcode;
  for (let i = 0; i + 4 < ops.length; i++) {
    const hash = ops[i + 2].data;
    if (!plain(i, OP_DUP) || hash === undefined || !plain(i + 3, OP_EQUALVERIFY)) continue;
    if (!plain(i + 4, OP_CHECKSIG) && !plain(i + 4, OP_CHECKSIGVERIFY)) continue;
    if (plain(i + 1, OP_HASH160) && hash.length === 20) hash160.push(hash);
    if (plain(i + 1, OP_SHA256) && hash.length === 32) sha256.push(hash);
  }
  return { hash160, sha256 };
}
