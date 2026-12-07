/**
 * The pages the visit counter knows by name. The page and the server both use
 * this list, so a page never reports an address the server would not accept.
 */
export const COUNTED_PAGES = ["/", "/business", "/methodology", "/learn", "/privacy", "/terms"] as const;

/** The owner's own page. Opening it is not a visit. */
const NOT_COUNTED = ["/stats"];

/**
 * The name a page view is counted under: the page's own address when it is on
 * the list, "other" for any other address (so a mistyped address, which could
 * be anything, is never sent or stored), and null for a page that is not
 * counted at all.
 */
export function pageLabel(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (NOT_COUNTED.includes(path)) return null;
  return (COUNTED_PAGES as readonly string[]).includes(path) ? path : "other";
}
