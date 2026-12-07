import Link from "next/link";
import { site } from "@/config/site";

export function Mark({ className = "" }: { className?: string }) {
  // Five cells: three hatched, two readable. The product in one glyph.
  return (
    <svg viewBox="0 0 34 16" className={className} aria-hidden="true">
      <defs>
        <pattern id="mk" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="2" height="4" fill="#0e6f6e" />
          <rect x="2" width="2" height="4" fill="#7fb5b4" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="6" height="16" fill="url(#mk)" />
      <rect x="7" y="0" width="6" height="16" fill="url(#mk)" />
      <rect x="14" y="0" width="6" height="16" fill="url(#mk)" />
      <rect x="21" y="0" width="6" height="16" fill="#fff" />
      <rect x="21" y="14" width="6" height="2" fill="#c0273e" />
      <rect x="28" y="0" width="6" height="16" fill="#fff" />
      <rect x="28" y="14" width="6" height="2" fill="#c0273e" />
    </svg>
  );
}

const nav = [
  // The logo already leads to the checker, so this link gives way on narrow screens.
  { href: "/#check", label: "Check addresses", wideOnly: true },
  { href: "/methodology", label: "Methodology" },
  { href: "/learn", label: "Learn" },
  { href: "/business", label: "For business" },
];

export function SiteHeader() {
  return (
    <header className="border-b border-rule bg-paper">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-1.5 px-5 py-3 sm:gap-y-2 sm:px-8 sm:py-4">
        <Link href="/" className="flex items-center gap-2.5" aria-label={`${site.name} home`}>
          <Mark className="h-4 w-auto" />
          <span className="heading text-lg">{site.name}</span>
        </Link>
        <nav aria-label="Main" className="flex flex-wrap gap-x-6 gap-y-1 text-[0.9375rem]">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`py-1 text-ink-soft underline-offset-4 hover:text-ink hover:underline ${"wideOnly" in n ? "hidden sm:inline" : ""}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-rule bg-sheet">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 text-[0.9375rem] sm:px-8 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="max-w-md text-muted">
          <div className="flex items-center gap-2.5 text-ink">
            <Mark className="h-4 w-auto" />
            <span className="heading text-base">{site.name}</span>
          </div>
          <p className="mt-4">
            A technical assessment of on-chain public-key exposure. Not an audit opinion, a security guarantee or
            financial advice. Independent, and not affiliated with any wallet, custodian or exchange.
          </p>
          <p className="mt-3">Sources last verified {site.sourcesVerified}.</p>
        </div>
        <nav aria-label="Product" className="grid content-start gap-2">
          <span className="font-semibold text-ink">Product</span>
          <Link className="link text-ink-soft" href="/#check">Check addresses</Link>
          <Link className="link text-ink-soft" href="/business">Business assessments</Link>
          <Link className="link text-ink-soft" href="/methodology">Methodology and sources</Link>
          <Link className="link text-ink-soft" href="/learn">Quantum exposure explained</Link>
        </nav>
        <nav aria-label="Legal" className="grid content-start gap-2">
          <span className="font-semibold text-ink">Trust</span>
          <Link className="link text-ink-soft" href="/privacy">Privacy</Link>
          <Link className="link text-ink-soft" href="/terms">Terms and disclaimer</Link>
          <Link className="link text-ink-soft" href="/methodology#limits">Known limits</Link>
          {site.sourceUrl && (
            <a className="link text-ink-soft" href={site.sourceUrl} rel="noopener">
              Source code
            </a>
          )}
        </nav>
      </div>
    </footer>
  );
}
