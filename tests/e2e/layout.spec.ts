import { expect, test } from "@playwright/test";
import { PORTFOLIO_INPUT, mockIndexers, runAssessment } from "./mock-indexer";

const PAGES = ["/", "/business", "/methodology", "/learn", "/privacy", "/terms", "/stats"];

for (const path of PAGES) {
  test(`${path} renders without errors or sideways scrolling`, async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(scroll).toBeLessThanOrEqual(client);
    expect(problems).toEqual([]);
  });
}

test("results fit the screen with a finding opened", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await mockIndexers(page);
  await runAssessment(page, PORTFOLIO_INPUT);
  const rows = page.getByTestId("results").locator("li button[aria-expanded]");
  for (let i = 0; i < (await rows.count()); i++) {
    await rows.nth(i).click();
    await expect(rows.nth(i)).toHaveAttribute("aria-expanded", "true");
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(scroll, `row ${i}`).toBeLessThanOrEqual(client);
  }
  expect(problems).toEqual([]);
});

test("the checker can be used with the keyboard alone", async ({ page }) => {
  await mockIndexers(page);
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const field = page.getByLabel("Bitcoin addresses to check");
  await field.focus();
  await page.keyboard.type("1LdRcdxfbSnmCYYNdeYpUnztiYzVfBEQeC");
  await page.keyboard.press("Tab");
  await expect(page.locator("form button[type=submit]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("results")).toBeVisible();
});
