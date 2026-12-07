import { expect, test } from "@playwright/test";

const PAGES = ["/", "/business", "/methodology", "/learn", "/privacy", "/terms"];

for (const path of PAGES) {
  test(`${path} has complete, unique metadata`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response!.status()).toBe(200);
    const title = await page.title();
    expect(title.length).toBeGreaterThan(15);
    expect(title.length).toBeLessThan(90);
    const description = await page.locator('meta[name="description"]').getAttribute("content");
    expect(description!.length).toBeGreaterThan(60);
    expect(description!.length).toBeLessThan(260);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(new URL(canonical!).pathname).toBe(path);
    await expect(page.locator('meta[property="og:title"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute("content", /opengraph-image/);
    await expect(page.locator('meta[name="twitter:image"]').first()).toHaveAttribute("content", /opengraph-image/);
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
    // A shared link previews the page that was shared, not the home page.
    const ogUrl = await page.locator('meta[property="og:url"]').getAttribute("content");
    expect(new URL(ogUrl!).pathname).toBe(path);
    const ogImage = await page.locator('meta[property="og:image"]').first().getAttribute("content");
    expect((await page.request.get(ogImage!.replace(/^https?:\/\/[^/]+/, ""))).headers()["content-type"]).toBe("image/png");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });
}

test("page titles and descriptions are not duplicated", async ({ page }) => {
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const path of PAGES) {
    await page.goto(path);
    titles.add(await page.title());
    descriptions.add((await page.locator('meta[name="description"]').getAttribute("content"))!);
  }
  expect(titles.size).toBe(PAGES.length);
  expect(descriptions.size).toBe(PAGES.length);
});

test("structured data parses and describes the app and its questions", async ({ page }) => {
  await page.goto("/");
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types = blocks.flatMap((b) => {
    const data = JSON.parse(b);
    return (data["@graph"] ?? [data]).map((n: { "@type": string }) => n["@type"]);
  });
  expect(types).toEqual(expect.arrayContaining(["WebApplication", "FAQPage"]));
  // Every FAQ answer in the markup is also visible on the page.
  const faq = blocks.map((b) => JSON.parse(b)).flatMap((d) => d["@graph"] ?? [d]).find((n) => n["@type"] === "FAQPage");
  expect(faq.mainEntity.length).toBeGreaterThan(3);
  for (const q of faq.mainEntity) await expect(page.getByText(q.name, { exact: true })).toHaveCount(1);
});

test("crawler files are served", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  const text = await robots.text();
  expect(text).toContain("Disallow: /api/");
  expect(text).toMatch(/Sitemap: https?:\/\/.+\/sitemap\.xml/);

  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const p of ["/business", "/learn", "/methodology", "/privacy", "/terms"]) expect(sitemap).toContain(`${p}</loc>`);

  const og = await request.get("/opengraph-image");
  expect(og.status()).toBe(200);
  expect(og.headers()["content-type"]).toContain("image/png");
  expect((await og.body()).length).toBeGreaterThan(5_000);

  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.name).toBeTruthy();
  expect((await request.get("/icon.svg")).status()).toBe(200);
});

test("unknown pages return 404", async ({ request }) => {
  expect((await request.get("/no-such-page")).status()).toBe(404);
});

test("the image optimiser, which the site does not use, is switched off", async ({ request }) => {
  expect((await request.get("/_next/image?url=%2Ficon.svg&w=64&q=75")).status()).toBe(404);
  expect((await request.get("/_next/image?url=https%3A%2F%2Fexample.com%2Fa.png&w=64&q=75")).status()).toBe(404);
});

test("security headers are sent on pages and the API", async ({ request }) => {
  for (const path of ["/", "/business", "/api/inquiry"]) {
    const h = (await request.get(path)).headers();
    const csp = h["content-security-policy"];
    expect(csp, path).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self' https://mempool.space https://blockstream.info;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["strict-transport-security"]).toContain("max-age=63072000");
    expect(h["x-powered-by"]).toBeUndefined();
  }
});

test("no page asks for a private key, seed phrase or wallet connection", async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    const labels = (await page.locator("label, input, textarea, button").allTextContents()).join(" ").toLowerCase();
    expect(labels).not.toMatch(/enter (your )?(private key|seed|recovery phrase)|connect wallet/);
  }
});
