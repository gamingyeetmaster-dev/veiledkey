import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseInput } from "../../src/engine/address.ts";
import { extractReveal, findReveal, type IndexerTx } from "../../src/engine/evidence.ts";
import { keysInScript, parseScript, pushes } from "../../src/engine/script.ts";
import { bytesToHex } from "../../src/engine/bytes.ts";
import type { ParsedTarget } from "../../src/engine/types.ts";

interface Recorded {
  kind: string;
  address: string;
  expectedKeyCount: number;
  asm: string;
  tx: IndexerTx;
}

const recorded = JSON.parse(readFileSync(join(__dirname, "../fixtures/reveals.json"), "utf8")).reveals as Recorded[];

function target(address: string): ParsedTarget {
  const r = parseInput(address);
  if (!r.ok) throw new Error("fixture address did not parse: " + address);
  return r.target;
}

describe("evidence from recorded mainnet spends", () => {
  it("has one recorded spend for each reveal kind", () => {
    expect(recorded.map((r) => r.kind).sort()).toEqual(
      ["p2pkh", "p2sh-multisig", "p2sh-p2wpkh", "p2sh-p2wsh-multisig", "p2wpkh", "p2wsh-multisig"].sort(),
    );
  });

  it.each(recorded)("$kind: reveal is found, verified and matches the indexer's decoding", (rec) => {
    const t = target(rec.address);
    const ev = findReveal(t, [rec.tx]);
    expect(ev).not.toBeNull();
    if (!ev) return;
    expect(ev.kind).toBe(rec.kind);
    expect(ev.verified).toBe(true);
    expect(ev.txid).toBe(rec.tx.txid);
    expect(ev.vin).toBe(0);
    expect(ev.publicKeys.length).toBe(rec.expectedKeyCount);
    // Every key the engine reports must literally appear in the spend data.
    const haystack = JSON.stringify(rec.tx);
    for (const k of ev.publicKeys) expect(haystack).toContain(k);
    if (rec.kind.includes("multisig")) {
      const m = rec.asm.match(/^OP_PUSHNUM_(\d+) /);
      const n = rec.asm.match(/OP_PUSHNUM_(\d+) OP_CHECKMULTISIG$/);
      expect(ev.threshold).toEqual({ m: Number(m?.[1]), n: Number(n?.[1]) });
    }
  });

  it.each(recorded)("$kind: evidence for a different address is rejected", (rec) => {
    // The same spend offered as evidence for the genesis address must not verify.
    const other = target(
      rec.address.startsWith("bc1") ? "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" : "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    );
    expect(findReveal(other, [rec.tx])).toBeNull();
    // Even if the indexer wrongly claims the input spends that address.
    const forged = structuredClone(rec.tx);
    forged.vin[0].prevout = { scriptpubkey: other.scriptPubKey };
    expect(findReveal(other, [forged])).toBeNull();
  });

  it.each(recorded)("$kind: a tampered key or script fails local verification", (rec) => {
    const t = target(rec.address);
    const tampered = structuredClone(rec.tx);
    const vin = tampered.vin[0];
    const flip = (hex: string) => hex.slice(0, -2) + (hex.endsWith("00") ? "01" : "00");
    if (vin.witness && vin.witness.length > 0) {
      vin.witness[vin.witness.length - 1] = flip(vin.witness[vin.witness.length - 1]);
    } else if (vin.scriptsig) {
      vin.scriptsig = flip(vin.scriptsig);
    }
    expect(extractReveal(t, vin)).toBeNull();
  });

  it("prefers a confirmed reveal over an unconfirmed one", () => {
    const rec = recorded.find((r) => r.kind === "p2wpkh") as Recorded;
    const t = target(rec.address);
    const unconfirmed = structuredClone(rec.tx);
    unconfirmed.txid = "a".repeat(64);
    unconfirmed.status = { confirmed: false };
    const ev = findReveal(t, [unconfirmed, rec.tx]);
    expect(ev?.txid).toBe(rec.tx.txid);
    expect(ev?.confirmed).toBe(true);
    const only = findReveal(t, [unconfirmed]);
    expect(only?.confirmed).toBe(false);
    expect(only?.blockHeight).toBeUndefined();
  });

  it("ignores malformed transactions instead of throwing", () => {
    const rec = recorded[0];
    const t = target(rec.address);
    const junk = [
      null,
      {},
      { txid: "zz", vin: [] },
      { txid: "b".repeat(64), vin: [null, { prevout: null }, { prevout: { scriptpubkey: t.scriptPubKey }, scriptsig: "zz", witness: ["nothex"] }] },
    ] as unknown as IndexerTx[];
    expect(findReveal(t, junk)).toBeNull();
  });
});

describe("script reader", () => {
  const G = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
  const G2 = "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";
  const G3 = "02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9";

  it("reads direct pushes and PUSHDATA1/2", () => {
    expect(pushes("0201020103").map(bytesToHex)).toEqual(["0102", "03"]);
    expect(pushes("4c03aabbcc").map(bytesToHex)).toEqual(["aabbcc"]);
    expect(pushes("4d0200aabb").map(bytesToHex)).toEqual(["aabb"]);
  });

  it("flags truncated scripts", () => {
    expect(parseScript("05aabb").malformed).toBe(true);
    expect(parseScript("4c").malformed).toBe(true);
    expect(parseScript("4d01").malformed).toBe(true);
    expect(parseScript("zz").malformed).toBe(true);
  });

  it("recognises standard 2-of-3 multisig", () => {
    const script = "52" + "21" + G + "21" + G2 + "21" + G3 + "53ae";
    expect(keysInScript(script)).toEqual({
      kind: "multisig",
      publicKeys: [G, G2, G3],
      threshold: { m: 2, n: 3 },
      checksSignature: true,
    });
  });

  it("does not call a script multisig when the key count disagrees with n", () => {
    const script = "52" + "21" + G + "21" + G2 + "53ae";
    const r = keysInScript(script);
    expect(r.kind).toBe("script");
    expect(r.publicKeys).toEqual([G, G2]);
  });

  it("does not report 33-byte pushes that are not curve points", () => {
    const notKey = "02" + "f".repeat(64);
    const script = "21" + notKey + "ac";
    expect(keysInScript(script).publicKeys).toEqual([]);
  });

  it("finds keys in non-multisig scripts", () => {
    // <key> OP_CHECKSIGVERIFY <locktime> OP_CHECKLOCKTIMEVERIFY
    const script = "21" + G + "ad" + "03aabbcc" + "b1";
    expect(keysInScript(script)).toEqual({ kind: "script", publicKeys: [G], checksSignature: true });
    // A hash lock checks no signature.
    expect(keysInScript("a914" + "00".repeat(20) + "87").checksSignature).toBe(false);
  });
});
