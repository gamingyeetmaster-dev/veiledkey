import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/config/security-headers.ts";

const isDev = process.env.NODE_ENV === "development";

/**
 * The public address of the site. Canonical links, the sitemap and social
 * previews are built from it, so a production build must not fall back to
 * localhost. On Vercel the project's production domain is used when
 * NEXT_PUBLIC_SITE_URL is not set.
 */
const vercelHost =
  process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || (vercelHost ? `https://${vercelHost}` : "");

/**
 * STATIC_EXPORT=1 builds the site as plain files into ./out, for hosts that
 * serve files and run the inquiry endpoint as a separate function
 * (Cloudflare: see scripts/build-cloudflare.ts and cloudflare/worker.ts).
 */
const staticExport = process.env.STATIC_EXPORT === "1";
// Where a static build is written: ./out, or ./out-test for the copy the browser tests use.
const exportDir = /^out-[a-z]+$/.test(process.env.EXPORT_DIR ?? "") ? process.env.EXPORT_DIR : undefined;

const hasContact =
  Boolean(process.env.NEXT_PUBLIC_CONTACT_EMAIL) ||
  Boolean(process.env.INQUIRY_WEBHOOK_URL) ||
  Boolean(process.env.RESEND_API_KEY && process.env.INQUIRY_TO) ||
  // The endpoint's settings are added on the host after the build (see src/app/business/page.tsx).
  process.env.INQUIRY_FORM === "on";

// A public deployment without an address or any way to be contacted is a
// misconfiguration, so the build stops instead of shipping it.
if (process.env.VERCEL_ENV === "production" || process.env.REQUIRE_PRODUCTION_CONFIG === "1") {
  const missing: string[] = [];
  if (!/^https:\/\//.test(siteUrl) || /localhost|127\.0\.0\.1/.test(siteUrl)) {
    missing.push("NEXT_PUBLIC_SITE_URL (the public https address of the site)");
  }
  if (!hasContact) {
    missing.push("NEXT_PUBLIC_CONTACT_EMAIL, or INQUIRY_WEBHOOK_URL, or RESEND_API_KEY with INQUIRY_TO");
  }
  if (missing.length > 0) {
    throw new Error(`Production build stopped. Set: ${missing.join("; ")}. See .env.example.`);
  }
}

const securityHeaders = buildSecurityHeaders(isDev);

// Browser tests build two variants of the site into their own folders (see "build:e2e" in package.json),
// so the ordinary build in .next is never replaced by a test configuration.
const testDist = /^\.next-e2e[a-z-]*$/.test(process.env.E2E_DIST ?? "") ? process.env.E2E_DIST : undefined;

const nextConfig: NextConfig = {
  ...(testDist ? { distDir: testDist } : {}),
  // The inquiry route is the one file ending in ".node.ts". A static build has
  // no server to run it on, so there the ending is not a route ending at all.
  pageExtensions: staticExport ? ["tsx", "ts"] : ["tsx", "ts", "node.ts"],
  ...(staticExport ? { output: "export" as const, ...(exportDir ? { distDir: exportDir } : {}) } : {}),
  poweredByHeader: false,
  // Nothing on the site uses the image optimiser, so its endpoint is switched off.
  images: { unoptimized: true },
  ...(siteUrl ? { env: { NEXT_PUBLIC_SITE_URL: siteUrl } } : {}),
  experimental: {
    sri: { algorithm: "sha256" },
  },
  // A static build has no server to add headers; scripts/build-cloudflare.ts writes them to out/_headers.
  ...(staticExport
    ? {}
    : {
        async headers() {
          return [{ source: "/(.*)", headers: securityHeaders }];
        },
      }),
  turbopack: {
    root: import.meta.dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
