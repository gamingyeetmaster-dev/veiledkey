/**
 * PDF report. In the browser it is generated locally and nothing is uploaded;
 * jsPDF is loaded on demand so it never weighs on the first page load.
 * The same builder runs under Node for the command-line runner.
 */
import { SCRIPT_LABEL } from "../engine/address.ts";
import { CITATIONS } from "../engine/citations.ts";
import { REVEAL_LABEL } from "../engine/evidence.ts";
import { REMEDIATION_CAVEATS } from "../engine/remediation.ts";
import { crossCheckNotice, crossCheckWord, formatBtc, formatPercent, isUnconfirmed } from "../engine/report.ts";
import { EXPLOITABILITY, EXPOSURE_LABEL, LIMITATIONS, RULES, isExposed } from "../engine/rules.ts";
import type { Assessment } from "../engine/types.ts";
import { site } from "../config/site.ts";

const INK: [number, number, number] = [16, 27, 51];
const MUTED: [number, number, number] = [85, 96, 122];
const BARE: [number, number, number] = [192, 39, 62];
const VEIL: [number, number, number] = [14, 111, 110];
const RULE: [number, number, number] = [201, 210, 223];
const AMBER: [number, number, number] = [138, 90, 0];

export async function buildPdfBytes(a: Assessment): Promise<ArrayBuffer> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 48;
  const CW = W - M * 2;
  let y = M;

  const ensure = (need: number) => {
    if (y + need > H - 56) {
      doc.addPage();
      y = M;
    }
  };
  const text = (
    s: string,
    opts: { size?: number; bold?: boolean; color?: [number, number, number]; mono?: boolean; gap?: number; indent?: number } = {},
  ) => {
    const size = opts.size ?? 10;
    doc.setFont(opts.mono ? "courier" : "helvetica", opts.bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...(opts.color ?? INK));
    const indent = opts.indent ?? 0;
    const lines = doc.splitTextToSize(s, CW - indent) as string[];
    for (const line of lines) {
      ensure(size * 1.4);
      doc.text(line, M + indent, y + size);
      y += size * 1.4;
    }
    y += opts.gap ?? 4;
  };
  const heading = (s: string) => {
    ensure(48);
    y += 10;
    text(s, { size: 13, bold: true, gap: 6 });
  };
  const rule = () => {
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.6);
    doc.line(M, y, W - M, y);
    y += 10;
  };
  const table = (head: string[], body: (string | number)[][], columnStyles: Record<number, object> = {}) => {
    autoTable(doc, {
      startY: y,
      head: [head],
      body,
      margin: { left: M, right: M, bottom: 56 },
      styles: { font: "helvetica", fontSize: 8, cellPadding: 4, textColor: INK, lineColor: RULE, lineWidth: 0.4, overflow: "linebreak" },
      headStyles: { fillColor: INK, textColor: [255, 255, 255], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [246, 248, 251] },
      columnStyles,
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 14;
  };

  // Title block
  text("Bitcoin public-key exposure assessment", { size: 20, bold: true, gap: 2 });
  text(`${site.name}. Methodology version ${a.methodologyVersion}.`, { size: 10, color: MUTED, gap: 10 });
  rule();
  const tip = a.tip ? `block ${a.tip.height.toLocaleString("en-US")} (${a.tip.hash})` : "unavailable";
  text(`Generated: ${a.generatedAt}`, { size: 9, color: MUTED, gap: 0 });
  text(`Chain tip when the assessment started: ${tip}`, { size: 9, color: MUTED, gap: 0 });
  text(`Primary data source: ${a.primarySource}`, { size: 9, color: MUTED, gap: 8 });

  // Summary
  const s = a.summary;
  heading("1. Summary");
  text(
    `${formatBtc(s.exposedSats)} BTC of ${formatBtc(s.totalSats)} BTC assessed (${formatPercent(s.exposedShare)}) sits behind public keys that are already visible.`,
    { size: 11, bold: true, color: s.exposedSats > 0 ? BARE : VEIL, gap: 6 },
  );
  table(
    ["Class", "Addresses", "Balance (BTC)"],
    (Object.keys(s.byClass) as (keyof typeof s.byClass)[])
      .filter((k) => s.byClass[k].count > 0)
      .map((k) => [EXPOSURE_LABEL[k], s.byClass[k].count, formatBtc(s.byClass[k].sats)]),
    { 1: { halign: "right", cellWidth: 80 }, 2: { halign: "right", cellWidth: 130 } },
  );
  const notice = crossCheckNotice(a.findings);
  if (notice) {
    text(notice, { size: 9.5, bold: true, color: AMBER, gap: 6 });
  }
  if (s.failed > 0 || a.rejected.length > 0) {
    text(
      `${s.failed} address(es) could not be assessed and ${a.rejected.length} input(s) were rejected. They are listed in section 6 and are not included in any total.`,
      { size: 9, color: MUTED },
    );
  }

  // Exploitability
  heading("2. Can a quantum computer attack an exposed key today?");
  text(EXPLOITABILITY.headline + ".", { size: 11, bold: true, gap: 6 });
  for (const p of EXPLOITABILITY.body) text(p, { size: 9.5, gap: 6 });
  text("Sources: " + EXPLOITABILITY.citations.map((c) => `${CITATIONS[c].title} (${CITATIONS[c].url})`).join("; "), {
    size: 8,
    color: MUTED,
  });

  // Findings
  heading("3. Findings");
  table(
    ["#", "Address or key", "Script", "Result", "Rule", "Balance (BTC)", "Exposed (BTC)", "Second explorer"],
    a.findings.map((f, i) => [
      i + 1,
      f.target.display,
      SCRIPT_LABEL[f.target.scriptType],
      EXPOSURE_LABEL[f.exposure],
      f.ruleId,
      formatBtc(f.balanceSats),
      formatBtc(f.exposedSats),
      crossCheckWord(f),
    ]),
    {
      // Wide enough for a five-digit row number and for balances above a million bitcoin on one line.
      0: { cellWidth: 32 },
      1: { cellWidth: 100, font: "courier", fontSize: 7 },
      2: { cellWidth: 52 },
      4: { cellWidth: 28 },
      5: { halign: "right", cellWidth: 78, fontSize: 7.5 },
      6: { halign: "right", cellWidth: 78, fontSize: 7.5 },
      7: { cellWidth: 58 },
    },
  );
  // Every row the second explorer did not confirm is spelled out here, whatever its result,
  // so that a "not exposed" row cannot pass as settled.
  const unconfirmed = a.findings.map((f, i) => ({ f, i })).filter(({ f }) => isUnconfirmed(f));
  if (unconfirmed.length > 0) {
    text("Rows not confirmed by a second explorer", { size: 10, bold: true, color: AMBER, gap: 3 });
    for (const { f, i } of unconfirmed) {
      text(
        `${i + 1}. ${EXPOSURE_LABEL[f.exposure]}, from ${f.source}. ${f.crossCheck?.source}: ${crossCheckWord(f)}${f.crossCheck?.detail ? `. ${f.crossCheck.detail}` : "."}`,
        { size: 8.5, indent: 12, gap: 2 },
      );
    }
    y += 6;
  }

  // Evidence
  heading("4. Evidence");
  text(
    "For each exposed address: the rule applied and the on-chain proof. Revealed keys and scripts were re-hashed locally and matched to the address before being listed.",
    { size: 9, color: MUTED, gap: 8 },
  );
  const exposed = a.findings.map((f, i) => ({ f, i })).filter(({ f }) => isExposed(f.exposure));
  if (exposed.length === 0) text("No exposed keys were found among the assessed addresses.", { size: 9.5 });
  for (const { f, i } of exposed) {
    ensure(60);
    text(`${i + 1}. ${f.target.display}`, { size: 8.5, bold: true, mono: true, gap: 2 });
    text(`${RULES[f.ruleId].id}: ${RULES[f.ruleId].title}. ${RULES[f.ruleId].rationale}`, { size: 8.5, indent: 12, gap: 2 });
    if (f.evidence) {
      const where = f.evidence.confirmed
        ? `block ${f.evidence.blockHeight?.toLocaleString("en-US") ?? "?"}`
        : "unconfirmed (mempool)";
      text(`Revealed in transaction ${f.evidence.txid}, input ${f.evidence.vin}, ${where}: ${REVEAL_LABEL[f.evidence.kind]}.`, {
        size: 8.5,
        indent: 12,
        gap: 2,
      });
      if (f.evidence.threshold) {
        text(`Multisig threshold: ${f.evidence.threshold.m} of ${f.evidence.threshold.n}.`, { size: 8.5, indent: 12, gap: 2 });
      }
      for (const k of f.evidence.publicKeys) text(`Public key: ${k}`, { size: 7.5, mono: true, indent: 12, gap: 1 });
    } else if (f.target.scriptType === "p2tr") {
      text(`Output key (from the address itself): ${f.target.program}`, { size: 7.5, mono: true, indent: 12, gap: 1 });
    } else if (f.target.publicKey) {
      text(`Public key (the locking script): ${f.target.publicKey}`, { size: 7.5, mono: true, indent: 12, gap: 1 });
    }
    if (f.linked) {
      text(`Linked: ${f.linked.relation} form of key ${f.linked.publicKey}, revealed by ${f.linked.revealedBy}.`, {
        size: 8.5,
        indent: 12,
        gap: 2,
      });
    }
    if (f.evidenceNote) text(f.evidenceNote, { size: 8.5, indent: 12, color: MUTED, gap: 2 });
    if (f.crossCheck?.status === "match") {
      text(`Confirmed totals match ${f.crossCheck.source}.`, { size: 8.5, indent: 12, color: MUTED, gap: 2 });
    } else if (f.crossCheck) {
      text(`Not confirmed by a second explorer (${f.crossCheck.source}: ${crossCheckWord(f)}). See the note under the findings table.`, {
        size: 8.5,
        indent: 12,
        color: AMBER,
        gap: 2,
      });
    }
    y += 6;
  }

  // Remediation
  heading("5. Remediation estimate");
  const r = a.remediation;
  if (r.lines.length === 0) {
    text("No balance sits behind an exposed key, so there is nothing to move.", { size: 9.5 });
  } else {
    if (r.feeSats && r.rates) {
      text(
        `Estimated size to sweep every exposed balance to fresh P2WPKH addresses: ${r.totalVbytes.toLocaleString("en-US")} vbytes. ` +
          `Fee at ${r.rates.economy} sat/vB: ${formatBtc(r.feeSats.economy)} BTC; at ${r.rates.hour} sat/vB: ${formatBtc(r.feeSats.hour)} BTC; ` +
          `at ${r.rates.fastest} sat/vB: ${formatBtc(r.feeSats.fastest)} BTC. Fee rates from ${r.rates.source} at the time of the assessment.`,
        { size: 9.5, gap: 6 },
      );
    }
    text("Lines are ordered by exposed balance, largest first.", { size: 8.5, color: MUTED, gap: 4 });
    table(
      ["Address or key", "Script", "Exposed (BTC)", "Unspent outputs", "Est. vbytes", "Note"],
      r.lines.map((l) => [
        l.display,
        SCRIPT_LABEL[l.scriptType],
        formatBtc(l.exposedSats),
        l.utxoCount.toLocaleString("en-US"),
        l.vbytes === null ? "n/a" : l.vbytes.toLocaleString("en-US"),
        l.note ?? "",
      ]),
      {
        0: { cellWidth: 130, font: "courier", fontSize: 7 },
        2: { halign: "right", cellWidth: 78, fontSize: 7.5 },
        3: { halign: "right", cellWidth: 50 },
        4: { halign: "right", cellWidth: 50 },
      },
    );
    for (const c of REMEDIATION_CAVEATS) text("- " + c, { size: 8.5, color: MUTED, gap: 2 });
  }

  // Not assessed
  if (a.failed.length > 0 || a.rejected.length > 0) {
    heading("6. Not assessed");
    for (const f of a.failed) text(`${f.target.display}: ${f.error}`, { size: 8.5, gap: 2 });
    for (const x of a.rejected) {
      text(`${x.position ? `Entry ${x.position}, ` : ""}${x.input}: ${x.message}`, { size: 8.5, gap: 2 });
    }
  }

  // Rules and limitations
  heading("7. Rules applied");
  const used = [...new Set(a.findings.map((f) => f.ruleId))].sort();
  for (const id of used) {
    const rule = RULES[id];
    text(`${rule.id}. ${rule.title}`, { size: 9.5, bold: true, gap: 1 });
    text(`Condition: ${rule.condition}`, { size: 8.5, gap: 1 });
    text(`Sources: ${rule.citations.map((c) => CITATIONS[c].url).join("; ")}`, { size: 8, color: MUTED, gap: 6 });
  }
  heading("8. Limits of this assessment");
  for (const l of LIMITATIONS) text("- " + l, { size: 8.5, gap: 3 });

  // Footers
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(`${site.name} exposure assessment. Generated ${a.generatedAt}. Not an audit opinion or a security guarantee.`, M, H - 28);
    doc.text(`${p} / ${pages}`, W - M, H - 28, { align: "right" });
  }
  return doc.output("arraybuffer");
}

/** Browser entry point. The command-line runner uses buildPdfBytes directly. */
export async function buildPdf(a: Assessment): Promise<Blob> {
  return new Blob([await buildPdfBytes(a)], { type: "application/pdf" });
}
