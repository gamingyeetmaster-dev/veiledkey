import { expect, test } from "@playwright/test";

/**
 * Checks that apply to the Cloudflare build only (playwright.cloudflare.config.ts,
 * the "cloudflare" project). They run against a copy served with no delivery
 * settings, which is how the site is first deployed, before its secrets are added.
 */
test("the form says it is not connected yet, rather than pretending to send", async ({ page }) => {
  await page.goto("/business");
  await page.getByLabel("Your name").fill("Test Person");
  await page.getByLabel("Work email").fill("test.person@example.org");
  await page.getByLabel("Organisation").fill("Example Treasury Ltd");
  await page.getByLabel("Roughly how many addresses").selectOption("100 to 500");
  await page.getByLabel("Anything we should know").fill("Sent from the browser test.");
  // The endpoint refuses forms filled in faster than a person could.
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "Request an assessment" }).click();
  const notice = page.locator("form p[role=alert]");
  await expect(notice).toContainText("The request form is not connected yet.");
  await expect(notice).toContainText("Nothing was sent.");
  await expect(page.getByText("Request sent")).toHaveCount(0);
  // What was typed is kept.
  await expect(page.getByLabel("Organisation")).toHaveValue("Example Treasury Ltd");
});

test("the endpoint refuses secrets before it looks for somewhere to deliver", async ({ request }) => {
  // No client-address header is sent: Cloudflare itself refuses a request that arrives carrying one.
  const r = await request.post("/api/inquiry", {
    data: {
      name: "Test Person",
      email: "test.person@example.org",
      organisation: "Example Treasury Ltd",
      addressCount: "100 to 500",
      plan: "Portfolio report",
      // A published test vector, not a key to anything.
      message: "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ",
      website: "",
      elapsedMs: 10_000,
    },
  });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toBe("secret");
});

// Local copy only: against a deployed site this would add a visit to the real counts
// (playwright.deployed.config.ts leaves out every test whose name says "no database").
test("with no database and no key, a page view is still answered and the numbers are not given", async ({ request }) => {
  const hit = await request.post("/api/hit", {
    headers: { "sec-fetch-site": "same-origin", "content-type": "text/plain" },
    data: JSON.stringify({ p: "/" }),
  });
  expect(hit.status()).toBe(204);
  expect(hit.headers()["content-security-policy"]).toContain("default-src 'self'");
  const stats = await request.get("/api/stats", { headers: { authorization: "Bearer anything-at-all" } });
  expect(stats.status()).toBe(503);
  expect((await stats.json()).error).toBe("not_configured");
});

test("the numbers are not given to a request without the key, and a page view cannot be read back", async ({ request }) => {
  // No key is sent, so this is not a wrong-key attempt and cannot lock the owner out.
  const stats = await request.get("/api/stats");
  // 503 before a key and a database are set up, 401 after.
  expect([401, 503]).toContain(stats.status());
  const body = await stats.json();
  expect(body.ok).toBe(false);
  expect(body.days).toBeUndefined();
  expect(stats.headers()["cache-control"]).toContain("no-store");
  const read = await request.get("/api/hit");
  expect(read.status()).toBe(405);
  expect(read.headers()["allow"]).toBe("POST");
});

test("only POST reaches the endpoint, and other /api paths do not exist", async ({ request }) => {
  const get = await request.get("/api/inquiry");
  expect(get.status()).toBe(405);
  expect(get.headers()["allow"]).toBe("POST");
  expect((await request.get("/api/other")).status()).toBe(404);
});

test("an unknown address gets the site's own not-found page with a 404 status", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("link", { name: "Veiledkey" }).first()).toBeVisible();
});

test("static files carry the security headers and are not opened to other sites", async ({ request }) => {
  const home = await request.get("/");
  const script = /\/_next\/static\/[^"']+\.js/.exec(await home.text())?.[0];
  expect(script).toBeTruthy();
  for (const path of ["/robots.txt", "/sitemap.xml", "/icon.svg", script!]) {
    const h = (await request.get(path)).headers();
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["access-control-allow-origin"], path).toBeUndefined();
  }
  expect((await request.get(script!)).headers()["cache-control"]).toContain("immutable");
});

test("the social preview image is served as an image", async ({ request }) => {
  const r = await request.get("/opengraph-image");
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toBe("image/png");
  expect((await r.body()).subarray(1, 4).toString()).toBe("PNG");
});

test("clean addresses work with and without a trailing slash, and .html is not the public address", async ({ request }) => {
  expect((await request.get("/business")).status()).toBe(200);
  const slash = await request.get("/business/", { maxRedirects: 0 });
  expect([200, 301, 307, 308]).toContain(slash.status());
  const html = await request.get("/business.html", { maxRedirects: 0 });
  expect([301, 307, 308]).toContain(html.status());
});

test("a missing static file is not marked as cacheable for a year", async ({ request }) => {
  const r = await request.get("/_next/static/chunks/no-such-file.js");
  expect(r.status()).toBe(404);
  expect(r.headers()["cache-control"] ?? "").not.toContain("immutable");
});
