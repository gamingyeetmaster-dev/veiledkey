/**
 * Orchestration: parse inputs, fetch indexer data, classify, gather evidence,
 * link shared keys and summarise.
 */
import { parseInput, siblingScripts, splitInput } from "./address.ts";
import { classify, NOT_EXPOSED_NOTE_PREFIX, settleKeylessScript } from "./classify.ts";
import { EsploraClient, EsploraError, mapLimit } from "./esplora.ts";
import { findReveal } from "./evidence.ts";
import { planRemediation } from "./remediation.ts";
import { isExposed } from "./rules.ts";
import { parsePublicKey } from "./secp256k1.ts";
import type { SecretHit, SecretScanOptions } from "./secrets.ts";
import {
  METHODOLOGY_VERSION,
  type Assessment,
  type ChainTip,
  type ExposureClass,
  type FailedTarget,
  type FeeRates,
  type Finding,
  type ParseError,
  type ParsedTarget,
  type PortfolioSummary,
  type ScriptStats,
} from "./types.ts";

export interface AssessOptions {
  primary: EsploraClient;
  /** Second, independent indexer used for failover and cross-checking. */
  secondary?: EsploraClient;
  /** Compare confirmed statistics between both indexers. */
  crossCheck?: boolean;
  /** How many pages of transactions to scan for the revealing spend. 0 disables evidence. */
  evidencePages?: number;
  concurrency?: number;
  maxTargets?: number;
  onProgress?: (done: number, total: number) => void;
  now?: () => Date;
}

export class TooManyTargetsError extends Error {
  count: number;
  limit: number;
  constructor(count: number, limit: number) {
    super(`This assessment has ${count} addresses; the limit is ${limit}.`);
    this.name = "TooManyTargetsError";
    this.count = count;
    this.limit = limit;
  }
}

function describe(e: unknown): string {
  if (e instanceof EsploraError) return e.message;
  return "Unexpected error while fetching data";
}

function sameChainStats(a: ScriptStats, b: ScriptStats): boolean {
  return (
    a.chain.funded_txo_count === b.chain.funded_txo_count &&
    a.chain.funded_txo_sum === b.chain.funded_txo_sum &&
    a.chain.spent_txo_count === b.chain.spent_txo_count &&
    a.chain.spent_txo_sum === b.chain.spent_txo_sum
  );
}

async function gatherEvidence(
  client: EsploraClient,
  finding: Finding,
  pages: number,
): Promise<void> {
  const target = finding.target;
  let after: string | undefined;
  let scanned = 0;
  try {
    for (let page = 0; page < pages; page++) {
      const txs = await client.getTxs(target, after);
      if (txs.length === 0) break;
      scanned += txs.length;
      const ev = findReveal(target, txs);
      // For a confirmed-spend finding, keep looking past unconfirmed reveals.
      if (ev && (ev.confirmed || finding.exposure === "exposed_pending")) {
        finding.evidence = ev;
        settleKeylessScript(finding);
        return;
      }
      if (ev && !finding.evidence) finding.evidence = ev;
      const confirmed = txs.filter((t) => t.status?.confirmed);
      const last = confirmed[confirmed.length - 1];
      if (!last) break;
      after = last.txid;
    }
  } catch (e) {
    finding.evidenceNote = `Evidence lookup failed: ${describe(e)}. The classification rests on the indexer's spent-output count.`;
    return;
  }
  if (!finding.evidence) {
    finding.evidenceNote =
      `The indexer reports ${finding.spentCount + finding.pendingSpendCount} spent output(s). ` +
      `The revealing transaction was not among the ${scanned} most recent transactions scanned, ` +
      "so the classification rests on the indexer's count.";
  }
  settleKeylessScript(finding);
}

/**
 * Reclassifies not-exposed findings whose key is revealed by another finding.
 *
 * A key counts as revealed only when the chain shows it: in a funded
 * pay-to-public-key output, or in verified spend evidence. A public key that
 * was merely pasted, with no such output, links nothing.
 */
