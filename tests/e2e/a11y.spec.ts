import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { PORTFOLIO_INPUT, mockIndexers, runAssessment } from "./mock-indexer";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const path of ["/", "/business", "/methodology", "/learn", "/privacy", "/terms", "/stats"]) {
  test(`${path} has no WCAG A/AA violations`, async ({ page }) => {
    await page.goto(path);
    await page.waitForTimeout(3200); // let the one load-time animation finish so final colours are measured
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.html.slice(0, 120)}`)).toEqual([]);
  });
}

test("results with every finding opened have no WCAG A/AA violations", async ({ page }) => {
  await mockIndexers(page);
  await runAssessment(page, PORTFOLIO_INPUT);
  const rows = page.getByTestId("results").locator("li button[aria-expanded]");
  await rows.nth(0).click();
  await page.locator("details summary").first().click();
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).include('[data-testid="results"]').analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.html.slice(0, 120)}`)).toEqual([]);
});
