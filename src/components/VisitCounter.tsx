"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pageLabel } from "@/config/pages";
import { site } from "@/config/site";

/**
 * Tells this site's own endpoint that a page was opened, so visits can be
 * counted (src/server/visits.ts; the privacy page describes what is kept).
 *
 * It sends the page's name, never its full address, and on the first page of
 * a visit the host name of the site the visitor arrived from and the tag of a
 * link that ended in ?via=some-tag. The one other message is `reportCheck`
 * below. Nothing typed into the checker or the form is ever sent, and the
 * counter is sent nothing while a check runs. It uses no cookie and no storage.
 */

/**
 * Tells the counter that a check has finished, so the owner can see how many
 * were run. The whole message is one word: "sample" when everything checked
 * came from the built-in sample, "own" otherwise (src/lib/check-kind.ts). No
 * address, no count of addresses and nothing about the result goes with it.
 * A counter that cannot be reached must never cost the visitor their result,
 * so nothing here is allowed to throw.
 */
export function reportCheck(kind: "own" | "sample"): void {
  try {
    if (!site.visitCounter || navigator.webdriver || typeof navigator.sendBeacon !== "function") return;
    navigator.sendBeacon("/api/hit", JSON.stringify({ c: kind }));
  } catch {
    // Not counted. The check itself is unaffected.
  }
}

let landed = false;

/** Takes ?via=... out of the address bar and leaves the rest of the address exactly as it was. */
function removeTag(): void {
  const named = (part: string) => {
    try {
      return decodeURIComponent(part.split("=")[0]);
    } catch {
      return part;
    }
  };
  const kept = window.location.search
    .slice(1)
    .split("&")
    .filter((part) => part && named(part) !== "via");
  const url = `${window.location.pathname}${kept.length ? `?${kept.join("&")}` : ""}${window.location.hash}`;
  // Next.js keeps what the Back button needs inside the history entry. Its
  // own replaceState carries that over when given null. The browser's plain
  // one would erase it, so if the entry comes back empty it is put back.
  const before: unknown = window.history.state;
  window.history.replaceState(null, "", url);
  if (before && !window.history.state) window.history.replaceState(before, "", url);
}

export function VisitCounter() {
  const pathname = usePathname();

  useEffect(() => {
    const page = pageLabel(pathname);
    // The owner's statistics page is not a visit, and a browser driven by a program is not a visitor.
    if (!page || navigator.webdriver || typeof navigator.sendBeacon !== "function") return;

    const report = () => {
      const hit: { p: string; r?: string; v?: string } = { p: page };
      if (!landed) {
        landed = true;
        try {
          const from = new URL(document.referrer).hostname;
          if (from && from !== window.location.hostname) hit.r = from;
        } catch {
          // No referrer, or one that is not an address.
        }
        const via = new URLSearchParams(window.location.search).get("via")?.toLowerCase();
        if (via && /^[a-z0-9-]{1,24}$/.test(via)) {
          hit.v = via;
          // After this round of work, by which time Next.js has taken over the history functions.
          window.setTimeout(removeTag, 0);
        }
      }
      navigator.sendBeacon("/api/hit", JSON.stringify(hit));
    };

    // A page the browser loads ahead of time, in case it is wanted, is a visit only once it is shown.
    if ((document as { prerendering?: boolean }).prerendering) {
      document.addEventListener("prerenderingchange", report, { once: true });
      return () => document.removeEventListener("prerenderingchange", report);
    }
    report();
  }, [pathname]);

  return null;
}
