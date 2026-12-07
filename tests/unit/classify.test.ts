import { describe, expect, it } from "vitest";
import { parseInput } from "../../src/engine/address.ts";
import { classify } from "../../src/engine/classify.ts";
import { inputVbytes, planRemediation, sweepSize } from "../../src/engine/remediation.ts";
import { RULES, isExposed } from "../../src/engine/rules.ts";
import { CITATIONS } from "../../src/engine/citations.ts";
import type { Finding, ParsedTarget, RevealEvidence, ScriptStats, TxoStats } from "../../src/engine/types.ts";

const ADDR = {
  p2pkh: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
  p2sh: "34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo",
  p2wpkh: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  p2wsh: "bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3",
  p2tr: "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0",
  p2pk: "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  future: "bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs",
} as const;

function t(input: string): ParsedTarget {
  const r = parseInput(input);
  if (!r.ok) throw new Error("bad test input " + input);
  return r.target;
}

type Loose = Partial<Record<keyof TxoStats, number>>;
function txo(o: Loose): TxoStats {
  return {
    funded_txo_count: o.funded_txo_count ?? 0,
    funded_txo_sum: BigInt(o.funded_txo_sum ?? 0),
    spent_txo_count: o.spent_txo_count ?? 0,
    spent_txo_sum: BigInt(o.spent_txo_sum ?? 0),
    tx_count: o.tx_count ?? 0,
  };
}
function stats(chain: Loose = {}, mempool: Loose = {}): ScriptStats {
  return { chain: txo(chain), mempool: txo(mempool) };
}

const funded = stats({ funded_txo_count: 2, funded_txo_sum: 150_000_000, tx_count: 2 });
const reused = stats({ funded_txo_count: 5, funded_txo_sum: 500_000_000, spent_txo_count: 3, spent_txo_sum: 300_000_000, tx_count: 6 });
const pendingSpend = stats(
  { funded_txo_count: 1, funded_txo_sum: 100_000_000, tx_count: 1 },
  { spent_txo_count: 1, spent_txo_sum: 100_000_000, tx_count: 1 },
);

