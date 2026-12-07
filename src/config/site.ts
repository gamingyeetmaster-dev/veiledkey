/**
 * One place for the product name, URLs, limits and prices.
 * Rename the product or change a price here and it updates everywhere.
 */
export const site = {
  name: "Veiledkey",
  tagline: "Bitcoin public-key exposure, with the evidence",
  description:
    "Check whether the public keys behind your Bitcoin addresses are already visible on-chain and, where a spend revealed a key, see the transaction that did it. It is free, runs in your browser and needs only public addresses.",
  /** Set NEXT_PUBLIC_SITE_URL in production. */
  url: (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, ""),
  /** Public contact address for inquiries. Set NEXT_PUBLIC_CONTACT_EMAIL. */
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? "",
  /** Optional Stripe Payment Link for the fixed-price report. Set NEXT_PUBLIC_STRIPE_REPORT_LINK. */
  stripeReportLink: process.env.NEXT_PUBLIC_STRIPE_REPORT_LINK ?? "",
  /** Addresses per assessment in the free web tool. */
  freeLimit: Math.max(1, Number(process.env.NEXT_PUBLIC_MAX_ADDRESSES ?? 25) || 25),
  /** When the research summarised on the site was last verified against its sources: all of it on the 5th, the figures on the home page and the December statements again on the 7th. */
  sourcesVerified: "5 to 7 December 2026",
  /** Date the privacy page and the terms were last changed. Update it whenever either page changes. */
  policyUpdated: "7 December 2026",
  /** Named on the privacy page once chosen, for example "Vercel Inc." Set NEXT_PUBLIC_HOSTING_PROVIDER. */
  hostingProvider: process.env.NEXT_PUBLIC_HOSTING_PROVIDER ?? "",
  /** The service that carries inquiry-form messages, for example "Resend" or "Slack". Set NEXT_PUBLIC_INQUIRY_PROCESSOR. */
  inquiryProcessor: process.env.NEXT_PUBLIC_INQUIRY_PROCESSOR ?? "",
  /**
   * Whether pages report that they were opened to the site's own counter
   * (src/server/visits.ts). Only a host that runs that endpoint switches it on:
   * NEXT_PUBLIC_VISIT_COUNTER=on. The privacy page describes it when it is on.
   */
  visitCounter: process.env.NEXT_PUBLIC_VISIT_COUNTER === "on",
  /** Where the source code is published, shown in the footer. Set NEXT_PUBLIC_SOURCE_URL. */
  sourceUrl: /^https:\/\//.test(process.env.NEXT_PUBLIC_SOURCE_URL ?? "") ? (process.env.NEXT_PUBLIC_SOURCE_URL as string) : "",
} as const;

export const plans = {
  free: {
    name: "Self-serve check",
    price: "Free",
    limit: `Up to ${site.freeLimit} addresses per assessment`,
    features: [
      "Every classification rule and its source",
      "The transaction that revealed a key, and the key, when found in recent history",
      "Balances and spend counts compared with a second block explorer",
      "Sweep-fee estimate at current rates",
      "PDF, JSON and CSV reports",
      "Runs without an account, and addresses never reach our servers",
    ],
  },
  report: {
    name: "Portfolio report",
    price: "US$490",
    priceNote: "one-off, per portfolio",
    limit: "Up to 500 addresses",
    features: [
      "Evidence search through the latest 1,000 transactions of each exposed address, deeper on request",
      "Balances and spend counts compared across two separately operated explorers",
      "Remediation plan ordered by exposed balance, with fee estimates",
      "Records the block height and hash it was taken at, and the ID of every revealing transaction found",
      "Checked by a person and delivered as PDF, JSON and CSV",
      "One free re-run after you move funds",
      "Delivery date confirmed when you order",
    ],
  },
  treasury: {
    name: "Treasury assessment",
    price: "From US$2,500",
    priceNote: "scoped per engagement",
    limit: "Larger address sets, scoped with you",
    features: [
      "Everything in the portfolio report",
      "Off-chain exposure review by questionnaire: shared xpubs, fork spends, signed messages",
      "Address-reuse policy review for deposits, change and cold storage",
      "Summary written for a board or risk committee",
      "45-minute walkthrough with your team",
      "Optional quarterly re-assessment",
    ],
  },
} as const;

/** Public, well-known mainnet scripts used by the "sample assessment" button. */
export const SAMPLE_INPUT = [
  // Genesis block coinbase public key (P2PK) and the address derived from the same key.
  "04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f",
  "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
  // BIP-173 and BIP-350 specification examples.
  "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
  "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0",
  // A long-dormant address that has received funds and never spent, so its key is still behind a hash.
  "1LdRcdxfbSnmCYYNdeYpUnztiYzVfBEQeC",
].join("\n");