export function linkSharedKeys(findings: Finding[]): void {
  const byHash = new Map<string, Finding>();
  for (const f of findings) byHash.set(f.target.scriptHash, f);

  for (const source of findings) {
    if (!isExposed(source.exposure)) continue;
    const keys: string[] = [];
    if (source.exposure === "exposed_script" && source.target.scriptType === "p2pk" && source.target.publicKey) {
      keys.push(source.target.publicKey);
    }
    if (source.evidence) keys.push(...source.evidence.publicKeys);
    for (const key of keys) {
      for (const sib of siblingScripts(key)) {
        const hit = byHash.get(sib.target.scriptHash);
        if (!hit || hit === source || hit.exposure !== "not_exposed") continue;
        hit.exposure = "exposed_linked";
        hit.ruleId = "R7";
        hit.exposedSats = hit.balanceSats;
        hit.linked = {
          publicKey: key,
          revealedBy: source.target.display,
          relation: sib.relation,
        };
        hit.notes = hit.notes.filter((n) => !n.startsWith(NOT_EXPOSED_NOTE_PREFIX));
        hit.notes.push(
          `This address is the ${sib.relation} form of a public key already revealed by ${source.target.display}.`,
        );
      }
    }
  }
}

export function summarise(findings: Finding[], failed: number): PortfolioSummary {
  const classes: ExposureClass[] = [
    "exposed_script",
    "exposed_spent",
    "exposed_pending",
    "exposed_linked",
    "not_exposed",
    "unknown",
  ];
  const byClass = Object.fromEntries(classes.map((c) => [c, { count: 0, sats: 0 }])) as PortfolioSummary["byClass"];
  const byScript: PortfolioSummary["byScript"] = {};
  let totalSats = 0;
  let exposedSats = 0;
  let notExposedSats = 0;
  let unknownSats = 0;

  for (const f of findings) {
    totalSats += f.balanceSats;
    byClass[f.exposure].count += 1;
    byClass[f.exposure].sats += f.balanceSats;
    const s = (byScript[f.target.scriptType] ??= { count: 0, sats: 0, exposedSats: 0 });
    s.count += 1;
    s.sats += f.balanceSats;
    s.exposedSats += f.exposedSats;
    if (isExposed(f.exposure)) exposedSats += f.balanceSats;
    else if (f.exposure === "not_exposed") notExposedSats += f.balanceSats;
    else unknownSats += f.balanceSats;
  }

  return {
    assessed: findings.length,
    failed,
    totalSats,
    exposedSats,
    notExposedSats,
    unknownSats,
    exposedShare: totalSats > 0 ? exposedSats / totalSats : null,
    byClass,
    byScript,
  };
}

export interface ParsedBatch {
  targets: ParsedTarget[];
  rejected: ParseError[];
  duplicates: number;
  /**
   * Secret-shaped material found in the text. For a private key, extended
   * private key or seed phrase nothing is parsed and `targets` is empty. For
   * ambiguous 64-character hex the other entries are still parsed, so a caller
   * that cannot clear an input field can carry on without it.
   */
  secret: SecretHit | null;
  seedPhraseDetected: boolean;
}

/** One key, however it is encoded, is one entry. */
function dedupeKey(t: ParsedTarget): string {
  if (t.inputKind === "pubkey" && t.publicKey) {
    const key = parsePublicKey(t.publicKey);
    if (key) return `key:${key.compressed}`;
  }
  return t.scriptHash;
}

/** Parses pasted text into unique targets and precise rejections. No network access. */
export function parseBatch(text: string, scan: Pick<SecretScanOptions, "wordlists"> = {}): ParsedBatch {
  const split = splitInput(text, scan);
  const targets: ParsedTarget[] = [];
  const rejected: ParseError[] = [];
  const seen = new Set<string>();
  let duplicates = split.duplicates;
  for (const [i, c] of split.candidates.entries()) {
    const r = parseInput(c);
    if (!r.ok) {
      rejected.push({ ...r.error, position: split.positions[i] });
      continue;
    }
    const key = dedupeKey(r.target);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    targets.push(r.target);
  }
  return { targets, rejected, duplicates, secret: split.secret, seedPhraseDetected: split.seedPhraseDetected };
}

/** The other standard encodings of a pasted public key, as pay-to-public-key targets. */
function otherEncodings(target: ParsedTarget): ParsedTarget[] {
  if (target.inputKind !== "pubkey" || !target.publicKey) return [];
  const key = parsePublicKey(target.publicKey);
  if (!key) return [];
  const out: ParsedTarget[] = [];
  // Hybrid encodings (06/07) are rare but valid in a pay-to-public-key output, so they are looked up too.
  for (const hex of [key.compressed, key.uncompressed, key.hybrid]) {
    if (hex === target.publicKey.toLowerCase()) continue;
    const r = parseInput(hex);
    if (r.ok) out.push(r.target);
  }
  return out;
}

