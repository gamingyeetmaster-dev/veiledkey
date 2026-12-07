/**
 * Classification: (script type, indexer statistics) -> finding.
 * Pure and deterministic. The same inputs always produce the same finding.
 */
import { isExposed } from "./rules.ts";
import { isValidXOnly } from "./secp256k1.ts";
import type { ExposureClass, Finding, ParsedTarget, RuleId, ScriptStats } from "./types.ts";

const HASHED = new Set(["p2pkh", "p2sh", "p2wpkh", "p2wsh"]);

/** Pay-to-anchor: witness version 1 with the two-byte program 0x4e73. */
function isAnchor(target: ParsedTarget): boolean {
  return target.scriptType === "witness_unknown" && target.witnessVersion === 1 && target.program === "4e73";
}

function decide(
  target: ParsedTarget,
  stats: ScriptStats,
  everFunded: boolean,
): { exposure: ExposureClass; ruleId: RuleId } {
  if (target.scriptType === "p2pk") {
    // A public key typed into a form is not thereby on-chain. It is exposed by
    // rule R1 only if a pay-to-public-key output carrying it actually exists.
    return everFunded ? { exposure: "exposed_script", ruleId: "R1" } : { exposure: "unknown", ruleId: "R6" };
  }
  if (target.scriptType === "p2tr") {
    // BIP-341: the program must be the x-coordinate of a curve point. If it is
    // not, no key exists and the output cannot be spent.
    return target.program && isValidXOnly(target.program)
      ? { exposure: "exposed_script", ruleId: "R2" }
      : { exposure: "unknown", ruleId: "R6" };
  }
  if (HASHED.has(target.scriptType)) {
    if (stats.chain.spent_txo_count > 0) return { exposure: "exposed_spent", ruleId: "R3" };
    if (stats.mempool.spent_txo_count > 0) return { exposure: "exposed_pending", ruleId: "R4" };
    return { exposure: "not_exposed", ruleId: "R5" };
  }
  return { exposure: "unknown", ruleId: "R6" };
}

export function classify(target: ParsedTarget, stats: ScriptStats, source: string): Finding {
  const everFunded = stats.chain.funded_txo_count + stats.mempool.funded_txo_count > 0;
  const { exposure, ruleId } = decide(target, stats, everFunded);

  // Differences are bounded by the 21 million BTC supply (validated upstream), so they fit a number exactly.
  const confirmedSats = Number(stats.chain.funded_txo_sum - stats.chain.spent_txo_sum);
  const pendingSats = Number(stats.mempool.funded_txo_sum - stats.mempool.spent_txo_sum);
  const balanceSats = Math.max(0, confirmedSats + pendingSats);
  // Unconfirmed deposits add outputs and unconfirmed spends remove them.
  const utxoCount = Math.max(
    0,
    stats.chain.funded_txo_count -
      stats.chain.spent_txo_count +
      stats.mempool.funded_txo_count -
      stats.mempool.spent_txo_count,
  );
  const exposed = isExposed(exposure);
  const isScript = target.scriptType === "p2sh" || target.scriptType === "p2wsh";

  const notes: string[] = [];
  if (target.scriptType === "p2pk" && !everFunded) {
    notes.push(
      "No pay-to-public-key output for this key exists on-chain, so there is nothing to classify. A key on its own cannot show whether it has been revealed through an address: paste the addresses to check them.",
    );
  } else if (!everFunded) {
    notes.push("This script has never received funds.");
  }
  if (exposed && everFunded && balanceSats === 0) {
    notes.push(
      isScript
        ? "No balance remains here. The script is public, so anything sent to this address in future is exposed from the moment it arrives."
        : "No balance remains here. The key is public, so anything sent to this address in future is exposed from the moment it arrives.",
    );
  }
  if (exposure === "exposed_spent" && isScript) {
    notes.push(
      "A spend revealed this address's script. Every public key inside that script is now public; a multisig script requires an attacker to break as many keys as its threshold.",
    );
  }
  if (target.scriptType === "p2tr") {
    notes.push(
      exposure === "exposed_script"
        ? "Taproot is exposed by design rather than by reuse. Spending history does not change the result."
        : "The 32-byte program of this address is not the x-coordinate of a point on the curve. No key exists for it, so anything sent here cannot be spent (BIP-341).",
    );
  }
  if (target.scriptType === "witness_unknown") {
    notes.push(
      isAnchor(target)
        ? "This is a pay-to-anchor output (witness version 1 with the two-byte program 4e73). It has no key: under current consensus rules anyone can spend it."
        : target.witnessVersion === 2 && target.program?.length === 64
          ? "This matches the P2MR format proposed in BIP-360. That proposal is a draft and is not active on Bitcoin mainnet."
          : `Witness version ${target.witnessVersion} with a ${(target.program?.length ?? 0) / 2}-byte program has no defined spending rules on mainnet.`,
    );
  }
  if (exposure === "not_exposed" && everFunded) {
    notes.push(
      "No spend from this address has published its key. It will be public for the first time when you spend, so spend the full balance in one transaction and do not reuse the address.",
    );
  }

  return {
    target,
    exposure,
    ruleId,
    confirmedSats,
    pendingSats,
    balanceSats,
    exposedSats: exposed ? balanceSats : 0,
    utxoCount,
    spentCount: stats.chain.spent_txo_count,
    pendingSpendCount: stats.mempool.spent_txo_count,
    everFunded,
    notes,
    source,
  };
}

/** The note a never-spent hashed address carries; removed when the finding is later linked. */
export const NOT_EXPOSED_NOTE_PREFIX = "No spend from this address has published its key.";

/** Added when a revealed script checks a signature but its key could not be read. */
export const KEY_NOT_READ_NOTE =
  "A spend revealed this address's script, and the script checks a signature, so spending it publishes a public key. A key is listed only when it can be tied to the address by a hash, and none could be here, so the address is reported as exposed without listing a key.";

/**
 * A spend can reveal a script that involves no public key at all (an empty
 * script, a hash puzzle). There is then no key for a quantum attacker to
 * target, so the finding is moved from "exposed" to "not classified".
 *
 * That only happens when the script has no signature-checking opcode. A
 * script that checks a signature has published a key with its spend whether
 * or not the engine managed to read it, so it stays exposed.
 */
export function settleKeylessScript(f: Finding): void {
  if (f.exposure !== "exposed_spent" && f.exposure !== "exposed_pending") return;
  if (!f.evidence || f.evidence.publicKeys.length > 0) return;
  if (f.evidence.checksSignature) {
    if (!f.notes.includes(KEY_NOT_READ_NOTE)) f.notes.push(KEY_NOT_READ_NOTE);
    return;
  }
  f.exposure = "unknown";
  f.ruleId = "R6";
  f.exposedSats = 0;
  f.notes = f.notes.filter(
    (n) => !n.startsWith("No balance remains here.") && !n.startsWith("A spend revealed this address's script."),
  );
  f.notes.push(
    "A spend revealed this address's script, and the script contains no signature check, so no public key is involved in spending it. With no key to attack it is reported as not classified rather than exposed. The engine does not judge how else such a script can be spent.",
  );
}