describe("rule table", () => {
  const hashed = ["p2pkh", "p2sh", "p2wpkh", "p2wsh"] as const;

  it.each(hashed)("%s, funded and never spent -> R5 not exposed", (type) => {
    const f = classify(t(ADDR[type]), funded, "test");
    expect(f.ruleId).toBe("R5");
    expect(f.exposure).toBe("not_exposed");
    expect(f.balanceSats).toBe(150_000_000);
    expect(f.exposedSats).toBe(0);
    expect(f.utxoCount).toBe(2);
  });

  it.each(hashed)("%s with a confirmed spend -> R3 exposed, remaining balance is exposed", (type) => {
    const f = classify(t(ADDR[type]), reused, "test");
    expect(f.ruleId).toBe("R3");
    expect(f.exposure).toBe("exposed_spent");
    expect(f.balanceSats).toBe(200_000_000);
    expect(f.exposedSats).toBe(200_000_000);
    expect(f.utxoCount).toBe(2);
    expect(f.spentCount).toBe(3);
  });

  it.each(hashed)("%s with only an unconfirmed spend -> R4", (type) => {
    const f = classify(t(ADDR[type]), pendingSpend, "test");
    expect(f.ruleId).toBe("R4");
    expect(f.exposure).toBe("exposed_pending");
    expect(f.confirmedSats).toBe(100_000_000);
    expect(f.pendingSats).toBe(-100_000_000);
    expect(f.balanceSats).toBe(0);
    expect(f.pendingSpendCount).toBe(1);
  });

  it("P2PK is exposed once a pay-to-public-key output exists, whatever its spend history (R1)", () => {
    for (const s of [funded, reused]) {
      const f = classify(t(ADDR.p2pk), s, "test");
      expect(f.ruleId).toBe("R1");
      expect(f.exposure).toBe("exposed_script");
    }
    expect(classify(t(ADDR.p2pk), funded, "test").exposedSats).toBe(150_000_000);
  });

  it("a public key with no pay-to-public-key output on-chain is not classified (R6)", () => {
    const f = classify(t(ADDR.p2pk), stats(), "test");
    expect(f.ruleId).toBe("R6");
    expect(f.exposure).toBe("unknown");
    expect(f.exposedSats).toBe(0);
    expect(f.notes.join(" ")).toMatch(/No pay-to-public-key output for this key exists on-chain/);
  });

  it("Taproot is exposed regardless of spend history (R2)", () => {
    for (const s of [stats(), funded, reused]) {
      const f = classify(t(ADDR.p2tr), s, "test");
      expect(f.ruleId).toBe("R2");
      expect(f.exposure).toBe("exposed_script");
    }
    expect(classify(t(ADDR.p2tr), funded, "test").exposedSats).toBe(150_000_000);
  });

  it("future witness versions are left unclassified (R6) and never counted as exposed or safe", () => {
    const f = classify(t(ADDR.future), reused, "test");
    expect(f.ruleId).toBe("R6");
    expect(f.exposure).toBe("unknown");
    expect(f.exposedSats).toBe(0);
  });

  it("an emptied, reused address is exposed with zero balance and warns against reuse", () => {
    const emptied = stats({ funded_txo_count: 2, funded_txo_sum: 10, spent_txo_count: 2, spent_txo_sum: 10, tx_count: 3 });
    const f = classify(t(ADDR.p2wpkh), emptied, "test");
    expect(f.exposure).toBe("exposed_spent");
    expect(f.exposedSats).toBe(0);
    expect(f.notes.join(" ")).toMatch(/anything sent to this address in future is exposed/);
  });

  it("an unused address is not exposed and is marked as never funded", () => {
    const f = classify(t(ADDR.p2wpkh), stats(), "test");
    expect(f.exposure).toBe("not_exposed");
    expect(f.everFunded).toBe(false);
  });

  it("unconfirmed deposits count toward the balance", () => {
    const s = stats({ funded_txo_count: 1, funded_txo_sum: 1000 }, { funded_txo_count: 1, funded_txo_sum: 500 });
    const f = classify(t(ADDR.p2tr), s, "test");
    expect(f.balanceSats).toBe(1500);
    expect(f.exposedSats).toBe(1500);
  });

  it("is deterministic", () => {
    const a = classify(t(ADDR.p2sh), reused, "test");
    const b = classify(t(ADDR.p2sh), reused, "test");
    expect(a).toEqual(b);
  });

  it("every rule's exposure flag agrees with isExposed, and every citation exists", () => {
    expect(Object.keys(RULES).sort()).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7"]);
    for (const rule of Object.values(RULES)) {
      const expected = !["R5", "R6"].includes(rule.id);
      expect(isExposed(rule.exposure)).toBe(expected);
      for (const c of rule.citations) expect(CITATIONS[c], `citation ${c}`).toBeDefined();
    }
  });
});