function encodingName(target: ParsedTarget): string {
  const key = target.publicKey ? parsePublicKey(target.publicKey) : null;
  return key ? key.encoding : "supplied";
}

interface Lookup {
  finding: Finding | null;
  client: EsploraClient;
  error?: string;
}

export async function assessTargets(
  input: ParsedTarget[],
  rejected: ParseError[],
  opts: AssessOptions,
): Promise<Assessment> {
  // The same script listed twice is assessed once.
  const targets: ParsedTarget[] = [];
  const listed = new Set<string>();
  for (const t of input) {
    if (listed.has(t.scriptHash)) continue;
    listed.add(t.scriptHash);
    targets.push(t);
  }

  const limit = opts.maxTargets ?? Infinity;
  if (targets.length > limit) throw new TooManyTargetsError(targets.length, limit);

  const { primary, secondary } = opts;
  const evidencePages = opts.evidencePages ?? 1;
  const now = opts.now ?? (() => new Date());
  const aborted = (e: unknown) => e instanceof EsploraError && e.kind === "aborted";

  let tip: ChainTip | null = null;
  try {
    tip = await primary.getTip();
  } catch (e) {
    if (aborted(e)) throw e;
    if (secondary) {
      try {
        tip = await secondary.getTip();
      } catch (e2) {
        if (aborted(e2)) throw e2;
        tip = null;
      }
    }
  }

  /** Statistics and classification for one script, with failover and the optional cross-check. */
  const lookup = async (target: ParsedTarget): Promise<Lookup> => {
    let finding: Finding | null = null;
    let client: EsploraClient = primary;
    let primaryStats: ScriptStats | null = null;
    try {
      primaryStats = await primary.getStats(target);
      finding = classify(target, primaryStats, primary.source.name);
    } catch (e) {
      if (aborted(e)) throw e;
      if (!secondary) return { finding: null, client, error: describe(e) };
      try {
        const stats = await secondary.getStats(target);
        finding = classify(target, stats, secondary.source.name);
        client = secondary;
        finding.crossCheck = { source: primary.source.name, status: "unavailable", detail: describe(e) };
      } catch (e2) {
        if (aborted(e2)) throw e2;
        return { finding: null, client, error: `${describe(e)}; ${describe(e2)}` };
      }
    }

    if (finding && primaryStats && opts.crossCheck && secondary) {
      try {
        const other = await secondary.getStats(target);
        const same = sameChainStats(primaryStats, other);
        const alt = classify(target, other, secondary.source.name);
        if (isExposed(alt.exposure) && !isExposed(finding.exposure)) {
          // The two indexers disagree on whether the key is public. Reporting
          // "not exposed" on the strength of one of them would be a guess, so
          // the more cautious reading is the one shown.
          alt.crossCheck = {
            source: primary.source.name,
            status: "mismatch",
            detail: `${secondary.source.name} reports a spend or funded output that ${primary.source.name} does not. The more cautious reading, from ${secondary.source.name}, is shown. Re-run the assessment before relying on this row.`,
          };
          finding = alt;
          client = secondary;
        } else {
          finding.crossCheck = same
            ? { source: secondary.source.name, status: "match" }
            : {
                source: secondary.source.name,
                status: "mismatch",
                detail:
                  "Confirmed totals differ between the two indexers. This usually means one is a block behind; re-run the assessment before relying on this row.",
              };
        }
      } catch (e) {
        if (aborted(e)) throw e;
        finding.crossCheck = { source: secondary.source.name, status: "unavailable", detail: describe(e) };
      }
    }
    return { finding, client };
  };

  let done = 0;
  // Lookups finish in any order. Failures are kept with the position of the
  // entry they belong to and sorted afterwards, so the same input always
  // produces the same report.
  const failures: { index: number; item: FailedTarget }[] = [];
  // Another encoding of a key is looked up once, even when two entries share
  // that key. Which entry it belongs to is settled here, before any lookup, so
  // it does not depend on which answer comes back first: the earliest entry.
  const owner = new Map<string, number>();
  targets.forEach((target, index) => {
    if (target.inputKind !== "pubkey") return;
    for (const alt of otherEncodings(target)) {
      if (!listed.has(alt.scriptHash) && !owner.has(alt.scriptHash)) owner.set(alt.scriptHash, index);
    }
  });
  const results = await mapLimit(targets, opts.concurrency ?? 3, async (target, index): Promise<Finding[]> => {
    const main = await lookup(target);
    const out: Finding[] = [];

    if (!main.finding) {
      failures.push({ index, item: { target, error: main.error ?? "Unexpected error while fetching data" } });
    } else if (target.inputKind !== "pubkey") {
      out.push(main.finding);
    } else {
      // A pay-to-public-key output commits to one exact encoding of the key.
      // The key may have been pasted in another, so each is looked up.
      const funded: Finding[] = [];
      let unchecked = 0;
      for (const alt of otherEncodings(target)) {
        if (owner.get(alt.scriptHash) !== index) continue;
        const r = await lookup(alt);
        if (!r.finding) {
          unchecked += 1;
          failures.push({ index, item: { target: alt, error: r.error ?? "Unexpected error while fetching data" } });
        } else if (r.finding.everFunded) {
          funded.push(r.finding);
        }
      }
      if (main.finding.everFunded || funded.length === 0) out.push(main.finding);
      for (const f of funded) {
        f.notes.push(
          main.finding.everFunded
            ? `Same key as ${target.display}, in its ${encodingName(f.target)} encoding.`
            : `You entered the ${encodingName(target)} form of this key. The pay-to-public-key output on-chain uses the ${encodingName(f.target)} form of the same key, shown here.`,
        );
        out.push(f);
      }
      if (unchecked > 0 && !main.finding.everFunded && funded.length === 0) {
        main.finding.notes.push(
          "Another encoding of this key could not be checked, so a pay-to-public-key output may exist under it.",
        );
      }
    }

    if (evidencePages > 0) {
      for (const f of out) {
        if (f.exposure !== "exposed_spent" && f.exposure !== "exposed_pending") continue;
        await gatherEvidence(f.source === primary.source.name || !secondary ? primary : secondary, f, evidencePages);
      }
    }

    done += 1;
    opts.onProgress?.(done, targets.length);
    return out;
  });

  const findings = results.flat();
  linkSharedKeys(findings);
  // A stable sort: entries in input order, and within one entry the order its lookups were made in.
  const failed = failures.sort((a, b) => a.index - b.index).map((f) => f.item);

  const rates = findings.some((f) => f.exposedSats > 0) ? await fetchRates(primary, secondary) : undefined;

  return {
    methodologyVersion: METHODOLOGY_VERSION,
    generatedAt: now().toISOString(),
    tip,
    primarySource: primary.source.name,
    findings,
    failed,
    rejected,
    summary: summarise(findings, failed.length),
    remediation: planRemediation(findings, rates),
  };
}

