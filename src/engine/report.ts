/**
 * Report builders that need no DOM: machine-readable JSON and CSV.
 * The PDF builder lives in src/lib/pdf.ts because it loads a browser library.
 */
import { SCRIPT_LABEL } from "./address.ts";
import { CITATIONS } from "./citations.ts";
import { REMEDIATION_CAVEATS } from "./remediation.ts";
import { EXPLOITABILITY, EXPOSURE_LABEL, LIMITATIONS, RULES } from "./rules.ts";
import type { Assessment, Finding } from "./types.ts";

export interface CrossCheckCounts {
  /** Both explorers reported the same confirmed totals. */
  matched: number;
  /** The two explorers reported different totals. */
  differed: number;
  /** One of the two explorers did not answer, so the result rests on the other alone. */
  unavailable: number;
  /** No comparison was asked for. */
  notCompared: number;
}

export function crossCheckCounts(findings: readonly Finding[]): CrossCheckCounts {
  const c: CrossCheckCounts = { matched: 0, differed: 0, unavailable: 0, notCompared: 0 };
  for (const f of findings) {
    if (!f.crossCheck) c.notCompared += 1;
    else if (f.crossCheck.status === "match") c.matched += 1;
    else if (f.crossCheck.status === "mismatch") c.differed += 1;
    else c.unavailable += 1;
  }
  return c;
}

/** How one finding compared with the second explorer, in a word or two. */
export function crossCheckWord(f: Finding): "matches" | "differs" | "unavailable" | "not compared" {
  if (!f.crossCheck) return "not compared";
  return f.crossCheck.status === "match" ? "matches" : f.crossCheck.status === "mismatch" ? "differs" : "unavailable";
}

/** True when a finding rests on one explorer's data although a comparison was attempted. */
export function isUnconfirmed(f: Finding): boolean {
  return Boolean(f.crossCheck) && f.crossCheck?.status !== "match";
}

/**
 * The sentence a report opens with when any result was not confirmed by a
 * second explorer. Null when every finding was compared and matched. A result
 * of "not exposed" is only as good as the explorer's record of spends, so an
 * unconfirmed one must not read as settled.
 */
export function crossCheckNotice(findings: readonly Finding[]): string | null {
  const total = findings.length;
  if (total === 0) return null;
  const c = crossCheckCounts(findings);
  const open = c.differed + c.unavailable;
  if (open === 0) {
    if (c.notCompared === 0) return null;
    return c.notCompared === total
      ? "These results come from one block explorer. They were not compared with a second one."
      : `${c.notCompared} of ${total} results were not compared with a second block explorer.`;
  }
  const parts: string[] = [];
  if (c.differed > 0) parts.push(`the two explorers disagreed on ${c.differed}`);
  if (c.unavailable > 0) parts.push(`one explorer did not answer for ${c.unavailable}`);
  const alsoNotCompared =
    c.notCompared > 0
      ? ` A further ${c.notCompared} ${c.notCompared === 1 ? "result was" : "results were"} not compared with a second explorer at all.`
      : "";
  return `${open} of ${total} ${total === 1 ? "result is" : "results are"} not confirmed by a second block explorer: ${parts.join(" and ")}. Treat ${open === 1 ? "that row" : "those rows"} as provisional, including any shown as not exposed, and run the check again before relying on ${open === 1 ? "it" : "them"}.${alsoNotCompared}`;
}

