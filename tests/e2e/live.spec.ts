import { expect, test } from "@playwright/test";

/** Talks to the real block explorers. Run with LIVE=1. */
test.skip(!process.env.LIVE, "set LIVE=1 to run against mempool.space and blockstream.info");

test("the sample assessment works against the live explorers", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const hosts = new Set<string>();
  page.on("request", (r) => hosts.add(new URL(r.url()).hostname));
  await page.goto("/");
  await page.getByRole("button", { name: "Run a sample with public addresses" }).click();
  const results = page.getByTestId("results");
  await results.waitFor({ timeout: 90_000 });
  await expect(results.getByRole("heading", { name: /of 5 addresses have an exposed key/ })).toBeVisible();
  // The genesis coinbase key is a pay-to-public-key output: exposed by its script, always.
  const genesis = results.locator("li", { has: page.locator('[title^="04678afdb0fe5548"]') });
  await expect(genesis).toContainText("Exposed");
  // The address made from the same key has never spent, but is linked to the exposed key (rule R7).
  const sameKey = results.locator("li", { has: page.locator('[title="1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"]') });
  await expect(sameKey).toContainText("Exposed");
  const dormant = results.locator("li", { has: page.locator('[title="1LdRcdxfbSnmCYYNdeYpUnztiYzVfBEQeC"]') });
  await expect(dormant).toContainText("Not exposed");
  await expect(results).toContainText(/Chain tip block \d{3},\d{3}/);
  // Nothing was contacted but this site and the two explorers.
  expect([...hosts].sort()).toEqual(["blockstream.info", "mempool.space", new URL(baseURL!).hostname].sort());
});
