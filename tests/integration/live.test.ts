/**
 * Live checks against public indexers. Skipped unless LIVE=1 so the default
 * test run is hermetic. Run with: npm run test:live
 *
 * Expectations use facts that cannot change: the genesis coinbase output is
 * unspendable, and a spent output stays spent.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assessTargets, parseBatch } from "../../src/engine/assess.ts";
import { BLOCKSTREAM, EsploraClient, MEMPOOL_SPACE } from "../../src/engine/esplora.ts";

const live = process.env.LIVE === "1";
const GENESIS_KEY =
  "04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f";
const GENESIS_ADDR = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const REUSED_P2SH = "34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo";

const recorded = JSON.parse(readFileSync(join(__dirname, "../fixtures/reveals.json"), "utf8")).reveals as {
  kind: string;
  address: string;
}[];

describe.skipIf(!live)("live indexers", () => {
  const primary = new EsploraClient(MEMPOOL_SPACE);
  const secondary = new EsploraClient(BLOCKSTREAM);

  it("reads the chain tip and fee rates from both indexers", async () => {
    const [a, b] = await Promise.all([primary.getTip(), secondary.getTip()]);
    expect(a.height).toBeGreaterThan(900000);
    expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(2);
    const [fa, fb] = await Promise.all([primary.getFeeRates(), secondary.getFeeRates()]);
    for (const f of [fa, fb]) {
      expect(f.fastest).toBeGreaterThan(0);
      expect(f.economy).toBeGreaterThan(0);
      expect(f.fastest).toBeGreaterThanOrEqual(f.economy);
    }
  });

  it("genesis coinbase key: P2PK, exposed by script, never spent, both indexers agree", async () => {
    const b = parseBatch(GENESIS_KEY);
    const a = await assessTargets(b.targets, b.rejected, { primary, secondary, crossCheck: true });
    const f = a.findings[0];
    expect(f.ruleId).toBe("R1");
    expect(f.exposure).toBe("exposed_script");
    expect(f.spentCount).toBe(0);
    expect(f.balanceSats).toBeGreaterThanOrEqual(5_000_000_000);
    expect(f.exposedSats).toBe(f.balanceSats);
    expect(f.crossCheck?.status).toBe("match");
    expect(a.tip?.height).toBeGreaterThan(900000);
  });

  it("genesis address alone is not exposed; with its key in the set it is linked (R7)", async () => {
    const alone = parseBatch(GENESIS_ADDR);
    const a1 = await assessTargets(alone.targets, alone.rejected, { primary, secondary });
    expect(a1.findings[0].exposure).toBe("not_exposed");
    expect(a1.findings[0].spentCount).toBe(0);

    const both = parseBatch(`${GENESIS_ADDR}\n${GENESIS_KEY}`);
    const a2 = await assessTargets(both.targets, both.rejected, { primary, secondary });
    const addr = a2.findings.find((f) => f.target.display === GENESIS_ADDR);
    expect(addr?.exposure).toBe("exposed_linked");
    expect(a2.summary.exposedShare).toBe(1);
    expect(a2.remediation.feeSats?.economy).toBeGreaterThan(0);
  });

  it("a heavily reused P2SH address is exposed by past spends, and paging works", async () => {
    const b = parseBatch(REUSED_P2SH);
    const a = await assessTargets(b.targets, b.rejected, { primary, secondary, evidencePages: 2 });
    const f = a.findings[0];
    expect(f.ruleId).toBe("R3");
    expect(f.exposure).toBe("exposed_spent");
    expect(f.spentCount).toBeGreaterThanOrEqual(451);
    // Either the reveal was found and verified, or its absence is explained.
    if (f.evidence) expect(f.evidence.verified).toBe(true);
    else expect(f.evidenceNote).toMatch(/most recent transactions scanned|Evidence lookup failed/);
  });

  it.each(recorded)("recently spent $kind address yields verified evidence", async ({ address, kind }) => {
    const b = parseBatch(address);
    const a = await assessTargets(b.targets, b.rejected, { primary, secondary, evidencePages: 2 });
    const f = a.findings[0];
    expect(f.exposure).toBe("exposed_spent");
    if (f.evidence) {
      expect(f.evidence.verified).toBe(true);
      expect(f.evidence.kind).toBe(kind);
      expect(f.evidence.publicKeys.length).toBeGreaterThan(0);
    } else {
      // Very active addresses can push the spend beyond the scan window.
      expect(f.evidenceNote).toBeTruthy();
    }
  });

  it("the secondary indexer alone produces the same classification", async () => {
    const b = parseBatch(`${GENESIS_KEY}\n${REUSED_P2SH}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: secondary, evidencePages: 0 });
    expect(a.findings.map((f) => f.ruleId)).toEqual(["R1", "R3"]);
    expect(a.primarySource).toBe("blockstream.info");
  });
});
