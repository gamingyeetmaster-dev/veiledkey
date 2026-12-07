import { expect, test, type Page } from "@playwright/test";
import {
  NEVER_SPENT,
  P2SH_MULTISIG,
  P2WPKH,
  PORTFOLIO_INPUT,
  TAPROOT,
  mockIndexers,
  runAssessment,
} from "./mock-indexer";

const row = (page: Page, address: string) =>
  page.getByTestId("results").locator("li", { has: page.locator(`[title="${address}"]`) });

test.describe("portfolio assessment", () => {
  test.beforeEach(async ({ page }) => {
    await mockIndexers(page);
    await runAssessment(page, PORTFOLIO_INPUT);
  });

  test("answers exposure and present-day exploitability as two separate questions", async ({ page }) => {
    const results = page.getByTestId("results");
    await expect(results.getByRole("heading", { name: "3 of 4 addresses have an exposed key" })).toBeVisible();
    await expect(results).toContainText("3.25000000 BTC of 8.25000000 BTC assessed");
    await expect(results).toContainText("(39.4% by value)");
    await expect(
      results.getByRole("heading", { name: "No. Not exploitable with any publicly known quantum computer today." }),
    ).toBeVisible();
    await expect(results).toContainText("Chain tip block 978,852");
    await expect(results).toContainText("Methodology 1.0.0");
    // No blended score anywhere in the result.
    await expect(results).not.toContainText(/risk score|\/100|grade/i);
  });

  test("lists every address with its classification", async ({ page }) => {
    await expect(row(page, P2WPKH.address)).toContainText("Exposed");
    await expect(row(page, P2SH_MULTISIG.address)).toContainText("Exposed");
    await expect(row(page, TAPROOT)).toContainText("Exposed");
    await expect(row(page, NEVER_SPENT)).toContainText("Not exposed");
    await expect(row(page, NEVER_SPENT)).toContainText("5.00000000");
  });

  test("shows the revealing transaction and the verified key for a spent address", async ({ page }) => {
    const r = row(page, P2WPKH.address);
    await r.getByRole("button").first().click();
    await expect(r).toContainText("Rule R3: A confirmed spend revealed the key.");
    await expect(r).toContainText("public key in the spending witness");
    await expect(r).toContainText("The revealed data was hashed in your browser and matches this address.");
    const txid = (P2WPKH.tx as { txid: string }).txid;
    await expect(r.locator(`a[href="https://mempool.space/tx/${txid}"]`)).toBeVisible();
    await expect(r.getByRole("img", { name: /^Revealed public key: 0[23][0-9a-f]{64}$/ })).toBeVisible();
    await expect(r).toContainText("matches blockstream.info");
  });

  test("shows the threshold and every key for a multisig script", async ({ page }) => {
    const r = row(page, P2SH_MULTISIG.address);
    await r.getByRole("button").first().click();
    await expect(r).toContainText("multisig redeem script (3-of-5 multisig)");
    await expect(r.getByRole("img", { name: /^Revealed public key \d of 5: / })).toHaveCount(5);
  });

  test("keeps a never-spent address veiled and says why", async ({ page }) => {
    const r = row(page, NEVER_SPENT);
    await r.getByRole("button").first().click();
    await expect(r).toContainText("No spend from this address has published its key. We found only this hash of it on-chain.");
    // "Not exposed" is not presented as proof that the key is hidden everywhere.
    await expect(r).toContainText("the same key can still be visible under another address type or off-chain");
    await expect(r.getByRole("img", { name: "Public key hidden behind a hash" })).toBeVisible();
    await expect(r.getByRole("img", { name: /Revealed public key/ })).toHaveCount(0);
  });

  test("reports a Taproot address as exposed by its script type", async ({ page }) => {
    const r = row(page, TAPROOT);
    await r.getByRole("button").first().click();
    await expect(r).toContainText("Rule R2: Taproot output key is in the locking script.");
    await expect(r.getByRole("img", { name: /^Taproot output key, read from the address: / })).toBeVisible();
  });

  test("estimates the sweep from the script types and unspent outputs", async ({ page }) => {
    // P2WPKH 1 input (110) + Taproot 1 input (99) + 3-of-5 P2SH 2 inputs (917).
    const results = page.getByTestId("results");
    await expect(results).toContainText("1,126 vbytes");
    await expect(results).toContainText("Low priority, 1 sat/vB");
    await expect(results).toContainText("0.00001126 BTC");
    await expect(results).toContainText("0.00004504 BTC");
    // The destination must hide the key, so Taproot is ruled out in the same sentence.
    await expect(results).toContainText("that hide the key behind a hash (bc1q, not Taproot bc1p)");
  });
});

