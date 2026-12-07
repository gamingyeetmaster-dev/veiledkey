import type { Metadata } from "next";
import Link from "next/link";
import { InquiryForm } from "@/components/InquiryForm";
import { JsonLd } from "@/components/JsonLd";
import { plans, site } from "@/config/site";
import { pageMeta } from "@/lib/meta";

const DESCRIPTION =
  "A vendor-neutral public-key exposure report for companies, funds, miners and custodians holding Bitcoin. Fixed price. Where a spend revealed a key and the search finds it, the report names the transaction so anyone can look it up.";

export const metadata: Metadata = pageMeta(
  "/business",
  "Business assessments: quantum exposure reports for Bitcoin treasuries",
  DESCRIPTION,
);

/**
 * Whether the server has somewhere to deliver an inquiry. Read when the page is
 * built; never sent to the browser. INQUIRY_FORM=on is for hosts where the
 * endpoint's settings are added after the build and are not visible to it
 * (Cloudflare secrets): the form is shown, and the endpoint still answers
 * "not connected" until those settings exist.
 */
const canDeliver =
  process.env.INQUIRY_FORM === "on" ||
  Boolean(process.env.INQUIRY_WEBHOOK_URL) ||
  Boolean(process.env.RESEND_API_KEY && process.env.INQUIRY_TO);

const steps = [
  {
    t: "Send an address list",
    d: "A CSV or text file of addresses, over a channel you choose. Never keys, never seed phrases, and not an xpub, since an xpub hands over the public keys we are trying to keep hidden.",
  },
  {
    t: "We run the full assessment",
    d: "The same published rules as the free tool. For each exposed address we search its latest 1,000 transactions for the one that revealed the key, and compare balances and spend counts across two separately operated explorers.",
  },
  {
    t: "You receive the report",
    d: "PDF for readers, JSON and CSV for your own systems. It records the block height and hash it was taken at, and anyone can look up each transaction it cites.",
  },
  {
    t: "Re-run after you act",
    d: "If you move funds, we run it once more at no charge so you have a before and an after.",
  },
];

const compare: [string, string, string, string][] = [
  ["Addresses per assessment", plans.free.limit.replace("Up to ", "").replace(" per assessment", ""), "500", "Scoped with you"],
  ["Classification rules and sources", "Yes", "Yes", "Yes"],
  ["Search for the transaction that revealed each key", "Latest 25 to 300 transactions", "Latest 1,000 transactions", "Depth agreed in scope"],
  ["Comparison with a second explorer", "Optional", "Every address", "Every address"],
  ["Remediation plan with fee estimates", "Yes", "Yes", "Yes"],
  ["Checked by a person before delivery", "No", "Yes", "Yes"],
  ["Off-chain exposure review, by questionnaire", "No", "No", "Yes"],
  ["Board-level summary and walkthrough", "No", "No", "Yes"],
  ["Re-run after remediation", "Self-serve", "One included", "Included"],
];

