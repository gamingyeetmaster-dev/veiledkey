/**
 * Cloudflare entry point. The same file is published twice, in two roles.
 *
 * 1. The site (Cloudflare Pages project "veiledkey", wrangler.jsonc).
 *    The pages are plain files, the ./out folder made by
 *    `npm run build:cloudflare`, served by the platform without running any
 *    code. This Worker runs for /api/* only (out/_routes.json says so; the
 *    build writes it, and out/_worker.js, which points here). It passes the
 *    three endpoints below to the service through the INQUIRY binding.
 *
 * 2. The service (Worker "veiledkey", cloudflare/service.jsonc). It holds the
 *    delivery secrets, the visit counts and the statistics key, and runs the
 *    handlers. It has no public address: only the site can call it.
 *
 * The endpoints:
 *   POST /api/inquiry   the request form (src/server/inquiry.ts)
 *   POST /api/hit       a page reporting that it was opened (src/server/visits.ts)
 *   GET  /api/stats     the counts, for the owner, behind a key
 *
 * Without an INQUIRY binding the site runs the handlers itself. That is how
 * the browser tests run it locally, and how a single-project setup would
 * work if the secrets and the database were added to the Pages project instead.
 *
 * The service also runs once a day on a timer (the "triggers" entry in
 * cloudflare/service.jsonc) to delete the day before's visitor numbers, so
 * that deletion does not wait for the next visitor.
 */
import { buildSecurityHeaders } from "../src/config/security-headers";
import { POST } from "../src/server/inquiry";
import { countEvent, forgetExpired, handleHit, handleStats, tidy, type Database } from "../src/server/visits";

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  /** The static files. Present on the site, absent on the service. */
  ASSETS?: Fetcher;
  /** On the site: the service. */
  INQUIRY?: Fetcher;
  /** Where visit counts are kept. Absent means visits are not counted. */
  VISITS?: Database;
  [name: string]: unknown;
}

interface Context {
  waitUntil(work: Promise<unknown>): void;
}

/**
 * The header in which the site tells the inquiry service who the visitor is.
 * The site always overwrites it, and nothing but the site can reach the
 * service, so a visitor cannot choose its value.
 */
export const FORWARDED_CLIENT = "x-veiledkey-client-ip";
/** The same arrangement for the visitor's country, which Cloudflare works out from the address. */
export const FORWARDED_COUNTRY = "x-veiledkey-country";

const ENDPOINTS: Record<string, "GET" | "POST"> = {
  "/api/inquiry": "POST",
  "/api/hit": "POST",
  "/api/stats": "GET",
};

// The headers file in ./out covers the pages. Answers from this Worker get the same list.
const HEADERS = buildSecurityHeaders(false);

function finish(response: Response): Response {
  const out = new Response(response.body, response);
  for (const { key, value } of HEADERS) out.headers.set(key, value);
  if (!out.headers.has("Cache-Control")) out.headers.set("Cache-Control", "no-store");
  return out;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const worker = {
  async fetch(request: Request, env: Env, context?: Context): Promise<Response> {
    // Addresses held for the visit counter's limits are dropped once their time is up, whatever this request is for.
    forgetExpired();
    const { pathname, protocol, hostname } = new URL(request.url);
    const method = ENDPOINTS[pathname];
    if (!method) {
      return env.ASSETS ? env.ASSETS.fetch(request) : finish(new Response(null, { status: 404 }));
    }
    if (request.method !== method) {
      return finish(new Response(null, { status: 405, headers: { Allow: method } }));
    }
    // What is typed into the form, and the statistics key, must not travel over plain http.
    if (protocol === "http:" && !LOCAL_HOSTS.has(hostname)) {
      return finish(
        Response.json(
          { ok: false, error: "https_required", message: "Use the https address of this site." },
          { status: 400, headers: { "cache-control": "no-store" } },
        ),
      );
    }
    const located = (request as { cf?: { country?: unknown } }).cf?.country;
    const country = typeof located === "string" ? located : null;

    if (env.INQUIRY) {
      const forwarded = new Request(request);
      const visitor = request.headers.get("cf-connecting-ip");
      forwarded.headers.delete(FORWARDED_CLIENT);
      forwarded.headers.delete(FORWARDED_COUNTRY);
      if (visitor) forwarded.headers.set(FORWARDED_CLIENT, visitor);
      if (country) forwarded.headers.set(FORWARDED_COUNTRY, country);
      try {
        return finish(await env.INQUIRY.fetch(forwarded));
      } catch {
        // A page view that could not be counted is not an error the visitor should see.
        if (pathname === "/api/hit") return finish(new Response(null, { status: 204 }));
        const failure =
          pathname === "/api/stats"
            ? { ok: false, error: "unavailable", message: "The numbers could not be read just now. Try again in a moment." }
            : { ok: false, error: "delivery_failed", message: "The request could not be delivered. Try again in a moment." };
        return finish(Response.json(failure, { status: 502, headers: { "cache-control": "no-store" } }));
      }
    }
    // The handlers read their settings from process.env. At this compatibility
    // date Cloudflare fills that in from the project's variables and secrets
    // already; copying them across keeps the handlers working if that changes.
    for (const [name, value] of Object.entries(env)) {
      if (typeof value === "string") process.env[name] = value;
    }
    if (pathname === "/api/hit") {
      // The service is told the country by the site. Run by the site itself, the platform's own answer is used.
      const from = env.ASSETS ? country : request.headers.get(FORWARDED_COUNTRY);
      return finish(await handleHit(request, env.VISITS, from));
    }
    if (pathname === "/api/stats") {
      return finish(await handleStats(request, env.VISITS, typeof env.STATS_KEY === "string" ? env.STATS_KEY : ""));
    }
    const answer = await POST(request);
    if (answer.status === 200 && env.VISITS) {
      // A delivered request is counted, by day. Nothing about it is kept.
      const counted = countEvent(env.VISITS, "request sent").catch(() => undefined);
      if (context) context.waitUntil(counted);
      else await counted;
    }
    return finish(answer);
  },

  /** The daily timer. Only the service has one, and only the service has the database. */
  async scheduled(_event: unknown, env: Env, context?: Context): Promise<void> {
    if (!env.VISITS) return;
    const work = tidy(env.VISITS).catch((error: unknown) => {
      // The next visit and the next read of the numbers delete the same rows; this line is for the Worker's log.
      console.error("The daily deletion of visitor numbers did not run:", error instanceof Error ? error.message : "unknown error");
    });
    if (context) context.waitUntil(work);
    await work;
  },
};

export default worker;
