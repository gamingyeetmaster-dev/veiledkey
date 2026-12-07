import { defineConfig, devices } from "@playwright/test";

/**
 * Runs the browser tests against a site that is already deployed:
 *
 *   DEPLOYED_URL=https://example.com npx playwright test --config playwright.deployed.config.ts
 *
 * Block-explorer traffic is mocked inside the test browser, as in the other
 * configurations, so nothing here depends on the explorers being up, and
 * LIVE=1 adds the one test that uses them for real. Left out: the tests that
 * deliver inquiries to the local stand-in service, and the one that expects
 * the form to be unconnected. No inquiry is sent to anyone. The visit
 * counter's own tests, and the one test elsewhere that reports a page view,
 * are left out too, so a run adds nothing to the real counts; the remaining
 * tests do not either, because a page in a browser driven by a program does
 * not report itself (src/components/VisitCounter.tsx). No test sends a
 * statistics key, so a run cannot use up the owner's wrong-key allowance.
 */
const url = process.env.DEPLOYED_URL;
if (!url) throw new Error("Set DEPLOYED_URL to the address of the deployed site.");

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: 1,
  reporter: [["list"]],
  use: { baseURL: url, trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /(unconfigured|inquiry|visits)\.spec\.ts/,
      grepInvert: /not connected yet|no database/,
    },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /(assessment|layout)\.spec\.ts/ },
  ],
});
