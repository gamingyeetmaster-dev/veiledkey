"use client";

import Link from "next/link";
import { useState } from "react";
import { SCRIPT_LABEL, SCRIPT_LONG } from "@/engine/address";
import { CITATIONS } from "@/engine/citations";
import { REVEAL_LABEL } from "@/engine/evidence";
import { REMEDIATION_CAVEATS } from "@/engine/remediation";
import {
  buildCsvReport,
  buildJsonReport,
  crossCheckNotice,
  formatBtc,
  formatPercent,
  isUnconfirmed,
} from "@/engine/report";
import { EXPLOITABILITY, EXPOSURE_LABEL, EXPOSURE_SHORT, LIMITATIONS, RULES, isExposed } from "@/engine/rules";
import type { Assessment, ExposureClass, Finding } from "@/engine/types";
import { downloadBlob, reportStem } from "@/lib/download";
import { KeyStrip } from "./KeyStrip";

const TONE: Record<ExposureClass, "bare" | "veil" | "amber"> = {
  exposed_script: "bare",
  exposed_spent: "bare",
  exposed_pending: "bare",
  exposed_linked: "bare",
  not_exposed: "veil",
  unknown: "amber",
};

const toneText = { bare: "text-bare", veil: "text-veil", amber: "text-amber" };
const toneChip = {
  bare: "bg-bare-wash text-bare",
  veil: "bg-veil-wash text-veil",
  amber: "bg-amber-wash text-amber",
};

function shorten(s: string, head = 12, tail = 8): string {
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;
}

function ext(href: string, children: React.ReactNode) {
  return (
    <a className="link" href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {children}
    </a>
  );
}

function Chip({ c }: { c: ExposureClass }) {
  return (
    <span className={`inline-block whitespace-nowrap px-2 py-0.5 text-[0.8125rem] font-semibold ${toneChip[TONE[c]]}`}>
      {EXPOSURE_SHORT[c]}
    </span>
  );
}

