import { devices, expect, test, type Page } from "@playwright/test";
import { PORTFOLIO, PORTFOLIO_INPUT, mockIndexers } from "./mock-indexer";
import { TEST_STATS_KEY } from "./stats-key";

/**
 * The site's own visit counter, on the Cloudflare build (the "visits" project
 * of playwright.cloudflare.config.ts). The main test copy counts into a local
 * database that starts empty on every run, so the totals read back below are
 * this file's own. The tests run in order.
 *
 * A page in a browser driven by a program does not report itself, which keeps
 * every other test out of the counts. These tests switch that off to stand in
 * for a person's browser.
 */
test.describe.configure({ mode: "serial" });

const asAPerson = (page: Page) =>
  page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));

const numbers = async (page: Page) => {
  const r = await page.request.get("/api/stats?days=1", { headers: { authorization: `Bearer ${TEST_STATS_KEY}` } });
  expect(r.status()).toBe(200);
  return (await r.json()) as {
    days: { visitors: number; views: number }[];
    pages: { label: string; n: number }[];
    sources: { label: string; n: number }[];
    referrers: { label: string; n: number }[];
    checks: { label: string; n: number }[];
    checkers: { label: string; n: number }[];
  };
};

test("a browser driven by a program is not counted", async ({ page }) => {
  const hits: string[] = [];
  page.on("request", (r) => r.url().endsWith("/api/hit") && hits.push(r.url()));
  await page.goto("/");
  await page.getByRole("link", { name: "Methodology" }).first().click();
  await expect(page).toHaveURL(/\/methodology$/);
  await page.waitForTimeout(500);
  expect(hits).toEqual([]);
  expect((await numbers(page)).days[0]).toEqual({ day: expect.any(String), visitors: 0, views: 0, checks: 0, checkers: 0 });
});

test("a page a person opens reports itself once, the link's tag leaves the address bar, and Back still works", async ({ page, baseURL }) => {
  await asAPerson(page);
  const sent: { body: string | null; status: number | undefined }[] = [];
  page.on("requestfinished", async (r) => {
    if (r.url().endsWith("/api/hit")) sent.push({ body: r.postData(), status: (await r.response())?.status() });
  });

  await page.goto("/?x=a%20b&via=Test-Tag&flag#check");
  await expect.poll(() => sent.length).toBe(1);
  expect(JSON.parse(sent[0].body!)).toEqual({ p: "/", v: "test-tag" });
  expect(sent[0].status).toBe(204);
  // Only the tag is taken out. The rest of the address is left exactly as it was written.
  await expect(page).toHaveURL(`${baseURL}/?x=a%20b&flag#check`);

  // Moving to another page reports that page, and nothing about where the visit started.
  await page.getByRole("link", { name: "For business" }).first().click();
  await expect(page).toHaveURL(/\/business$/);
  await expect.poll(() => sent.length).toBe(2);
  expect(JSON.parse(sent[1].body!)).toEqual({ p: "/business" });

  // Back returns to the first page itself, not just to its address.
  await page.goBack();
  await expect(page).toHaveURL(`${baseURL}/?x=a%20b&flag#check`);
  await expect(page.getByLabel("Bitcoin addresses to check")).toBeVisible();
  await expect(page.getByLabel("Work email")).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(3);
  expect(JSON.parse(sent[2].body!)).toEqual({ p: "/" });
  await page.goForward();
  await expect(page.getByLabel("Work email")).toBeVisible();
  await expect.poll(() => sent.length).toBe(4);

  const stats = await numbers(page);
  expect(stats.days[0]).toMatchObject({ visitors: 1, views: 4 });
  expect(stats.pages).toEqual([
    { label: "/", n: 2 },
    { label: "/business", n: 2 },
  ]);
  expect(stats.sources).toEqual([{ label: "test-tag", n: 1 }]);
  expect(stats.referrers).toEqual([{ label: "direct or unknown", n: 1 }]);
});

