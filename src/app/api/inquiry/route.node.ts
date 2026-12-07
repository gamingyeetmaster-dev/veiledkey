/**
 * The Next.js entry to the inquiry endpoint; the handler itself is in
 * src/server/inquiry.ts.
 *
 * The file name ends in ".node.ts" on purpose. The static build made for
 * Cloudflare cannot contain a server route, so that build does not treat
 * ".node.ts" files as routes (see pageExtensions in next.config.ts), and the
 * same handler is served there by cloudflare/worker.ts instead.
 */
export { POST } from "@/server/inquiry";
