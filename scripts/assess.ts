/**
 * Command-line runner for larger assessments (the paid business offering).
 *
 *   node scripts/assess.ts addresses.txt [--out report] [--pages 40] [--concurrency 2] [--no-cross-check]
 *
 * Reads addresses (one per line, or any CSV/whitespace mix), runs the same
 * engine as the website with gentle rate limiting, and writes
 * <out>.json, <out>.csv and <out>.pdf. Requires Node 22.18+ (native TypeScript).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { assessTargets, parseBatch } from "../src/engine/assess.ts";
import { BLOCKSTREAM, EsploraClient, MEMPOOL_SPACE } from "../src/engine/esplora.ts";
import { buildCsvReport, buildJsonReport, formatBtc, formatPercent } from "../src/engine/report.ts";
import { OTHER_WORDLISTS } from "../src/engine/wordlists.ts";
import { buildPdfBytes } from "../src/lib/pdf.ts";

const USAGE =
  "usage: node scripts/assess.ts <addresses-file> [--out name] [--pages n] [--concurrency n] [--no-cross-check]";

function fail(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

/** Options that take a value; the value is the argument that follows. */
const VALUE_OPTIONS = new Set(["--out", "--pages", "--concurrency"]);
const FLAGS = new Set(["--no-cross-check"]);

const args = process.argv.slice(2);
const values = new Map<string, string>();
const flags = new Set<string>();
const positional: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUE_OPTIONS.has(a)) {
    const v = args[i + 1];
    if (v === undefined || v.startsWith("--")) fail(`${a} needs a value.`);
    values.set(a, v);
    i += 1;
  } else if (FLAGS.has(a)) {
    flags.add(a);
  } else if (a.startsWith("--")) {
    fail(`Unknown option ${a}.`);
  } else {
    positional.push(a);
  }
}
if (positional.length !== 1) fail("Give exactly one addresses file.");
const file = positional[0];

function wholeNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = values.get(name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) fail(`${name} must be a whole number.`);
  const n = Number(raw);
  if (n < min || n > max) fail(`${name} must be between ${min} and ${max}.`);
  return n;
}

const out = values.get("--out") ?? "assessment";
// 25 transactions per page. 40 pages reads the most recent 1,000 transactions of each address.
const pages = wholeNumber("--pages", 40, 0, 2000);
const concurrency = wholeNumber("--concurrency", 2, 1, 8);
const crossCheck = !flags.has("--no-cross-check");

let text: string;
try {
  text = readFileSync(file, "utf8");
} catch {
  fail(`Could not read ${file}.`);
}

// Seed phrases are recognised in every BIP-39 language here; the browser checker ships the English list only.
const batch = parseBatch(text, { wordlists: OTHER_WORDLISTS });
if (batch.secret && batch.secret.code !== "ambiguous_hex") {
  // Nothing has been sent anywhere at this point, and nothing will be.
  console.error(
    batch.secret.code === "secret_seed_phrase"
      ? "The file contains what looks like a seed phrase. Nothing was sent. Remove it and run again."
      : "The file contains what looks like a private key. Nothing was sent. Remove it and run again.",
  );
  process.exit(1);
}
const withheld = batch.rejected.filter((r) => r.secret).length;
console.error(
  `${batch.targets.length} targets, ${batch.rejected.length} rejected, ${batch.duplicates} duplicates` +
    (withheld > 0 ? ` (${withheld} 64-character hex entries were skipped and not sent: they could be private keys)` : ""),
);
if (batch.targets.length === 0) {
  console.error("No Bitcoin addresses or public keys were found in the file.");
  process.exit(1);
}

const assessment = await assessTargets(batch.targets, batch.rejected, {
  primary: new EsploraClient(MEMPOOL_SPACE),
  secondary: new EsploraClient(BLOCKSTREAM),
  crossCheck,
  evidencePages: pages,
  concurrency,
  onProgress: (d, t) => process.stderr.write(`\r${d}/${t}`),
});
process.stderr.write("\n");

writeFileSync(`${out}.json`, JSON.stringify(buildJsonReport(assessment), null, 2));
writeFileSync(`${out}.csv`, buildCsvReport(assessment));
let wrotePdf = true;
try {
  writeFileSync(`${out}.pdf`, Buffer.from(await buildPdfBytes(assessment)));
} catch (e) {
  wrotePdf = false;
  console.error(`The PDF could not be built (${e instanceof Error ? e.message : "unknown error"}). JSON and CSV were written.`);
}

const s = assessment.summary;
console.log(`Chain tip: ${assessment.tip ? assessment.tip.height : "unavailable"}`);
console.log(`Assessed: ${s.assessed}  not assessed: ${s.failed}`);
console.log(`Total: ${formatBtc(s.totalSats)} BTC`);
console.log(`Behind exposed keys: ${formatBtc(s.exposedSats)} BTC (${formatPercent(s.exposedShare)})`);
console.log(`Wrote ${out}.json, ${out}.csv${wrotePdf ? ` and ${out}.pdf` : ""}`);
