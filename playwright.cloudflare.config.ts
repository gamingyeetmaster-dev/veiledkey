import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { TEST_STATS_KEY } from "./tests/e2e/stats-key.ts";

const PORT = Number(process.env.E2E_PORT ?? 4312);
/** A second copy with no delivery settings, as the site is before its secrets are added. */
const BARE_PORT = PORT + 1;
/** The local stand-in for the service that receives inquiries (tests/e2e/hook-server.mjs). */
const HOOK_PORT = 4314;
const HOOK = `http://127.0.0.1:${HOOK_PORT}`;
/** Where the two servers start: outside the project, so they find no settings file of ours. */
const SERVER_DIR = join(tmpdir(), "veiledkey-wrangler-test");
mkdirSync(SERVER_DIR, { recursive: true });
/**
 * The local database of the copy that counts visits. The server's own command empties it as it
 * starts, so the counts the tests read are their own. (Not done here: this file is also loaded by
 * every test worker, while the servers are running.)
 */
const VISITS_STATE = join(SERVER_DIR, "visits-state");
/** Belt and braces: the local runtime is also told not to read .env files at all. */
const SERVER_ENV = { CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false", CLOUDFLARE_INCLUDE_PROCESS_ENV: "false" };
const WRANGLER = join(import.meta.dirname, "node_modules", ".bin", "wrangler");
const TEST_FILES = join(import.meta.dirname, "out-test");
/** The runtime settings repeat wrangler.jsonc; keep the two in step. */
const serve = (port: number, inspector: number, bindings: string[], extra: string[] = []) =>
  [
    `"${WRANGLER}" pages dev "${TEST_FILES}" --port ${port} --inspector-port ${inspector}`,
    "--compatibility-date 2026-06-01 --compatibility-flags nodejs_compat",
    ...bindings.map((b) => `--binding ${b}`),
    ...extra,
    "--show-interactive-dev-session=false",
  ].join(" ");


/**
 * The same browser tests as playwright.config.ts, run against the Cloudflare
 * build: static files and cloudflare/worker.ts, served locally by
 * `wrangler pages dev` (Cloudflare's own runtime). `npm run test:e2e:cloudflare`
 * builds the test copy first, into ./out-test.
 *
 * The two servers below start in a folder outside the project and get every
 * setting on the command line. Cloudflare's local runtime looks for its
 * settings file, and for .env and .dev.vars files beside it, from the folder
 * it starts in upwards. Started inside the project it would find
 * wrangler.jsonc, bind the real inquiry service's name, and read this
 * machine's delivery settings; from outside it finds nothing, so the form's
 * handler runs in the test server itself and no test inquiry can reach a real
 * inbox.
 *
 * The "unconfigured" tests are left out: they cover a build made with no way
 * to be contacted, which hides the form. On Cloudflare the form is always
 * built in and the endpoint says "not connected" until its secrets are set;
 * tests/e2e/cloudflare.spec.ts covers that, and the rest of what is specific
 * to this host, against a second copy served with no delivery settings.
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
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /(unconfigured|cloudflare|visits)\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /(assessment|layout)\.spec\.ts/ },
    // The visit counter's tests read totals back, so they run one at a time against the main copy.
    { name: "visits", use: { ...devices["Desktop Chrome"] }, testMatch: /visits\.spec\.ts/ },
    {
      name: "cloudflare",
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${BARE_PORT}` },
      testMatch: /cloudflare\.spec\.ts/,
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
      // The tests tell clients apart with x-real-ip, as on the Next.js server.
      // The main copy also counts visits, in a local database, and has a statistics key.
      command: `rm -rf "${VISITS_STATE}" && ${serve(
        PORT,
        9331,
        [`INQUIRY_WEBHOOK_URL=${HOOK}/hook`, "CLIENT_IP_HEADER=x-real-ip", `STATS_KEY=${TEST_STATS_KEY}`],
        ["--d1 VISITS", `--persist-to "${VISITS_STATE}"`],
      )}`,
      cwd: SERVER_DIR,
      env: SERVER_ENV,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: serve(BARE_PORT, 9332, ["CLIENT_IP_HEADER=x-real-ip"]),
      cwd: SERVER_DIR,
      env: SERVER_ENV,
      url: `http://localhost:${BARE_PORT}`,
      reuseExistingServer: false,
      timeout: 90_000,
    },
  ],
});
