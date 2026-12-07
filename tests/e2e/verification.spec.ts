import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { NEVER_SPENT, PORTFOLIO, PORTFOLIO_INPUT, mockIndexers, runAssessment } from "./mock-indexer";

/**
 * Browser-level checks for the defects found by the second independent pass.
 */
const G = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const RAW_KEY = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d"; // published test vector

test.describe("results the second explorer did not confirm", () => {
  test("are flagged in the summary, on every row and in the downloads", async ({ page }) => {
    await mockIndexers(page, PORTFOLIO, { blockstream: "error" });
    await runAssessment(page, PORTFOLIO_INPUT);
    const results = page.getByTestId("results");
    await expect(results.getByTestId("cross-check-notice")).toHaveText(
      "4 of 4 results are not confirmed by a second block explorer: one explorer did not answer for 4. Treat those rows as provisional, including any shown as not exposed, and run the check again before relying on them.",
    );
    // The warning is on the collapsed rows, without opening anything.
    const row = results.locator("li", { has: page.locator(`[title="${NEVER_SPENT}"]`) });
    await expect(row).toContainText("Not exposed");
    await expect(row).toContainText("Not confirmed");
    await expect(results.getByText("Not confirmed", { exact: true })).toHaveCount(4);
    await row.getByRole("button").first().click();
    await expect(row).toContainText("blockstream.info did not answer, so this row rests on mempool.space alone.");

    const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download JSON" }).click()]);
    const report = JSON.parse(readFileSync(await d.path(), "utf8"));
    expect(report.crossCheck).toMatchObject({ matched: 0, differed: 0, unavailable: 4, notCompared: 0 });
    expect(report.crossCheck.notice).toMatch(/not confirmed by a second block explorer/);
  });

  test("are not flagged when the two explorers agree", async ({ page }) => {
    await mockIndexers(page);
    await runAssessment(page, PORTFOLIO_INPUT);
    const results = page.getByTestId("results");
    await expect(results.getByTestId("cross-check-notice")).toHaveCount(0);
    await expect(results.getByText("Not confirmed", { exact: true })).toHaveCount(0);
  });

  test("a check made without the second explorer says so", async ({ page }) => {
    const log = await mockIndexers(page);
    await page.goto("/");
    await page.getByLabel("Bitcoin addresses to check").fill(NEVER_SPENT);
    await page.getByLabel("Cross-check with a second block explorer").uncheck();
    await page.locator("form button[type=submit]").click();
    const results = page.getByTestId("results");
    await expect(results.getByTestId("cross-check-notice")).toHaveText(
      "These results come from one block explorer. They were not compared with a second one.",
    );
    expect(log.hosts()).toEqual(["mempool.space"]);
  });
});

test.describe("entering a public key by hand", () => {
  test("typing passes through private-key length without losing the field, and nothing is checked meanwhile", async ({ page }) => {
    const log = await mockIndexers(page);
    await page.goto("/");
    const field = page.getByLabel("Bitcoin addresses to check");
    const submit = page.locator("form button[type=submit]");
    const alert = page.locator("p[role=alert]");

    await field.pressSequentially(G.slice(0, 64));
    await expect(field).toHaveValue(G.slice(0, 64));
    await expect(alert).toContainText("could be a private key, so it will not be checked");
    await expect(submit).toBeDisabled();
    expect(log.requests).toHaveLength(0);

    await field.pressSequentially(G.slice(64));
    await expect(field).toHaveValue(G);
    await expect(alert).toHaveCount(0);
    await expect(submit).toBeEnabled();
  });

  test("a pasted string of private-key length is still cleared", async ({ page }) => {
    const log = await mockIndexers(page);
    await page.goto("/");
    const field = page.getByLabel("Bitcoin addresses to check");
    await field.fill(RAW_KEY);
    await expect(field).toHaveValue("");
    await expect(page.locator("p[role=alert]")).toContainText(/cleared/);
    expect(log.requests).toHaveLength(0);
  });

  test("replacing a typed key with a pasted string of the same length clears the field", async ({ page }) => {
    const log = await mockIndexers(page);
    await page.goto("/");
    const field = page.getByLabel("Bitcoin addresses to check");
    await field.pressSequentially(G.slice(0, 64));
    await expect(field).toHaveValue(G.slice(0, 64));
    // Deleting a character is typing too: the field is kept, and still held.
    await field.press("Backspace");
    await expect(field).toHaveValue(G.slice(0, 63));
    await expect(page.locator("form button[type=submit]")).toBeDisabled();
    // The whole value replaced in one step is not typing, however close its length is to what was there.
    await field.fill(RAW_KEY);
    await expect(field).toHaveValue("");
    await expect(page.locator("p[role=alert]")).toContainText(/cleared/);
    expect(log.requests).toHaveLength(0);
  });

  test("a 0x-prefixed public key is accepted", async ({ page }) => {
    await mockIndexers(page);
    await runAssessment(page, `0x${G}`);
    await expect(page.getByTestId("results")).toContainText("Not classified");
  });
});

test("a mistyped address is not repeated back, and is identified by its place in the list", async ({ page }) => {
  await mockIndexers(page);
  const typo = NEVER_SPENT.slice(0, -1) + (NEVER_SPENT.endsWith("C") ? "D" : "C");
  await runAssessment(page, `${NEVER_SPENT}\n${typo}`);
  const results = page.getByTestId("results");
  await expect(results).toContainText(`Entry 2, [${typo.length}-character entry not shown]: Checksum does not match`);
  await expect(results).not.toContainText(typo);
  for (const button of ["Download JSON", "Download CSV"]) {
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
    expect(readFileSync(await d.path(), "utf8")).not.toContain(typo);
  }
});

test("an address that happens to contain 'prv' is checked like any other", async ({ page }) => {
  const addresses = [
    "bc1q9af7l7g2cyec4pkprv3ysx7c05p74a2fwaent3",
    "1AusDsoprvepSCkqg933c8XM2D1Txh7AGr",
    "3EDHYyz9zprv8PF1fwxkAzXfZpFH17iVGM",
    "bc1p6wq2fdxxp7axfdgaqwagzaasthsprvf2g8z7f24zc93eja2s38hqdacjdj",
  ];
  await mockIndexers(page, {});
  await page.goto("/");
  const field = page.getByLabel("Bitcoin addresses to check");
  await field.fill(addresses.join("\n"));
  await expect(field).toHaveValue(addresses.join("\n"));
  await expect(page.locator("p[role=alert]")).toHaveCount(0);
  await expect(page.locator("form")).toContainText("4 recognised");
});
