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
    await expect(results).toContainText("Methodology 1.0.1");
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

test("the sample button fills the checker and runs it, asking only the two explorers", async ({ page, baseURL }) => {
  const all: { url: string; body: string | null }[] = [];
  page.on("request", (r) => all.push({ url: r.url(), body: r.postData() }));
  const log = await mockIndexers(page);
  await page.goto("/");
  const field = page.getByLabel("Bitcoin addresses to check");
  await expect(field).toHaveValue("");

  // The button works once the page's script has started, so press until the sample is in the field.
  await expect(async () => {
    await page.getByRole("button", { name: "Try a sample" }).click();
    await expect(field).toHaveValue(/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa/, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });

  const results = page.getByTestId("results");
  await expect(results).toBeVisible();
  await expect(results).toBeInViewport();
  await expect(results.getByRole("heading", { name: /of 5 addresses/ })).toBeVisible();

  expect(log.hosts().sort()).toEqual(["blockstream.info", "mempool.space"]);
  const own = new URL(baseURL!).host;
  expect([...new Set(all.map((r) => new URL(r.url).host))].sort()).toEqual(["blockstream.info", own, "mempool.space"].sort());
  for (const r of all.filter((r) => new URL(r.url).host === own)) expect(r.body).toBeNull();
});

// What a phone visitor has in front of them before scrolling. The sizes are what is left of the screen
// inside an app's own browser: a small Android phone, a small iPhone, and the common iPhone size.
for (const [width, height] of [
  [360, 560],
  [375, 553],
  [390, 664],
] as const) {
  test(`at ${width} by ${height} the first screen holds the checker and says where an address goes`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
    // The sample button and the promise are there, whole, with at least half of the box an address is pasted into.
    await expect(page.getByRole("button", { name: "Try a sample" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("never to us")).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel("Bitcoin addresses to check")).toBeInViewport({ ratio: 0.5 });
  });
}

test("on a wide screen the checker sits beside the headline and the results take the full width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockIndexers(page);
  await page.goto("/");
  const heading = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  const form = (await page.getByRole("form", { name: "Check Bitcoin addresses" }).boundingBox())!;
  expect(form.x).toBeGreaterThan(heading.x + heading.width - 1);
  expect(form.y).toBeLessThan(heading.y + heading.height);
  await expect(page.getByRole("button", { name: "Check exposure" })).toBeInViewport({ ratio: 1 });

  await page.getByLabel("Bitcoin addresses to check").fill(PORTFOLIO_INPUT);
  await page.locator("form button[type=submit]").click();
  await page.getByTestId("results").waitFor();
  // Both boxes are read in one go, in page coordinates, so the scroll to the results cannot come between them.
  const after = await page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
    };
    return {
      heading: box(document.querySelector("h1")!),
      form: box(document.querySelector("form#check")!),
      results: box(document.querySelector('[data-testid="results"]')!),
    };
  });
  expect(after.results.x).toBeLessThanOrEqual(after.heading.x + 1);
  expect(after.results.width).toBeGreaterThan(after.form.width * 1.6);
  expect(after.results.y).toBeGreaterThanOrEqual(after.form.y + after.form.height);
  // The form says so, for someone who cannot see the page move.
  await expect(page.locator("form#check")).toContainText("Check finished. The results are below.");
});

test("each December announcement is linked, with what it does not say beside what it does", async ({ page }) => {
  await page.goto("/");
  const news = page.getByRole("region", { name: "What was announced in December 2026" });
  await expect(news.getByRole("listitem")).toHaveCount(3);
  const links = await news.getByRole("link").evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
  expect(links).toEqual([
    "https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities",
    "https://blog.google/security/keeping-https-connections-safe-in-chrome/",
    "https://delvingbitcoin.org/t/joint-statement-on-post-quantum-signature-prioritization/3166",
  ]);
  // Each link says whose statement it is.
  expect(await news.getByRole("link").allInnerTexts()).toEqual(["The agencies’ statement", "Google’s post", "The developers’ statement"]);
  // The page says what is not known as plainly as what was announced.
  await expect(news).toContainText("They see no “immediate and widespread threat”");
  await expect(news).toContainText("not aware of any concrete attacks");
  await expect(news).toContainText("Its post does not mention Bitcoin");
  // The sentence under the headline quotes the agencies exactly and says they named no algorithm.
  const lead = page.locator("h1 + p");
  await expect(lead).toContainText("“impact the security of some cryptography currently in use”");
  await expect(lead).toContainText("They named no algorithm.");
  await expect(lead.getByRole("link")).toHaveAttribute("href", /cisa\.gov/);
});

test("with nothing recognisable in the box, the form says why", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill("not-an-address");
  await expect(page.locator("form#check")).toContainText("Not recognised:");
  await expect(page.locator("form button[type=submit]")).toBeDisabled();
});
