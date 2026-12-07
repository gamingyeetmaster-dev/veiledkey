import { expect, test } from "@playwright/test";
import { NEVER_SPENT, P2WPKH, PORTFOLIO, PORTFOLIO_INPUT, mockIndexers, runAssessment } from "./mock-indexer";

test("falls back to the second explorer when the first is rate-limiting", async ({ page }) => {
  await mockIndexers(page, PORTFOLIO, { mempool: "rate-limited" });
  await runAssessment(page, PORTFOLIO_INPUT);
  const results = page.getByTestId("results");
  await expect(results.getByRole("heading", { name: "3 of 4 addresses have an exposed key" })).toBeVisible();
  const row = results.locator("li", { has: page.locator(`[title="${P2WPKH.address}"]`) });
  await row.getByRole("button").first().click();
  await expect(row).toContainText("blockstream.info, mempool.space unavailable");
  await expect(row).toContainText("The revealed data was hashed in your browser and matches this address.");
});

test("says so plainly when neither explorer can be read, and totals nothing", async ({ page }) => {
  await mockIndexers(page, PORTFOLIO, { mempool: "error", blockstream: "error" });
  await runAssessment(page, NEVER_SPENT);
  const results = page.getByTestId("results");
  await expect(results.getByRole("heading", { name: "Not assessed" })).toBeVisible();
  await expect(results).toContainText("could not read chain data");
  await expect(results).toContainText("Chain tip unavailable.");
  await expect(results).not.toContainText("exposed key");
  await expect(results.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
});

test("rejects implausible explorer data instead of reporting it", async ({ page }) => {
  // More spent than was ever funded cannot be true; the row must not be classified.
  await mockIndexers(page, {
    [NEVER_SPENT]: { stats: { funded: 1, fundedSum: 100, spent: 5, spentSum: 900 } },
  });
  await runAssessment(page, NEVER_SPENT);
  const results = page.getByTestId("results");
  await expect(results.getByRole("heading", { name: "Not assessed" })).toBeVisible();
  await expect(results).not.toContainText("Key exposed");
});

test("explains what is wrong with input it cannot read", async ({ page }) => {
  const log = await mockIndexers(page);
  await page.goto("/");
  // A valid address with one character changed fails its checksum.
  await page.getByLabel("Bitcoin addresses to check").fill("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5");
  await page.locator("form").evaluate((f: HTMLFormElement) => f.requestSubmit());
  await expect(page.locator("p[role=alert]")).toContainText(/Nothing to check: .*checksum/i);
  expect(log.requests).toHaveLength(0);
});

test("a run can be stopped", async ({ page }) => {
  await page.route("https://mempool.space/**", () => {
    /* never answers */
  });
  await page.route("https://blockstream.info/**", () => {
    /* never answers */
  });
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(NEVER_SPENT);
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("form")).toContainText("Reading public chain data");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.locator("form button[type=submit]")).toBeEnabled();
  await expect(page.getByTestId("results")).toHaveCount(0);
});
