import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { NEVER_SPENT, P2SH_MULTISIG, P2WPKH, PORTFOLIO_INPUT, mockIndexers, runAssessment } from "./mock-indexer";

async function download(page: Page, button: string) {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}

test.beforeEach(async ({ page }) => {
  await mockIndexers(page);
  await runAssessment(page, PORTFOLIO_INPUT);
});

test("the JSON report carries findings, evidence, rules, sources and limits", async ({ page }) => {
  const { name, bytes } = await download(page, "Download JSON");
  expect(name).toMatch(/^key-exposure-\d{4}-\d{2}-\d{2}-block-978852\.json$/);
  const report = JSON.parse(bytes.toString("utf8"));
  expect(report.methodologyVersion).toBe("1.0.0");
  expect(report.chainTip.height).toBe(978852);
  expect(report.summary.totalSats).toBe(825_000_000);
  expect(report.summary.exposedSats).toBe(325_000_000);
  expect(report.findings).toHaveLength(4);

  const spent = report.findings.find((f: { input: string }) => f.input === P2WPKH.address);
  expect(spent.exposure).toBe("exposed_spent");
  expect(spent.rule).toBe("R3");
  expect(spent.evidence.txid).toBe((P2WPKH.tx as { txid: string }).txid);
  expect(spent.evidence.verified).toBe(true);
  expect(spent.evidence.publicKeys).toHaveLength(1);
  expect(spent.crossCheck.status).toBe("match");

  const multisig = report.findings.find((f: { input: string }) => f.input === P2SH_MULTISIG.address);
  expect(multisig.evidence.threshold).toEqual({ m: 3, n: 5 });

  const safe = report.findings.find((f: { input: string }) => f.input === NEVER_SPENT);
  expect(safe.exposure).toBe("not_exposed");
  expect(safe.evidence).toBeNull();
  expect(safe.exposedSats).toBe(0);

  expect(report.presentDayExploitability.statement).toMatch(/^Not exploitable with any publicly known quantum computer/);
  expect(report.presentDayExploitability.citations.length).toBeGreaterThan(0);
  for (const rule of report.rules) {
    expect(rule.citations.length).toBeGreaterThan(0);
    for (const c of rule.citations) expect(c.url).toMatch(/^https:\/\//);
  }
  expect(report.limitations.length).toBeGreaterThan(3);
  expect(report.remediation.totalVbytes).toBe(1126);
  // The plan is ordered by exposed balance, largest first.
  const order = report.remediation.lines.map((l: { exposedSats: number }) => l.exposedSats);
  expect(order).toEqual([...order].sort((x: number, y: number) => y - x));
  expect(order[0]).toBe(200_000_000);
});

test("the CSV report has one row per address", async ({ page }) => {
  const { name, bytes } = await download(page, "Download CSV");
  expect(name).toMatch(/\.csv$/);
  const lines = bytes.toString("utf8").trim().split("\r\n");
  // The header is the first line, so spreadsheets and scripts read the file without skipping anything.
  const header = lines[0].split(",");
  expect(header).toHaveLength(22);
  expect(header.slice(0, 7)).toEqual(["input", "status", "script_type", "exposure", "rule", "balance_btc", "exposed_btc"]);
  expect(header.slice(-4)).toEqual([
    "exploitable_with_known_quantum_computer_today",
    "methodology_version",
    "chain_tip_height",
    "generated_at",
  ]);
  expect(lines.slice(1)).toHaveLength(4);
  const safe = lines.find((l) => l.startsWith(NEVER_SPENT))!;
  expect(safe).toContain(",assessed,P2PKH,Key not exposed on-chain,R5,5.00000000,0.00000000,");
  expect(lines.find((l) => l.startsWith(P2WPKH.address))).toContain("1.00000000,1.00000000");
  // Every row states the present-day answer, the methodology version and the block height.
  for (const row of lines.slice(1)) expect(row).toMatch(/,no,1\.0\.0,978852,\d{4}-\d{2}-\d{2}T[^,]+$/);
});

test("the PDF report is a real PDF built in the browser", async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  const { name, bytes } = await download(page, "Download PDF");
  expect(name).toMatch(/^key-exposure-\d{4}-\d{2}-\d{2}-block-978852\.pdf$/);
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(8_000);
  expect(bytes.subarray(-32).toString("latin1")).toContain("%%EOF");
  // Building it needs code from this site only.
  const site = new URL(baseURL!).hostname;
  for (const url of requests) expect(new URL(url).hostname).toBe(site);
});
