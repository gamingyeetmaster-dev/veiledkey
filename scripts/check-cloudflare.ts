/**
 * Runs at the end of `npm run deploy:cloudflare`. The Cloudflare build always
 * shows the request form, because its delivery settings are secrets a build
 * cannot see. This asks Cloudflare which secrets the inquiry service has
 * (names only; values cannot be read back) and says so plainly when the form
 * has nowhere to deliver, or when the visit counts have no key to read them with.
 *
 * It only reports. A first deployment has to happen before secrets can be added.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const listed = spawnSync(
  "npx",
  ["wrangler", "secret", "list", "--config", "cloudflare/service.jsonc", "--format", "json"],
  { cwd: root, encoding: "utf8" },
);

let names: string[] | null = null;
try {
  const parsed: unknown = JSON.parse(listed.stdout.slice(listed.stdout.indexOf("[")));
  if (Array.isArray(parsed)) names = parsed.map((entry: { name?: unknown }) => String(entry.name));
} catch {
  // Reported below.
}

if (listed.status !== 0 || !names) {
  console.warn(
    "\nCould not check the request form's settings on Cloudflare. Run `npx wrangler secret list --name veiledkey` to see them.",
  );
} else if (names.includes("INQUIRY_WEBHOOK_URL") || (names.includes("RESEND_API_KEY") && names.includes("INQUIRY_TO"))) {
  console.log("\nThe request form's delivery settings exist on Cloudflare. Send one test inquiry after changing them.");
} else {
  console.warn(
    [
      "",
      "The site is published, but the request form is NOT connected.",
      "Visitors who submit it are told nothing was sent, and there is no other way to reach you.",
      "Add the two settings (README, Deploying):",
      "  npx wrangler secret put RESEND_API_KEY --name veiledkey",
      "  npx wrangler secret put INQUIRY_TO --name veiledkey",
      "",
    ].join("\n"),
  );
}

if (listed.status === 0 && names && !names.includes("STATS_KEY")) {
  console.warn(
    [
      "",
      "Visits are being counted, but the /stats page has no key yet, so nobody can read them.",
      "Set one, twelve characters or more, with no spaces:",
      "  npx wrangler secret put STATS_KEY --name veiledkey",
      "",
    ].join("\n"),
  );
}