test("a single address gets its finding opened straight away", async ({ page }) => {
  await mockIndexers(page);
  await runAssessment(page, NEVER_SPENT);
  const results = page.getByTestId("results");
  await expect(results.getByRole("heading", { name: "Key not exposed on-chain" })).toBeVisible();
  await expect(results).toContainText("We found only this hash of it on-chain.");
});

test("duplicates and unrecognised input are counted before anything is sent", async ({ page }) => {
  const log = await mockIndexers(page);
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(`${NEVER_SPENT}\n${NEVER_SPENT}\nnot-an-address`);
  await expect(page.locator("form")).toContainText("1 recognised, 1 not recognised, 1 duplicate ignored.");
  expect(log.requests).toHaveLength(0);
});

test("the sample link at the top of the page goes to the checker and runs the sample", async ({ page, baseURL }) => {
  const all: { url: string; body: string | null }[] = [];
  page.on("request", (r) => all.push({ url: r.url(), body: r.postData() }));
  const log = await mockIndexers(page);
  // Hold the explorers' answers, so the moment between the press and the results can be looked at.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/^https:\/\/(mempool\.space|blockstream\.info)\//, async (route) => {
    await held;
    await route.fallback();
  });

  await page.goto("/");
  const field = page.getByLabel("Bitcoin addresses to check");
  await expect(field).toHaveValue("");

  // Until the page's script has started, the link only goes to the form. Press until the sample is in the field.
  await expect(async () => {
    await page.getByRole("link", { name: "Try it with sample addresses" }).click();
    await expect(field).toHaveValue(/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa/, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });

  // While the check runs: the form is at the top of the screen and holds the keyboard's place.
  const form = page.getByRole("form", { name: "Check Bitcoin addresses" });
  await expect(form).toContainText("Reading public chain data");
  await expect(form).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  // The page scrolls smoothly, so wait for the form to arrive just under the top edge.
  const top = () => form.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await expect.poll(top).toBeLessThan(40);
  expect(await top()).toBeGreaterThanOrEqual(0);

  // A second press while it runs changes nothing.
  await page.getByRole("link", { name: "Try it with sample addresses" }).click();
  await expect(form).toContainText("Reading public chain data");
  await expect.poll(top).toBeLessThan(40);

  release();
  const results = page.getByTestId("results");
  await expect(results).toBeVisible();
  await expect(results).toBeInViewport();

  // The sample is checked like anything else: the two explorers are asked, and this site is sent nothing.
  expect(log.hosts().sort()).toEqual(["blockstream.info", "mempool.space"]);
  const own = new URL(baseURL!).host;
  expect([...new Set(all.map((r) => new URL(r.url).host))].sort()).toEqual(["blockstream.info", own, "mempool.space"].sort());
  for (const r of all.filter((r) => new URL(r.url).host === own)) expect(r.body).toBeNull();
});

// What a phone visitor reads before deciding whether to trust the page. The sizes are what is left of the
// screen inside an app's own browser: a small Android phone, a small iPhone, and the common iPhone size.
for (const [width, height, wholeLink] of [
  [360, 560, false],
  [375, 553, false],
  [390, 664, true],
] as const) {
  test(`at ${width} by ${height} the first screen says where an address goes, before it asks for one`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const promise = page.getByText("The addresses you check never reach us");
    await expect(promise).toBeInViewport({ ratio: 1 });
    const link = page.getByRole("link", { name: "Try it with sample addresses" });
    if (wholeLink) await expect(link).toBeInViewport({ ratio: 1 });
    const field = page.getByLabel("Bitcoin addresses to check");
    const [promiseBox, linkBox, fieldBox] = [await promise.boundingBox(), await link.boundingBox(), await field.boundingBox()];
    expect(promiseBox!.y).toBeLessThan(linkBox!.y);
    expect(linkBox!.y).toBeLessThan(fieldBox!.y);
  });
}