describe("remediation estimate", () => {
  function finding(type: keyof typeof ADDR, utxos: number, sats: number, evidence?: Partial<RevealEvidence>): Finding {
    const f = classify(
      t(ADDR[type]),
      stats({ funded_txo_count: utxos + 1, funded_txo_sum: sats + 1, spent_txo_count: 1, spent_txo_sum: 1, tx_count: 2 }),
      "test",
    );
    if (evidence) {
      f.evidence = {
        txid: "0".repeat(64),
        vin: 0,
        confirmed: true,
        publicKeys: [],
        verified: true,
        kind: "p2pkh",
        checksSignature: true,
        ...evidence,
      };
    }
    return f;
  }

  it("uses the standard input sizes", () => {
    expect(inputVbytes(finding("p2pkh", 1, 1000))).toBe(148);
    expect(inputVbytes(finding("p2wpkh", 1, 1000))).toBe(68);
    expect(inputVbytes(finding("p2tr", 1, 1000))).toBe(57.5);
    expect(inputVbytes(finding("p2pk", 1, 1000))).toBe(114);
    expect(inputVbytes(finding("p2sh", 1, 1000, { kind: "p2sh-p2wpkh" }))).toBe(91);
    expect(inputVbytes(finding("p2sh", 1, 1000, { kind: "p2sh-multisig", threshold: { m: 2, n: 3 } }))).toBe(297);
    expect(inputVbytes(finding("p2wsh", 1, 1000, { kind: "p2wsh-multisig", threshold: { m: 2, n: 3 } }))).toBe(104.5);
    expect(inputVbytes(finding("p2sh", 1, 1000, { kind: "p2sh-p2wsh-multisig", threshold: { m: 2, n: 3 } }))).toBe(139.5);
  });

  it("declines to estimate a script it has not seen", () => {
    expect(inputVbytes(finding("p2sh", 1, 1000))).toBeNull();
    expect(inputVbytes(finding("p2wsh", 1, 1000, { kind: "p2wsh-script" }))).toBeNull();
  });

  it("sizes one-input sweeps exactly", () => {
    // P2WPKH: 68 input + 10 (version, counts, locktime) + 0.5 (SegWit marker and flag) + 31 output = 109.5.
    expect(sweepSize(1, 68, true)).toEqual({ vbytes: 110, transactions: 1 });
    // P2PKH: 148 input + 10 + 31 output, no witness.
    expect(sweepSize(1, 148)).toEqual({ vbytes: 189, transactions: 1 });
    expect(sweepSize(0, 148)).toEqual({ vbytes: 0, transactions: 0 });
  });

  it("splits very large sweeps to respect the 100,000 vbyte standardness limit", () => {
    const s = sweepSize(2000, 148);
    expect(s.transactions).toBe(3);
    // 675 inputs fit in one transaction: 675 * 148 + 12 (three-byte input count) + 31 = 99,943.
    expect(s.vbytes).toBe(2 * 99_943 + (650 * 148 + 12 + 31));
    expect(2 * 675 + 650).toBe(2000);
  });

  it("totals only balances behind exposed keys and prices them at each fee rate", () => {
    const exposed = finding("p2wpkh", 2, 1_000_000);
    const safe = classify(t(ADDR.p2pkh), stats({ funded_txo_count: 1, funded_txo_sum: 5_000_000, tx_count: 1 }), "test");
    const unseen = finding("p2wsh", 1, 2_000_000);
    const plan = planRemediation([exposed, safe, unseen], { fastest: 10, hour: 4, economy: 1, source: "test" });
    // Largest exposed balance first.
    expect(plan.lines.map((l) => l.display)).toEqual([ADDR.p2wsh, ADDR.p2wpkh]);
    expect(plan.lines.map((l) => l.exposedSats)).toEqual([2_000_000, 1_000_000]);
    expect(plan.unestimated).toBe(1);
    expect(plan.totalVbytes).toBe(178); // 2 * 68 + 41.5, rounded up
    expect(plan.feeSats).toEqual({ fastest: 1780, hour: 712, economy: 178 });
  });

  it("flags a sweep that would cost more than the balance", () => {
    const dust = finding("p2pkh", 1, 100);
    const plan = planRemediation([dust], { fastest: 10, hour: 4, economy: 1, source: "test" });
    expect(plan.lines[0].note).toMatch(/cost at least as much as the balance/);
  });

  it("produces no fee estimate when nothing is exposed", () => {
    const safe = classify(t(ADDR.p2pkh), funded, "test");
    const plan = planRemediation([safe], { fastest: 10, hour: 4, economy: 1, source: "test" });
    expect(plan.lines).toEqual([]);
    expect(plan.feeSats).toBeUndefined();
  });
});
