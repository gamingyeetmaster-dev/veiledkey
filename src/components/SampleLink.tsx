"use client";

import type { ReactNode } from "react";

/** Sent to the window when a control outside the checker asks it to run the sample. */
export const SAMPLE_EVENT = "veiledkey:run-sample";

/**
 * Takes the visitor to the checker and runs its sample.
 *
 * It is a link to the checker, so that it still does something useful in the
 * moment before the page's script has started: it goes to the form, where the
 * same sample is one press away.
 */
export function SampleLink({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <a
      href="#check"
      className={className}
      onClick={(e) => {
        e.preventDefault();
        window.dispatchEvent(new Event(SAMPLE_EVENT));
      }}
    >
      {children}
    </a>
  );
}
