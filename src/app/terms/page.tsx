import type { Metadata } from "next";
import Link from "next/link";
import { site } from "@/config/site";
import { pageMeta } from "@/lib/meta";

export const metadata: Metadata = pageMeta(
  "/terms",
  "Terms and disclaimer",
  "What a Veiledkey assessment is, what it is not, and the terms for using the site.",
);

export default function Terms() {
  return (
    <article className="mx-auto max-w-3xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="display text-4xl sm:text-5xl">Terms and disclaimer</h1>
      <p className="mt-3 text-[0.9375rem] text-muted">Last updated {site.policyUpdated}.</p>

      <h2 className="heading mt-12 text-2xl">What an assessment is</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          {site.name} reports whether the public keys behind Bitcoin addresses are visible in on-chain data, using the
          rules published on the <Link className="link" href="/methodology">methodology page</Link>. It is an
          informational, technical assessment.
        </p>
      </div>

      <h2 className="heading mt-12 text-2xl">What it is not</h2>
      <ul className="prose-block mt-4 grid list-disc gap-2 pl-5 text-ink-soft">
        <li>It is not financial, investment, legal or tax advice. Nothing here recommends buying, selling or holding any asset.</li>
        <li>It is not an audit opinion, an attestation of reserves or a certification.</li>
        <li>
          It is not a guarantee of security. &ldquo;Not exposed&rdquo; means no public key was found in on-chain data
          under the published rules. It does not mean an address is safe from every present or future attack.
        </li>
        <li>It is not a prediction of when, or whether, a quantum computer capable of attacking Bitcoin will exist.</li>
      </ul>

      <h2 className="heading mt-12 text-2xl">Data and accuracy</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          Results depend on data from third-party block explorers, which can be delayed, unavailable or wrong. Results
          describe the chain at the moment of the assessment and can change with the next block. Check anything
          important against a second source, such as your own node, before acting on it.
        </p>
      </div>

      <h2 className="heading mt-12 text-2xl">Your keys and your funds</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          The site never asks for private keys, seed phrases or custody of funds, and never moves bitcoin. Any decision
          to move funds, and its execution, is yours. Moving bitcoin is irreversible; test with a small amount and
          verify the destination address first.
        </p>
      </div>

      <h2 className="heading mt-12 text-2xl">Use of the site</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          The site is provided as is, without warranties of any kind, to the extent the law allows. To the same extent,
          we are not liable for losses arising from use of, or reliance on, the site or its reports. Do not use the site
          to overload the public block explorers it reads from; their rate limits and terms apply to requests made from
          your browser.
        </p>
        <p>
          A paid assessment is governed by these terms together with the scope, price and delivery date confirmed in
          writing for that order, whether it began with a quote or with an online payment.
        </p>
      </div>
    </article>
  );
}
