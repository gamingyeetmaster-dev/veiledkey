/**
 * The security headers every answer from the site carries. One list, used by
 * the Next.js server (next.config.ts), by the static build for Cloudflare
 * (scripts/build-cloudflare.ts writes it to out/_headers) and by the
 * Cloudflare Worker that serves the inquiry endpoint (cloudflare/worker.ts).
 *
 * Background requests from the page may only go to this site and the two
 * public block explorers. Anyone can read this header in their browser's
 * network panel. It does not cover navigation, and inline scripts are allowed
 * because the statically rendered pages need them, so it is a limit on where
 * data can be sent in the background, not a defence against script injection.
 */
export function buildSecurityHeaders(isDev: boolean): { key: string; value: string }[] {
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' https://mempool.space https://blockstream.info${isDev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");

  return [
    { key: "Content-Security-Policy", value: csp },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    // This host only. Add includeSubDomains and preload once every subdomain of the final domain serves HTTPS.
    { key: "Strict-Transport-Security", value: "max-age=63072000" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