test("a check sends the site nothing while it runs, and one word when it finishes", async ({ page, baseURL, context }) => {
  await asAPerson(page);
  const all: { url: string; body: string | null }[] = [];
  page.on("request", (r) => all.push({ url: r.url(), body: r.postData() }));
  await mockIndexers(page);
  // Hold the explorers' answers, so there is a stretch of time in which the check is running.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/^https:\/\/(mempool\.space|blockstream\.info)\//, async (route) => {
    await held;
    await route.fallback();
  });
  const own = new URL(baseURL!).host;
  const hits = () => all.filter((r) => r.url.endsWith("/api/hit"));

  await page.goto("/");
  await expect.poll(() => hits().length).toBe(1);
  const before = all.length;

  await page.getByLabel("Bitcoin addresses to check").fill(PORTFOLIO_INPUT);
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("form")).toContainText("Reading public chain data");
  await page.waitForTimeout(500);
  // While it runs: the explorers have been asked, and this site has been sent nothing at all.
  const during = all.slice(before);
  expect(during.some((r) => new URL(r.url).host === "mempool.space")).toBe(true);
  for (const r of during.filter((x) => new URL(x.url).host === own)) {
    expect(r.body, r.url).toBeNull();
    expect(r.url).not.toContain("/api/");
  }
  expect(hits()).toHaveLength(1);

  release();
  await page.getByTestId("results").waitFor();
  // When it finishes: one message, holding one word.
  await expect.poll(() => hits().length).toBe(2);
  await page.waitForTimeout(500);
  expect(hits()).toHaveLength(2);
  expect(JSON.parse(hits()[0].body!)).toEqual({ p: "/" });
  expect(hits()[1].body).toBe('{"c":"own"}');
  // Nothing else with anything in it goes to this site, and no address goes to it in any form.
  const withBody = all.filter((r) => new URL(r.url).host === own && r.body !== null);
  expect(withBody).toHaveLength(2);
  for (const r of all.filter((x) => new URL(x.url).host === own)) {
    for (const address of Object.keys(PORTFOLIO)) {
      expect(r.url).not.toContain(address);
      expect(r.body ?? "").not.toContain(address);
    }
  }

  // The sample is reported as the sample.
  await page.getByRole("button", { name: "Try a sample" }).click();
  await page.getByTestId("results").waitFor();
  await expect.poll(() => hits().length).toBe(3);
  expect(hits()[2].body).toBe('{"c":"sample"}');

  // Counting needs no cookie and no storage.
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });

  // One person ran two checks, one of them on addresses of their own.
  const stats = await numbers(page);
  expect(stats.checks).toEqual([
    { label: "own", n: 1 },
    { label: "sample", n: 1 },
  ]);
  expect(stats.checkers).toEqual([
    { label: "any", n: 1 },
    { label: "own", n: 1 },
  ]);
});

test("a browser driven by a program does not report its checks", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => r.url().endsWith("/api/hit") && sent.push(r.postData() ?? ""));
  await mockIndexers(page);
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(PORTFOLIO_INPUT);
  await page.locator("form button[type=submit]").click();
  await page.getByTestId("results").waitFor();
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
});

