import { expect, test } from "@playwright/test";

/**
 * Runs against a copy of the site built with no way to deliver an inquiry
 * (the "unconfigured" project in playwright.config.ts). The site must say so
 * rather than collect details that go nowhere.
 */
test("the business page does not show a form it cannot deliver", async ({ page }) => {
  await page.goto("/business");
  await expect(page.getByText("Assessment requests are not open yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request an assessment" })).toHaveCount(0);
  await expect(page.getByLabel("Work email")).toHaveCount(0);
  // The plans and the free checker are still offered.
  await expect(page.getByRole("link", { name: "Check addresses now" })).toBeVisible();
});

test("the endpoint reports that nothing is connected rather than pretending", async ({ request }) => {
  const r = await request.post("/api/inquiry", {
    headers: { "x-real-ip": "198.51.100.200" },
    data: {
      name: "Test Person",
      email: "test.person@example.org",
      organisation: "Example Treasury Ltd",
      addressCount: "100 to 500",
      plan: "Portfolio report",
      message: "",
      website: "",
      elapsedMs: 10_000,
    },
  });
  expect(r.status()).toBe(503);
  expect((await r.json()).error).toBe("not_configured");
  expect(r.headers()["cache-control"]).toBe("no-store");
});

test("the privacy page still gives a way to ask for deletion", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("article")).toContainText("To have an inquiry deleted");
});