async function fetchRates(primary: EsploraClient, secondary?: EsploraClient): Promise<FeeRates | undefined> {
  for (const client of [primary, secondary]) {
    if (!client) continue;
    try {
      return await client.getFeeRates();
    } catch (e) {
      if (e instanceof EsploraError && e.kind === "aborted") throw e;
    }
  }
  return undefined;
}

/**
 * Scans further back for the revealing transaction of one finding and returns
 * a new assessment with links, totals and the remediation estimate refreshed.
 */
export async function deepenEvidence(
  assessment: Assessment,
  index: number,
  client: EsploraClient,
  pages: number,
): Promise<Assessment> {
  const findings = assessment.findings.map((f) => ({ ...f, notes: [...f.notes] }));
  const target = findings[index];
  // Only a finding that rests on a spend has a revealing transaction to look for.
  if (!target || (target.exposure !== "exposed_spent" && target.exposure !== "exposed_pending")) return assessment;
  target.evidenceNote = undefined;
  await gatherEvidence(client, target, pages);
  linkSharedKeys(findings);
  // Newly linked addresses can add exposed value where there was none, so a fee estimate may now be needed.
  const rates =
    assessment.remediation.rates ??
    (findings.some((f) => f.exposedSats > 0) ? await fetchRates(client) : undefined);
  return {
    ...assessment,
    findings,
    summary: summarise(findings, assessment.failed.length),
    remediation: planRemediation(findings, rates),
  };
}
