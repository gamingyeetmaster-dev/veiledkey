import { readFileSync } from "node:fs";
import { bech32 } from "@scure/base";
import { expect, test } from "@playwright/test";
import { PORTFOLIO, PORTFOLIO_INPUT, mockIndexers, runAssessment } from "./mock-indexer";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));

// Published test vectors, never real secrets.
const coreVectors = fixture("key_io_valid.json") as [string, string, { isPrivkey: boolean; chain: string }][];
const WIF = coreVectors.find(([, , m]) => m.isPrivkey && m.chain === "main")![0];
const XPRV =
  "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
const XPUB =
  "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";
const SEED = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const RAW_KEY = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";
// BIP-38 test vector (no compression, no EC multiply).
const BIP38 = "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg";
const NUMBERED_SEED = SEED.split(" ")
  .map((w, i) => `${i + 1}. ${w[0].toUpperCase()}${w.slice(1)}`)
  .join("\n");

test("addresses are sent only to the two block explorers, never to this site", async ({ page, baseURL }) => {
  const all: { url: string; body: string | null }[] = [];
  page.on("request", (r) => all.push({ url: r.url(), body: r.postData() }));
  const log = await mockIndexers(page);
  await runAssessment(page, PORTFOLIO_INPUT);

  const own = new URL(baseURL!).host;
  const hosts = new Set(all.map((r) => new URL(r.url).host));
  expect([...hosts].sort()).toEqual(["blockstream.info", own, "mempool.space"].sort());
  expect(log.hosts().sort()).toEqual(["blockstream.info", "mempool.space"]);

  const toOwnOrigin = all.filter((r) => new URL(r.url).host === own);
  expect(toOwnOrigin.length).toBeGreaterThan(0);
  for (const r of toOwnOrigin) {
    for (const address of Object.keys(PORTFOLIO)) {
      expect(r.url).not.toContain(address);
      expect(r.body ?? "").not.toContain(address);
    }
    expect(r.body).toBeNull(); // nothing is ever posted back during an assessment
  }
});

test("requests to the explorers carry no referrer and no cookies", async ({ page }) => {
  const log = await mockIndexers(page);
  await runAssessment(page, PORTFOLIO_INPUT);
  expect(log.requests.length).toBeGreaterThan(8);
  for (const r of log.requests) {
    const headers = await r.allHeaders();
    expect(headers.referer, r.url()).toBeUndefined();
    expect(headers.cookie, r.url()).toBeUndefined();
    expect(r.method()).toBe("GET");
  }
});

test("the content security policy blocks every other destination", async ({ page }) => {
  await page.goto("/");
  const outcome = await page.evaluate(async () => {
    const violation = new Promise<string>((resolve) =>
      document.addEventListener("securitypolicyviolation", (e) => resolve(e.violatedDirective), { once: true }),
    );
    let fetched = false;
    try {
      await fetch("https://example.com/collect?a=1", { mode: "no-cors" });
      fetched = true;
    } catch {
      /* expected */
    }
    return { fetched, directive: await violation };
  });
  expect(outcome.fetched).toBe(false);
  expect(outcome.directive).toBe("connect-src");
});

test("no storage is written by an assessment", async ({ page, context }) => {
  await mockIndexers(page);
  await runAssessment(page, PORTFOLIO_INPUT);
  expect(await context.cookies()).toEqual([]);
  const stored = await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }));
  expect(stored).toEqual({ local: 0, session: 0 });
});

for (const [name, secret, warning] of [
  ["WIF private key", WIF, /private key/i],
  ["extended private key", XPRV, /private key/i],
  ["raw 32-byte private key", RAW_KEY, /private key/i],
  ["seed phrase", SEED, /seed phrase/i],
  ["numbered, capitalised seed phrase", NUMBERED_SEED, /seed phrase/i],
  ["0x-prefixed private key", `0x${RAW_KEY}`, /private key/i],
  ["BIP-38 encrypted key", BIP38, /private key/i],
  ["private key after a label and before a full stop", `key: ${WIF}.`, /private key/i],
  ["private key inside brackets", `["${WIF}"]`, /private key/i],
] as const) {
  test(`a pasted ${name} is wiped and never leaves the page`, async ({ page }) => {
    const sent: string[] = [];
    page.on("request", (r) => sent.push(r.url() + (r.postData() ?? "")));
    const log = await mockIndexers(page);
    await page.goto("/");
    const field = page.getByLabel("Bitcoin addresses to check");
    await field.fill(`bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4\n${secret}`);
    await expect(field).toHaveValue("");
    const alert = page.locator("p[role=alert]");
    await expect(alert).toContainText(warning);
    await expect(alert).toContainText(/cleared/);
    await expect(page.locator("body")).not.toContainText(secret);
    expect(log.requests).toHaveLength(0);
    expect(sent.some((s) => s.includes(secret))).toBe(false);
  });
}

test("an xpub is refused with the reason, and nothing is sent", async ({ page }) => {
  const log = await mockIndexers(page);
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(XPUB);
  await page.getByLabel("Bitcoin addresses to check").press("Control+Enter").catch(() => {});
  await page.locator("form").evaluate((f: HTMLFormElement) => f.requestSubmit());
  await expect(page.locator("p[role=alert]")).toContainText("Extended public keys (xpub, ypub, zpub) are not accepted");
  expect(log.requests).toHaveLength(0);
});

test("an entry the page does not recognise is never shown back or written into a report", async ({ page }) => {
  await mockIndexers(page);
  const odd = "Zq7mN2pX9vK4tR8wL1cY6bH3dF5gJ0sAeUiOxTnMrPyB"; // not an address, not a known secret format
  await runAssessment(page, `${Object.keys(PORTFOLIO)[0]}\n${XPUB}\n${odd}`);
  const results = page.getByTestId("results");
  await expect(results).toContainText("[extended public key not shown]");
  await expect(results).toContainText(`[${odd.length}-character entry not shown]`);
  await expect(results).not.toContainText(XPUB.slice(0, 24));
  await expect(results).not.toContainText(odd);

  for (const button of ["Download JSON", "Download CSV"]) {
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
    const text = readFileSync(await d.path(), "utf8");
    expect(text).not.toContain(XPUB.slice(0, 24));
    expect(text).not.toContain(odd);
    expect(text).toContain("entry not shown");
  }
});

test("the free check stops at its limit and points to the business offering", async ({ page }) => {
  const log = await mockIndexers(page);
  const addresses = Array.from({ length: 26 }, (_, i) => {
    const program = new Uint8Array(20).fill(i + 1);
    return bech32.encode("bc", [0, ...bech32.toWords(program)]);
  });
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(addresses.join("\n"));
  await expect(page.locator("form")).toContainText("26 addresses pasted. The free check covers 25 at a time.");
  await expect(page.locator("form button[type=submit]")).toBeDisabled();
  await expect(page.locator("form").getByRole("link", { name: /business assessment/ })).toHaveAttribute("href", "/business");
  expect(log.requests).toHaveLength(0);

  await page.getByLabel("Bitcoin addresses to check").fill(addresses.slice(0, 25).join("\n"));
  await expect(page.locator("form button[type=submit]")).toBeEnabled();
  await expect(page.locator("form button[type=submit]")).toHaveText("Check 25 addresses");
});