test("the statistics page shows the numbers to the key, and to nobody else", async ({ page, request }) => {
  expect((await request.get("/api/stats")).status()).toBe(401);
  expect((await request.get("/api/stats", { headers: { authorization: "Bearer wrong-key-entirely" } })).status()).toBe(401);

  await page.goto("/stats");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.getByTestId("stats")).toHaveCount(0);

  // A key the server could never accept is not sent at all.
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/stats") && asked.push(r.url()));
  for (const unusable of ["too-short", "clé-avec-des-accents", "has a space in it"]) {
    await page.getByLabel("Statistics key").fill(unusable);
    await page.getByRole("button", { name: "Show the numbers" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("That key is not right.");
  }
  expect(asked).toEqual([]);

  await page.getByLabel("Statistics key").fill("wrong-key-entirely");
  await page.getByRole("button", { name: "Show the numbers" }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("That key is not right.");
  await expect(page.getByTestId("stats")).toHaveCount(0);
  expect(asked).toHaveLength(1);

  await page.getByLabel("Statistics key").fill(TEST_STATS_KEY);
  await page.getByRole("button", { name: "Show the numbers" }).click();
  const stats = page.getByTestId("stats");
  await expect(stats).toBeVisible();
  await expect(page.locator("p[role=alert]")).toHaveCount(0);
  // The two tests above showed five pages in one browser on one address: one visitor, five views.
  await expect(stats.getByText("Today").locator("xpath=..")).toHaveText(/^Today1visitor, 5 page views$/);
  await expect(stats.getByText("Yesterday").locator("xpath=..")).toHaveText(/^Yesterday0visitors, 0 page views$/);
  await expect(stats.getByRole("row", { name: /Home and checker/ })).toContainText("3");
  await expect(stats.getByRole("row", { name: /For business/ })).toContainText("2");
  await expect(stats.getByRole("row", { name: /test-tag/ })).toContainText("1");
  // The check counts made by the test before this one.
  const checks = stats.getByTestId("checks");
  await expect(checks.getByText("People who ran a check").locator("xpath=..")).toContainText(/People who ran a check1Counted/);
  await expect(checks.getByText("Checks finished").locator("xpath=..")).toContainText("1 on addresses people entered, 1 of the sample.");

  // The chart is one stop for the keyboard, and the arrow keys read it a day at a time.
  const chart = stats.getByRole("group", { name: /Visitors per day/ });
  await chart.focus();
  await expect(stats.getByRole("status")).toBeEmpty();
  // The first press reads the latest day.
  await page.keyboard.press("ArrowLeft");
  await expect(stats.getByRole("status")).toContainText("1 visitor, 5 page views");
  await page.keyboard.press("ArrowLeft");
  await expect(stats.getByRole("status")).toContainText("0 visitors");
  await page.keyboard.press("End");
  await expect(stats.getByRole("status")).toContainText("1 visitor");
  await page.keyboard.press("Home");
  await expect(stats.getByRole("status")).toContainText("0 visitors");
  await page.keyboard.press("Tab");
  await expect(stats.getByRole("status")).toBeEmpty();
  await expect(stats.getByText("Show every day as a table")).toBeFocused();

  await stats.getByRole("button", { name: "7 days" }).click();
  await expect(stats.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
  // One tile for the week, not two.
  await expect(stats.getByText("Last 7 days")).toHaveCount(1);
  await expect(stats.getByText("Last 30 days")).toHaveCount(0);

  // On a phone, ninety days still have bars wide enough to see, and nothing spills off the page.
  await page.setViewportSize({ width: 375, height: 800 });
  await stats.getByRole("button", { name: "90 days" }).click();
  await expect(stats.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "true");
  const bar = await chart.locator("li").first().boundingBox();
  expect(bar!.width).toBeGreaterThanOrEqual(6.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // The plot scrolls sideways only, and reading a day with the keyboard keeps its line whole and on the screen.
  expect(await chart.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await chart.focus();
  for (const key of ["End", "Home", "ArrowRight"]) {
    await page.keyboard.press(key);
    const line = await stats.getByRole("status").boundingBox();
    expect(line!.x).toBeGreaterThanOrEqual(0);
    expect(line!.x + line!.width).toBeLessThanOrEqual(375);
  }

  // The page keeps the key in memory only.
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });
});

test("on a phone, the chart opens at the latest days and a tap reads the day under the finger", async ({ browser, baseURL }) => {
  const phone = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  const page = await phone.newPage();
  await page.goto("/stats");
  await page.getByLabel("Statistics key").fill(TEST_STATS_KEY);
  await page.getByRole("button", { name: "Show the numbers" }).tap();
  const stats = page.getByTestId("stats");
  await stats.getByRole("button", { name: "90 days" }).tap();
  await expect(stats.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "true");

  const chart = stats.getByRole("group", { name: /Visitors per day/ });
  const status = stats.getByRole("status");
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  // Ninety days are wider than the screen. The latest are the ones in view.
  await expect.poll(() => chart.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft)).toBeLessThan(2);
  const bars = chart.locator("li");
  await expect(bars).toHaveCount(90);

  await bars.nth(89).tap();
  await expect(status).toContainText(`1 visitor, 5 page views, ${today}`);
  const scrolledTo = await page.evaluate(() => window.scrollY);
  // An earlier day that is on the screen: the tap reads that day and moves nothing.
  const before = await chart.evaluate((el) => el.scrollLeft);
  await bars.nth(80).tap();
  await expect(status).toContainText("0 visitors, 0 page views");
  await expect(status).not.toContainText(today);
  expect(await chart.evaluate((el) => el.scrollLeft)).toBe(before);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolledTo);
  // A second tap on the first bar reads it again, not nothing.
  await bars.nth(89).tap();
  await expect(status).toContainText(today);

  const line = await status.boundingBox();
  const width = page.viewportSize()!.width;
  expect(line!.x).toBeGreaterThanOrEqual(0);
  expect(line!.x + line!.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await phone.close();
});

test("the statistics page is not in the sitemap, and is not itself counted", async ({ page, request }) => {
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("stats");
  await asAPerson(page);
  const hits: string[] = [];
  page.on("request", (r) => r.url().endsWith("/api/hit") && hits.push(r.url()));
  await page.goto("/stats");
  await page.waitForTimeout(500);
  expect(hits).toEqual([]);
});

// Last, so the page views it adds are in nobody else's totals.
test("leaving the page stops a check, and a stopped check is not counted", async ({ page }) => {
  await asAPerson(page);
  const sent: string[] = [];
  page.on("request", (r) => r.url().endsWith("/api/hit") && sent.push(r.postData() ?? ""));
  await mockIndexers(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const explorers: string[] = [];
  await page.route(/^https:\/\/(mempool\.space|blockstream\.info)\//, async (route) => {
    explorers.push(route.request().url());
    await held;
    await route.fallback().catch(() => {});
  });
  const before = await numbers(page);

  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(PORTFOLIO_INPUT);
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("form")).toContainText("Reading public chain data");
  // Mid-check, the visitor follows a link to another page of the site.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Learn" }).click();
  await expect(page).toHaveURL(/\/learn\/?$/);
  const asked = explorers.length;
  release();
  await page.waitForTimeout(800);

  // The two pages reported themselves. No check was reported, and the explorers were asked nothing more.
  expect(sent.map((body) => JSON.parse(body))).toEqual([{ p: "/" }, { p: "/learn" }]);
  expect(explorers).toHaveLength(asked);
  const after = await numbers(page);
  expect(after.checks).toEqual(before.checks);
  expect(after.checkers).toEqual(before.checkers);
});
