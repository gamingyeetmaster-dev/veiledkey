import type { Metadata } from "next";
import { StatsView } from "@/components/StatsView";

// The owner's page. It shows nothing without the key, and search engines are asked to leave it out.
export const metadata: Metadata = {
  title: "Visits",
  description: "Visit counts for the owner of this site.",
  robots: { index: false, follow: false },
};

export default function StatsPage() {
  return (
    <article className="mx-auto max-w-5xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="display text-4xl sm:text-5xl">Visits</h1>
      <p className="prose-block mt-4 text-ink-soft">
        How many people opened the site, which pages, and where they came from. For the owner of the site; the numbers
        need the key.
      </p>
      <StatsView />
    </article>
  );
}