function Summary({ a }: { a: Assessment }) {
  const s = a.summary;
  const single = a.findings.length === 1 ? a.findings[0] : null;
  const anyExposed = s.exposedSats > 0;
  const exposedCount = a.findings.filter((f) => isExposed(f.exposure)).length;

  let headline: string;
  let tone: "bare" | "veil" | "amber";
  if (single) {
    headline = EXPOSURE_LABEL[single.exposure];
    tone = TONE[single.exposure];
  } else if (exposedCount === 0) {
    headline = s.unknownSats > 0 || s.byClass.unknown.count > 0 ? "No exposed keys found among classified addresses" : "No exposed keys found";
    tone = "veil";
  } else {
    headline = `${exposedCount} of ${a.findings.length} addresses have an exposed key`;
    tone = "bare";
  }

  const pct = (n: number) => (s.totalSats > 0 ? `${(n / s.totalSats) * 100}%` : "0%");
  const notice = crossCheckNotice(a.findings);

  return (
    <section aria-labelledby="sum-h" className="border border-ink bg-sheet">
      {notice && (
        <p role="status" data-testid="cross-check-notice" className="border-b border-rule bg-amber-wash px-5 py-3 text-[0.9375rem] text-amber sm:px-7">
          {notice}
        </p>
      )}
      <div className="grid gap-px bg-rule md:grid-cols-2">
        <div className="bg-sheet p-5 sm:p-7">
          <p className="text-[0.875rem] font-semibold text-muted">Is the public key visible on-chain?</p>
          <h2 id="sum-h" className={`heading mt-2 text-2xl sm:text-[1.75rem] ${toneText[tone]}`}>
            {headline}
          </h2>
          <p className="mt-4 text-[0.9375rem]">
            <span className="hex font-medium">{formatBtc(s.exposedSats)} BTC</span> of{" "}
            <span className="hex font-medium">{formatBtc(s.totalSats)} BTC</span> assessed sits behind a public key that
            anyone can already read
            {s.totalSats > 0 ? ` (${formatPercent(s.exposedShare)} by value)` : ""}.
          </p>
          {s.totalSats > 0 && (
            <div className="mt-4">
              <div className="split" role="img" aria-label={`${formatPercent(s.exposedShare)} of assessed value is behind exposed keys`}>
                <i style={{ width: pct(s.exposedSats), background: "var(--color-bare)" }} hidden={s.exposedSats === 0} />
                <i style={{ width: pct(s.unknownSats), background: "var(--color-amber)" }} hidden={s.unknownSats === 0} />
                <i style={{ width: pct(s.notExposedSats), background: "var(--color-veil)" }} hidden={s.notExposedSats === 0} />
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[0.8125rem] text-muted">
                <li><span className="mr-1.5 inline-block h-2.5 w-2.5 bg-bare" />Exposed {formatBtc(s.exposedSats)}</li>
                <li><span className="mr-1.5 inline-block h-2.5 w-2.5 bg-veil" />Not exposed {formatBtc(s.notExposedSats)}</li>
                {s.unknownSats > 0 && (
                  <li><span className="mr-1.5 inline-block h-2.5 w-2.5 bg-amber" />Unclassified {formatBtc(s.unknownSats)}</li>
                )}
              </ul>
            </div>
          )}
          {!anyExposed && exposedCount > 0 && (
            <p className="mt-3 text-[0.875rem] text-muted">
              The exposed addresses hold no balance now. Their keys stay public, so avoid receiving to them again.
            </p>
          )}
        </div>
        <div className="bg-sheet p-5 sm:p-7">
          <p className="text-[0.875rem] font-semibold text-muted">Can a quantum computer attack an exposed key today?</p>
          <h2 className="heading mt-2 text-2xl sm:text-[1.75rem]">No. {EXPLOITABILITY.headline}.</h2>
          <p className="mt-3 text-[0.9375rem] text-ink-soft">{EXPLOITABILITY.recent}</p>
          <details className="mt-4 text-[0.9375rem]">
            <summary className="link inline">What that means, with sources</summary>
            <div className="prose-block mt-3 text-ink-soft">
              {EXPLOITABILITY.body.map((p) => (
                <p key={p.slice(0, 24)}>{p}</p>
              ))}
              <ul className="mt-3 grid gap-1 text-[0.875rem]">
                {EXPLOITABILITY.citations.map((id) => (
                  <li key={id}>{ext(CITATIONS[id].url, CITATIONS[id].title)}</li>
                ))}
              </ul>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}

function Evidence({ f, onLocate, busy }: { f: Finding; onLocate: () => void; busy: boolean }) {
  const rule = RULES[f.ruleId];
  const ev = f.evidence;
  const keys: { hex: string; label: string }[] = [];
  if (ev) ev.publicKeys.forEach((k, i) => keys.push({ hex: k, label: ev.publicKeys.length > 1 ? `Revealed public key ${i + 1} of ${ev.publicKeys.length}` : "Revealed public key" }));
  else if (f.target.publicKey) keys.push({ hex: f.target.publicKey, label: "Public key in the locking script" });
  else if (f.target.scriptType === "p2tr" && f.target.program) keys.push({ hex: f.target.program, label: "Taproot output key, read from the address" });
  else if (f.linked) keys.push({ hex: f.linked.publicKey, label: "Public key shared with another script" });

  const canLocate = (f.exposure === "exposed_spent" || f.exposure === "exposed_pending") && !ev;

  return (
    <div className="grid gap-5 border-t border-rule-soft bg-paper/60 px-4 py-5 sm:px-6">
      <div className="hex break-all text-[0.875rem]">
        {f.target.display}{" "}
        {f.target.inputKind === "address" && (
          <span className="font-sans text-[0.8125rem]">
            ({ext(`https://mempool.space/address/${f.target.display}`, "view on mempool.space")})
          </span>
        )}
      </div>

      <div className="prose-block text-[0.9375rem]">
        <p>
          <strong>
            Rule {rule.id}: {rule.title}.
          </strong>{" "}
          {rule.rationale}
        </p>
        <p className="text-[0.875rem] text-muted">
          Sources:{" "}
          {rule.citations.map((id, i) => (
            <span key={id}>
              {i > 0 && "; "}
              {ext(CITATIONS[id].url, CITATIONS[id].title)}
            </span>
          ))}
        </p>
      </div>

      {keys.length > 0 ? (
        <div className="grid gap-3">
          {keys.map((k) => (
            <div key={k.hex}>
              <p className="mb-1.5 text-[0.8125rem] font-semibold text-bare">{k.label}</p>
              <KeyStrip hex={k.hex} mode="bare" label={`${k.label}: ${k.hex}`} wide />
            </div>
          ))}
        </div>
      ) : f.exposure === "not_exposed" && f.target.program ? (
        <div>
          <p className="mb-1.5 text-[0.8125rem] font-semibold text-veil">
            No spend from this address has published its key. We found only this hash of it on-chain.
          </p>
          <KeyStrip hex={f.target.program} mode="veil" label="Public key hidden behind a hash" wide />
        </div>
      ) : null}

      {ev && (
        <p className="text-[0.9375rem]">
          Revealed in transaction {ext(`https://mempool.space/tx/${ev.txid}`, <span className="hex">{shorten(ev.txid, 10, 10)}</span>)}, input{" "}
          {ev.vin}, {ev.confirmed ? `confirmed in block ${ev.blockHeight?.toLocaleString("en-US") ?? "unknown"}` : "not yet confirmed"}:{" "}
          {REVEAL_LABEL[ev.kind]}
          {ev.threshold ? ` (${ev.threshold.m}-of-${ev.threshold.n} multisig)` : ""}. The revealed data was hashed in your
          browser and matches this address.
        </p>
      )}

      {f.evidenceNote && <p className="text-[0.9375rem] text-muted [overflow-wrap:anywhere]">{f.evidenceNote}</p>}
      {canLocate && (
        <div>
          <button type="button" onClick={onLocate} disabled={busy} className="border border-ink px-4 py-2 text-[0.9375rem] font-semibold hover:bg-sheet disabled:opacity-50">
            {busy ? "Scanning older transactions…" : "Scan further back for the revealing transaction"}
          </button>
        </div>
      )}

      {f.notes.length > 0 && (
        <ul className="prose-block grid gap-1.5 text-[0.9375rem] text-ink-soft [overflow-wrap:anywhere]">
          {f.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[0.875rem] sm:grid-cols-4">
        <div><dt className="text-muted">Script type</dt><dd>{SCRIPT_LONG[f.target.scriptType]}</dd></div>
        <div><dt className="text-muted">Unspent outputs</dt><dd>{f.utxoCount.toLocaleString("en-US")}</dd></div>
        <div><dt className="text-muted">Spent outputs</dt><dd>{f.spentCount.toLocaleString("en-US")}{f.pendingSpendCount > 0 ? ` (+${f.pendingSpendCount} pending)` : ""}</dd></div>
        <div>
          <dt className="text-muted">Data</dt>
          <dd>
            {f.source}
            {f.crossCheck &&
              (f.crossCheck.status === "match"
                ? `, matches ${f.crossCheck.source}`
                : f.crossCheck.status === "mismatch"
                  ? `, differs from ${f.crossCheck.source}`
                  : `, ${f.crossCheck.source} unavailable`)}
          </dd>
        </div>
      </dl>
      {f.crossCheck?.status === "mismatch" && (
        <p className="border-l-4 border-amber bg-amber-wash px-3 py-2 text-[0.875rem]">{f.crossCheck.detail}</p>
      )}
      {f.crossCheck?.status === "unavailable" && (
        <p className="border-l-4 border-amber bg-amber-wash px-3 py-2 text-[0.875rem]">
          {f.crossCheck.source} did not answer, so this row rests on {f.source} alone. Run the check again before relying on
          it.
        </p>
      )}
    </div>
  );
}

function Findings({ a, onLocate, scanning }: { a: Assessment; onLocate: (i: number) => void; scanning: number | null }) {
  const [open, setOpen] = useState<number | null>(a.findings.length === 1 ? 0 : null);
  return (
    <section aria-labelledby="find-h" className="mt-10">
      <h2 id="find-h" className="heading text-xl">
        {a.findings.length === 1 ? "Finding and evidence" : "Findings"}
      </h2>
      <p className="mt-1 text-[0.9375rem] text-muted">Select a row for the rule applied and the on-chain proof.</p>
      <ul className="mt-4 border border-rule bg-sheet">
        {a.findings.map((f, i) => {
          const isOpen = open === i;
          return (
            <li key={f.target.scriptHash} className="border-b border-rule-soft last:border-b-0">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : i)}
                className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-paper/60 sm:grid-cols-[minmax(0,1.6fr)_7rem_6.5rem_minmax(0,1fr)_1.5rem] sm:px-6"
              >
                <span className="hex truncate text-[0.875rem]" title={f.target.display}>
                  <span className="sm:hidden">{shorten(f.target.display, 9, 7)}</span>
                  <span className="hidden sm:inline">{shorten(f.target.display, 14, 10)}</span>
                </span>
                <span className="hidden text-[0.875rem] text-muted sm:block">{SCRIPT_LABEL[f.target.scriptType]}</span>
                <span className="justify-self-end sm:justify-self-start">
                  <Chip c={f.exposure} />
                  {isUnconfirmed(f) && (
                    <span className="mt-1 block text-right text-[0.75rem] font-semibold text-amber sm:text-left">Not confirmed</span>
                  )}
                </span>
                <span className="hex text-[0.875rem] sm:text-right">
                  {formatBtc(f.balanceSats)} <span className="font-sans text-muted">BTC</span>
                </span>
                <span aria-hidden="true" className="hidden text-muted sm:block">{isOpen ? "−" : "+"}</span>
                <span className="text-[0.8125rem] text-muted sm:hidden">{SCRIPT_LABEL[f.target.scriptType]}</span>
              </button>
              {isOpen && <Evidence f={f} onLocate={() => onLocate(i)} busy={scanning === i} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Remediation({ a }: { a: Assessment }) {
  const r = a.remediation;
  if (r.lines.length === 0) return null;
  return (
    <section aria-labelledby="rem-h" className="mt-10">
      <h2 id="rem-h" className="heading text-xl">What moving the exposed balances would cost</h2>
      <div className="mt-4 border border-rule bg-sheet p-5 sm:p-6">
        {r.feeSats && r.rates ? (
          <>
            <p className="prose-block text-[0.9375rem]">
              Sweeping every exposed balance to fresh, never-used addresses that hide the key behind a hash (bc1q, not
              Taproot bc1p) takes about{" "}
              <strong>{r.totalVbytes.toLocaleString("en-US")} vbytes</strong> of block space
              {r.unestimated > 0 ? `, not counting ${r.unestimated} script address${r.unestimated > 1 ? "es" : ""} whose input size is unknown until the revealing transaction is located` : ""}.
            </p>
            <dl className="mt-4 grid gap-px bg-rule sm:grid-cols-3">
              {([
                ["Low priority", r.rates.economy, r.feeSats.economy],
                ["Within an hour", r.rates.hour, r.feeSats.hour],
                ["Next block", r.rates.fastest, r.feeSats.fastest],
              ] as const).map(([label, rate, fee]) => (
                <div key={label} className="bg-sheet p-4">
                  <dt className="text-[0.875rem] text-muted">{label}, {rate} sat/vB</dt>
                  <dd className="hex mt-1 text-lg font-medium">{formatBtc(fee)} BTC</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-[0.8125rem] text-muted">Fee rates from {r.rates.source} when the assessment ran.</p>
          </>
        ) : (
          <p className="text-[0.9375rem] text-muted">
            {r.totalVbytes > 0
              ? `Estimated size: ${r.totalVbytes.toLocaleString("en-US")} vbytes. Current fee rates could not be read.`
              : "The exposed balances sit in script addresses whose input size is unknown until the revealing transaction is located."}
          </p>
        )}
        <details className="mt-5 text-[0.9375rem]">
          <summary className="link inline">Read this before moving anything</summary>
          <ul className="prose-block mt-3 grid list-disc gap-1.5 pl-5 text-ink-soft">
            {REMEDIATION_CAVEATS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  );
}

function Downloads({ a }: { a: Assessment }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const stem = reportStem(a.generatedAt, a.tip?.height ?? null);
  const pdf = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { buildPdf } = await import("@/lib/pdf");
      downloadBlob(`${stem}.pdf`, await buildPdf(a), "application/pdf");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const btn = "border border-ink px-4 py-2 text-[0.9375rem] font-semibold hover:bg-sheet disabled:opacity-50";
  return (
    <section aria-labelledby="dl-h" className="no-print mt-10">
      <h2 id="dl-h" className="heading text-xl">Download the report</h2>
      <p className="prose-block mt-1 text-[0.9375rem] text-muted">
        Built in your browser. The PDF is for people; the JSON carries every rule, source and proof for anyone who wants
        to re-verify it.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" onClick={pdf} disabled={busy} className={`${btn} bg-ink text-white hover:bg-ink-soft`}>
          {busy ? "Building PDF…" : "Download PDF"}
        </button>
        <button type="button" className={btn} onClick={() => downloadBlob(`${stem}.json`, JSON.stringify(buildJsonReport(a), null, 2), "application/json")}>
          Download JSON
        </button>
        <button type="button" className={btn} onClick={() => downloadBlob(`${stem}.csv`, buildCsvReport(a), "text/csv")}>
          Download CSV
        </button>
      </div>
      {failed && <p role="alert" className="mt-3 text-[0.9375rem] text-bare">The PDF could not be built. The JSON and CSV downloads still work.</p>}
    </section>
  );
}

export function Results({
  assessment: a,
  onLocate,
  scanning,
}: {
  assessment: Assessment;
  onLocate: (index: number) => void;
  scanning: number | null;
}) {
  return (
    <div data-testid="results">
      {a.findings.length > 0 && <Summary a={a} />}
      <p className="mt-3 text-[0.8125rem] text-muted">
        {a.tip ? `Chain tip block ${a.tip.height.toLocaleString("en-US")}. ` : "Chain tip unavailable. "}
        Assessed {new Date(a.generatedAt).toLocaleString()} from {a.primarySource}. Methodology {a.methodologyVersion}.
      </p>

      {a.findings.length > 0 && <Findings a={a} onLocate={onLocate} scanning={scanning} />}

      {(a.failed.length > 0 || a.rejected.length > 0) && (
        <section aria-labelledby="skip-h" className="mt-10">
          <h2 id="skip-h" className="heading text-xl">Not assessed</h2>
          <p className="mt-1 text-[0.9375rem] text-muted">These are left out of every total above.</p>
          <ul className="mt-4 grid gap-2 border border-rule bg-sheet p-4 text-[0.9375rem] sm:p-6">
            {a.failed.map((f) => (
              <li key={f.target.scriptHash}>
                <span className="hex">{shorten(f.target.display, 14, 10)}</span>: could not read chain data ({f.error}). Run the
                check again in a minute.
              </li>
            ))}
            {a.rejected.map((r, i) => (
              <li key={i}>
                {/* Entries the page would not echo arrive as a bracketed placeholder; show that whole. */}
                {r.position ? `Entry ${r.position}, ` : ""}
                <span className="hex">{r.input.startsWith("[") ? r.input : shorten(r.input, 14, 10)}</span>: {r.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      {a.findings.length > 0 && (
        <>
          <Remediation a={a} />
          <Downloads a={a} />
          <section aria-labelledby="lim-h" className="mt-10">
            <h2 id="lim-h" className="heading text-xl">What this check cannot see</h2>
            <ul className="prose-block mt-3 grid list-disc gap-1.5 pl-5 text-[0.9375rem] text-ink-soft">
              {LIMITATIONS.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p className="mt-4 text-[0.9375rem]">
              Holding Bitcoin for an organisation?{" "}
              <Link className="link font-semibold" href="/business">
                See what a business assessment adds
              </Link>
              .
            </p>
          </section>
        </>
      )}
    </div>
  );
}
