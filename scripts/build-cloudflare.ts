/**
 * Builds the site for Cloudflare Pages: static files in ./out, plus the three
 * files Cloudflare reads from that folder (_headers, _routes.json and
 * _worker.js, the entry to cloudflare/worker.ts, which passes the inquiry
 * form on to the inquiry service).
 *
 *   npm run build:cloudflare     build only
 *   npm run deploy:cloudflare    build, then publish
 *
 * The settings below are the only ones the published site is built with.
 * Values in the shell or in a local .env file are ignored, so a setting meant
 * for a local server cannot end up on the public site. Change them here.
 *
 * Like every static build, this one passes through ./.next. Run
 * `npm run build` again before `npm run start`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSecurityHeaders } from "../src/config/security-headers.ts";

const root = join(import.meta.dirname, "..");

const settings: Record<string, string> = {
  // The public address. Change it here when the site moves.
  NEXT_PUBLIC_SITE_URL: "https://veiledkey.pages.dev",
  // Named on the privacy page.
  NEXT_PUBLIC_HOSTING_PROVIDER: "Cloudflare, Inc.",
  NEXT_PUBLIC_INQUIRY_PROCESSOR: "Resend",
  // No contact address is published; the request form is the way in.
  NEXT_PUBLIC_CONTACT_EMAIL: "",
  // A Stripe Payment Link for the fixed-price report, once there is one.
  NEXT_PUBLIC_STRIPE_REPORT_LINK: "",
  // Empty means the default free limit (src/config/site.ts).
  NEXT_PUBLIC_MAX_ADDRESSES: "",
  // The form's delivery settings are Cloudflare secrets, which a build cannot
  // see, so the form is shown and the endpoint reports "not connected" until they exist.
  INQUIRY_FORM: "on",
  // Pages report that they were opened to the site's own counter (src/server/visits.ts).
  // The privacy page describes it when this is on.
  NEXT_PUBLIC_VISIT_COUNTER: "on",
  // Shown in the footer as "Source code". Empty hides the link.
  NEXT_PUBLIC_SOURCE_URL: "https://github.com/gamingyeetmaster-dev/veiledkey",
};

/** Settings the test copy keeps, so the browser tests cover what they switch on. */
const KEPT_IN_TESTS = new Set(["INQUIRY_FORM", "NEXT_PUBLIC_VISIT_COUNTER"]);

// `--test` builds the copy the browser tests run against (npm run test:e2e:cloudflare):
// the same static build with no public address or provider names, as in the other
// test builds. It goes to ./out-test, so ./out only ever holds the site to publish.
const forTests = process.argv.includes("--test");
const outName = forTests ? "out-test" : "out";
const out = join(root, outName);

for (const [name, value] of Object.entries(settings)) {
  process.env[name] = forTests && !KEPT_IN_TESTS.has(name) ? "" : value;
}
// Anything else that could change what is built is cleared. An empty value
// still counts as set, so a local .env file cannot fill it in either.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("NEXT_PUBLIC_") && !(name in settings)) process.env[name] = "";
}
for (const name of ["INQUIRY_WEBHOOK_URL", "INQUIRY_WEBHOOK_EXPECT", "RESEND_API_KEY", "INQUIRY_TO", "INQUIRY_FROM"]) {
  process.env[name] = "";
}
for (const name of ["VERCEL_ENV", "VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL", "E2E_DIST"]) {
  delete process.env[name];
}
process.env.STATIC_EXPORT = "1";
process.env.EXPORT_DIR = outName;
if (forTests) delete process.env.REQUIRE_PRODUCTION_CONFIG;
else process.env.REQUIRE_PRODUCTION_CONFIG = "1";

rmSync(out, { recursive: true, force: true });
const build = spawnSync("npx", ["next", "build"], { cwd: root, stdio: "inherit", env: process.env });
if (build.status !== 0) process.exit(build.status ?? 1);
if (!existsSync(join(out, "index.html"))) {
  console.error(`The build finished but ./${outName}/index.html is missing.`);
  process.exit(1);
}

/** Every file under a folder, as paths relative to it with forward slashes. */
function filesUnder(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

// File names under /_next/static carry a hash of their contents, so they can
// be cached for good. Each file gets its own rule: a pattern for the whole
// folder would also mark the "not found" answer for a missing file as
// cacheable for a year. Cloudflare reads at most 100 rules, so a build with
// more files than that falls back to the pattern.
const IMMUTABLE = "  Cache-Control: public, max-age=31536000, immutable";
const staticFiles = filesUnder(join(out, "_next", "static")).filter((name) => /^[A-Za-z0-9._~/-]+$/.test(name));
const MAX_FILE_RULES = 90;
const cacheRules =
  staticFiles.length <= MAX_FILE_RULES
    ? staticFiles.flatMap((name) => [`/_next/static/${name}`, IMMUTABLE, ""])
    : ["/_next/static/*", IMMUTABLE, ""];
if (staticFiles.length > MAX_FILE_RULES) {
  console.warn(
    `\n${staticFiles.length} static files is more than one caching rule each allows; using one pattern for the folder.`,
  );
}

// The same security headers the Next.js server sends, in Cloudflare's format.
const lines = [
  "/*",
  ...buildSecurityHeaders(false).map((h) => `  ${h.key}: ${h.value}`),
  // Cloudflare adds this to static files by default. Nothing here is meant to be read by other sites' scripts.
  "  ! Access-Control-Allow-Origin",
  "",
  ...cacheRules,
  // The social preview image is built without a file extension.
  "/opengraph-image",
  "  Content-Type: image/png",
  "",
];
writeFileSync(join(out, "_headers"), lines.join("\n"));

// Code runs for /api/* only. Every other address is a file, served without
// running anything. With visit counting on, each page view makes one call to
// /api/hit, which does count against the free plan's daily limit on function
// calls; past the limit the pages still load and counting pauses.
writeFileSync(join(out, "_routes.json"), `${JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }, null, 2)}\n`);
// Cloudflare bundles this file when it publishes or serves the folder, and
// follows the import to the TypeScript source. It is never served as a file.
writeFileSync(join(out, "_worker.js"), 'export { default } from "../cloudflare/worker.ts";\n');

console.log(
  forTests
    ? `\nTest copy of the static site written to ./${outName}. It is never published.`
    : `\nStatic site written to ./${outName} for ${process.env.NEXT_PUBLIC_SITE_URL}`,
);
