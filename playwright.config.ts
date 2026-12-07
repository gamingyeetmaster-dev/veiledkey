import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 4312);
/** A second copy of the site, built with no way to deliver an inquiry. */
const BARE_PORT = PORT + 1;
/** The local stand-in for the service that receives inquiries. Must match "build:e2e" in package.json. */
const HOOK_PORT = 4314;
const HOOK = `http://127.0.0.1:${HOOK_PORT}`;

/**
 * Browser tests run against production builds made by `npm run build:e2e`
 * (`npm run test:e2e` does both). Explorer traffic is mocked so results are
 * deterministic; set LIVE=1 to also run the one smoke test that talks to the
 * real block explorers.
 *
 * Two copies of the site are started:
 *   - the main one, whose inquiry form delivers to tests/e2e/hook-server.mjs
 *   - a "bare" one with no delivery channel, to check the form says so
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    // cloudflare.spec.ts and visits.spec.ts belong to playwright.cloudflare.config.ts.
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /(unconfigured|cloudflare|visits)\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /(assessment|layout)\.spec\.ts/ },
    {
      name: "unconfigured",
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${BARE_PORT}` },
      testMatch: /unconfigured\.spec\.ts/,
    },
  ],
  webServer: [
    {
      command: `node tests/e2e/hook-server.mjs ${HOOK_PORT}`,
      url: `${HOOK}/health`,
      reuseExistingServer: false,
      timeout: 20_000,
    },
    {
      command: `npm run start -- -p ${PORT}`,
      url: `http://localhost:${PORT}`,
      env: { E2E_DIST: ".next-e2e", INQUIRY_WEBHOOK_URL: `${HOOK}/hook`, RESEND_API_KEY: "", NEXT_PUBLIC_SITE_URL: "" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npm run start -- -p ${BARE_PORT}`,
      url: `http://localhost:${BARE_PORT}`,
      env: { E2E_DIST: ".next-e2e-bare", INQUIRY_WEBHOOK_URL: "", RESEND_API_KEY: "", NEXT_PUBLIC_SITE_URL: "" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