export default function Business() {
  return (
    <div className="mx-auto max-w-6xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="display max-w-4xl text-4xl sm:text-5xl">
        A quantum-exposure report your board, auditor or insurer can check for themselves
      </h1>
      <div className="prose-block mt-6 text-lg text-ink-soft">
        <p>
          If you hold Bitcoin on a balance sheet or for clients, someone will ask how much of it sits behind public
          keys that are already visible. This report answers with a list: every address, the published rule that
          classified it and, where a spend revealed its key, the transaction that did it.
        </p>
      </div>

      <section className="mt-14 grid gap-px border border-rule bg-rule md:grid-cols-3" aria-label="Why this report">
        {[
          ["Evidence you can check", "Where a spend revealed a key, the report gives the transaction, its block height and the key itself, re-hashed to prove it belongs to that address. Taproot and pay-to-public-key outputs are exposed by their type, so there is no transaction to cite."],
          ["We only sell reports", "We do not offer custody, a wallet, a token or a migration product. The report describes your exposure and what moving it would cost."],
          ["Exposure and present-day risk, stated separately", "The report says which keys are visible. Separately, and with a date, it says whether we know of any published attack that could use them, and quotes the December 2026 statements from US cyber agencies and Bitcoin developers with their caveats."],
        ].map(([t, d]) => (
          <div key={t} className="bg-sheet p-6">
            <h2 className="heading text-lg">{t}</h2>
            <p className="mt-2 text-[0.9375rem] text-ink-soft">{d}</p>
          </div>
        ))}
      </section>

      <section className="mt-20" aria-labelledby="plans-h">
        <h2 id="plans-h" className="display text-3xl sm:text-4xl">Plans</h2>
        <div className="mt-6 grid gap-px border border-ink bg-ink md:grid-cols-3">
          {[plans.free, plans.report, plans.treasury].map((p) => (
            <div key={p.name} className="flex flex-col bg-sheet p-6 sm:p-7">
              <h3 className="heading text-xl">{p.name}</h3>
              <p className="mt-3">
                <span className="display text-3xl">{p.price}</span>
                {"priceNote" in p && <span className="ml-2 text-[0.875rem] text-muted">{p.priceNote}</span>}
              </p>
              <p className="mt-1 text-[0.9375rem] text-muted">{p.limit}</p>
              <ul className="mt-5 grid gap-2 text-[0.9375rem] text-ink-soft">
                {p.features.map((f) => (
                  <li key={f} className="border-t border-rule-soft pt-2">{f}</li>
                ))}
              </ul>
              <div className="mt-auto pt-6">
                {p === plans.free ? (
                  <Link href="/#check" className="inline-block border border-ink px-4 py-2 font-semibold hover:bg-paper">
                    Check addresses now
                  </Link>
                ) : p === plans.report && site.stripeReportLink ? (
                  <a href={site.stripeReportLink} className="inline-block bg-ink px-4 py-2 font-semibold text-white hover:bg-ink-soft" rel="noopener">
                    Order a portfolio report
                  </a>
                ) : (
                  <a href="#request" className="inline-block bg-ink px-4 py-2 font-semibold text-white hover:bg-ink-soft">
                    Request this
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>

        <details className="group mt-6 border border-rule bg-sheet">
          <summary className="flex items-baseline justify-between gap-6 px-4 py-3 font-semibold sm:px-6">
            <span>Compare the plans line by line</span>
            <span aria-hidden="true" className="text-muted group-open:hidden">+</span>
            <span aria-hidden="true" className="hidden text-muted group-open:inline">−</span>
          </summary>
          <div className="overflow-x-auto border-t border-rule">
          <table className="w-full min-w-[42rem] border-collapse text-left text-[0.9375rem]">
            <caption className="sr-only">Plan comparison</caption>
            <thead>
              <tr className="border-b border-rule text-[0.875rem] text-muted">
                <th scope="col" className="px-4 py-3 font-semibold sm:px-6">What is included</th>
                <th scope="col" className="px-4 py-3 font-semibold">{plans.free.name}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{plans.report.name}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{plans.treasury.name}</th>
              </tr>
            </thead>
            <tbody>
              {compare.map(([label, a, b, c]) => (
                <tr key={label} className="border-b border-rule-soft last:border-b-0">
                  <th scope="row" className="px-4 py-3 font-normal sm:px-6">{label}</th>
                  <td className="px-4 py-3 text-ink-soft">{a}</td>
                  <td className="px-4 py-3 text-ink-soft">{b}</td>
                  <td className="px-4 py-3 text-ink-soft">{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </details>
      </section>

      <section className="mt-20" aria-labelledby="how-h">
        <h2 id="how-h" className="display text-3xl sm:text-4xl">How an assessment runs</h2>
        <ol className="mt-6 grid gap-px border border-rule bg-rule md:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.t} className="bg-sheet p-6">
              <span className="heading text-2xl text-muted">{i + 1}</span>
              <h3 className="heading mt-2 text-lg">{s.t}</h3>
              <p className="mt-2 text-[0.9375rem] text-ink-soft">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-20 grid gap-x-12 gap-y-8 lg:grid-cols-[1fr_1.2fr]" aria-labelledby="request">
        <div>
          <h2 id="request" className="display scroll-mt-6 text-3xl sm:text-4xl">Request an assessment</h2>
          <div className="prose-block mt-4 text-ink-soft">
            {(canDeliver || site.contactEmail) && (
              <p>
                Tell us who you are and roughly how many addresses are involved. You will get a reply with a fixed
                quote, a delivery date and a way to send the list.
              </p>
            )}
            <p>
              The report is a technical assessment of on-chain data. It is not an audit opinion, an attestation of
              reserves or a guarantee of security, and it should be read alongside the{" "}
              <Link className="link" href="/methodology#limits">known limits</Link>.
            </p>
          </div>
        </div>
        <div className="border border-ink bg-sheet p-5 sm:p-7">
          <InquiryForm canDeliver={canDeliver} />
        </div>
      </section>

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Service",
          name: `${site.name} business exposure assessment`,
          serviceType: "Bitcoin public-key exposure assessment",
          provider: { "@type": "Organization", name: site.name, url: site.url },
          url: `${site.url}/business`,
          description: DESCRIPTION,
          offers: [
            { "@type": "Offer", name: plans.report.name, price: "490", priceCurrency: "USD" },
            { "@type": "Offer", name: plans.treasury.name, priceCurrency: "USD", priceSpecification: { "@type": "PriceSpecification", minPrice: "2500", priceCurrency: "USD" } },
          ],
        }}
      />
    </div>
  );
}