export function formatBtc(sats: number): string {
  const neg = sats < 0;
  const abs = Math.abs(sats);
  const whole = Math.floor(abs / 1e8);
  const frac = String(abs % 1e8).padStart(8, "0");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${frac}`;
}

export function formatPercent(share: number | null): string {
  if (share === null) return "n/a";
  const pct = share * 100;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  if (pct < 100 && pct > 99.9) return ">99.9%";
  return `${pct.toFixed(1)}%`;
}

/** Full machine-readable report: findings, evidence, rules, citations and limits. */
export function buildJsonReport(a: Assessment) {
  const usedRules = [...new Set(a.findings.map((f) => f.ruleId))].sort();
  return {
    report: "Bitcoin public-key exposure assessment",
    methodologyVersion: a.methodologyVersion,
    generatedAt: a.generatedAt,
    chainTip: a.tip,
    dataSource: a.primarySource,
    summary: a.summary,
    crossCheck: { ...crossCheckCounts(a.findings), notice: crossCheckNotice(a.findings) },
    presentDayExploitability: {
      statement: EXPLOITABILITY.headline,
      detail: EXPLOITABILITY.body,
      citations: EXPLOITABILITY.citations.map((c) => CITATIONS[c]),
    },
    findings: a.findings.map((f) => ({
      input: f.target.display,
      inputKind: f.target.inputKind,
      scriptType: f.target.scriptType,
      scriptPubKey: f.target.scriptPubKey,
      exposure: f.exposure,
      exposureLabel: EXPOSURE_LABEL[f.exposure],
      rule: f.ruleId,
      confirmedSats: f.confirmedSats,
      pendingSats: f.pendingSats,
      balanceSats: f.balanceSats,
      exposedSats: f.exposedSats,
      unspentOutputs: f.utxoCount,
      spentOutputs: f.spentCount,
      pendingSpends: f.pendingSpendCount,
      evidence: f.evidence ?? null,
      evidenceNote: f.evidenceNote ?? null,
      linked: f.linked ?? null,
      crossCheck: f.crossCheck ?? null,
      notes: f.notes,
      source: f.source,
    })),
    notAssessed: a.failed.map((x) => ({ input: x.target.display, reason: x.error })),
    rejectedInputs: a.rejected.map((r) => ({ position: r.position ?? null, input: r.input, code: r.code, reason: r.message })),
    remediation: { ...a.remediation, caveats: REMEDIATION_CAVEATS },
    rules: usedRules.map((id) => ({
      ...RULES[id],
      citations: RULES[id].citations.map((c) => CITATIONS[c]),
    })),
    limitations: LIMITATIONS,
  };
}

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * One row per input, header on the first line so the file loads straight into
 * a spreadsheet or a data pipeline. Inputs that could not be assessed and
 * entries that were rejected are included, so the file accounts for everything
 * that was supplied. Report-level facts repeat in the last columns.
 */
export function buildCsvReport(a: Assessment): string {
  const header = [
    "input",
    "status",
    "script_type",
    "exposure",
    "rule",
    "balance_btc",
    "exposed_btc",
    "unspent_outputs",
    "spent_outputs",
    "evidence_txid",
    "evidence_block_height",
    "evidence_confirmed",
    "revealed_public_keys",
    "linked_to",
    "linked_public_key",
    "cross_check",
    "data_source",
    "note",
    "exploitable_with_known_quantum_computer_today",
    "methodology_version",
    "chain_tip_height",
    "generated_at",
  ];
  const tail = ["no", a.methodologyVersion, a.tip ? a.tip.height : "unavailable", a.generatedAt];
  const btc = (sats: number) => formatBtc(sats).replace(/,/g, "");

  const rows: (string | number | null | undefined)[][] = a.findings.map((f) => [
    f.target.display,
    "assessed",
    SCRIPT_LABEL[f.target.scriptType],
    EXPOSURE_LABEL[f.exposure],
    f.ruleId,
    btc(f.balanceSats),
    btc(f.exposedSats),
    f.utxoCount,
    f.spentCount,
    f.evidence?.txid,
    f.evidence?.blockHeight,
    f.evidence ? (f.evidence.confirmed ? "yes" : "no") : "",
    // The key is listed only where the chain has published it.
    f.evidence?.publicKeys.join(" ") ?? (f.exposure === "exposed_script" ? f.target.publicKey : undefined),
    f.linked?.revealedBy,
    f.linked?.publicKey,
    f.crossCheck ? `${f.crossCheck.source}: ${f.crossCheck.status}` : "",
    f.source,
    f.evidenceNote ?? "",
    ...tail,
  ]);
  for (const x of a.failed) {
    rows.push([
      x.target.display,
      "not_assessed",
      SCRIPT_LABEL[x.target.scriptType],
      ...Array<string>(13).fill(""),
      "",
      x.error,
      ...tail,
    ]);
  }
  for (const r of a.rejected) {
    const where = r.position ? `Entry ${r.position}: ` : "";
    rows.push([r.input, "rejected", ...Array<string>(14).fill(""), "", `${where}${r.code}: ${r.message}`, ...tail]);
  }
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
