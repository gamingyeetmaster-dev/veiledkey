import Link from "next/link";
import { Checker } from "@/components/Checker";
import { Cite } from "@/components/Cite";
import { JsonLd } from "@/components/JsonLd";
import { site } from "@/config/site";
import { faq } from "@/content/faq";

/** What was announced in the first week of December 2026, each line from the announcement itself. */
const announcements: { day: string; text: React.ReactNode; source: string; link: string }[] = [
  {
    day: "2 Dec",
    text: (
      <>
        The NSA, CISA and the Office of the National Cyber Director say US technology companies have disclosed
        discoveries that affect &ldquo;some cryptography currently in use&rdquo;. They see no &ldquo;immediate and
        widespread threat&rdquo;.
      </>
    ),
    source: "cisa2026",
    link: "The agencies’ statement",
  },
  {
    day: "3 Dec",
    text: (
      <>
        Google says Chrome intends to stop trusting certificate-authority keys on the P-256 elliptic curve from 15
        March 2027. Its post does not mention Bitcoin, which uses a different curve of the same size.
      </>
    ),
    source: "chrome2026",
    link: "Google’s post",
  },
  {
    day: "3 Dec",
    text: (
      <>
        Nine Bitcoin developers make post-quantum signatures their &ldquo;top priority&rdquo; and intend to draft
        proposals by the end of January 2027. They are &ldquo;not aware of any concrete attacks&rdquo;.
      </>
    ),
    source: "devs2026",
    link: "The developers’ statement",
  },
];

const estimates: { who: string; figure: string; what: string; source: string; link: string }[] = [
  { who: "Glassnode, 20 May 2026", figure: "6.04 million BTC", what: "30.2% of supply has a visible key.", source: "glassnode2026", link: "Glassnode’s report" },
  { who: "BIP-361 draft, as of 1 March 2026", figure: "Over 34%", what: "of all bitcoin, the draft says.", source: "bip361", link: "The draft" },
  { who: "Google Quantum AI, March 2026", figure: "About 1.7 million BTC", what: "in the oldest output type alone.", source: "google2026", link: "Google’s paper" },
];

export default function Home() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pt-6 sm:px-8 sm:pt-14">
        <div className="grid gap-x-12 gap-y-5 sm:gap-y-6 lg:grid-cols-[1fr_1.05fr]">
          <div>
            <h1 className="display text-[clamp(1.75rem,8.2vw,2rem)] sm:text-5xl">
              Is your Bitcoin&rsquo;s public key already exposed?
            </h1>
            <p className="prose-block mt-3 text-ink-soft max-[349px]:text-[0.9375rem] sm:mt-5 sm:text-lg">
              On 2 December <Cite id="cisa2026">US cyber agencies said</Cite> new discoveries &ldquo;impact the
              security of some cryptography currently in use&rdquo;. They named no algorithm. An attack on
              Bitcoin&rsquo;s signatures would start from a public key.
            </p>
          </div>

          <Checker formClassName="lg:self-start" outputClassName="lg:col-span-2" />

          <section aria-labelledby="news-h" className="lg:col-span-2 lg:mt-4">
            <h2 id="news-h" className="text-[0.9375rem] font-semibold">What was announced in December 2026</h2>
            <ol className="mt-3 grid gap-3 border-l-2 border-bare pl-4 text-[0.9375rem] md:grid-cols-3 md:gap-x-8 md:border-l-0 md:border-t-2 md:pl-0 md:pt-4">
              {announcements.map((a) => (
                <li key={a.source} className="grid grid-cols-[3.25rem_1fr] gap-x-2 md:block">
                  <span className="font-semibold text-bare md:block">{a.day}</span>
                  <span className="text-ink-soft md:mt-1 md:block">
                    {a.text} <Cite id={a.source}>{a.link}</Cite>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </section>

      <section className="mx-auto mt-16 max-w-6xl px-5 sm:mt-20 sm:px-8" aria-labelledby="scale-h">
        <h2 id="scale-h" className="heading text-2xl">How much Bitcoin already has a visible key</h2>
        <dl className="mt-5 grid gap-px border border-rule bg-rule md:grid-cols-3">
          {estimates.map((e) => (
            <div key={e.source} className="bg-sheet px-5 py-4">
              <dt className="text-[0.875rem] text-muted">{e.who}</dt>
              <dd className="heading mt-1 text-2xl">{e.figure}</dd>
              <dd className="mt-1 text-[0.9375rem] text-ink-soft">
                {e.what} <Cite id={e.source}>{e.link}</Cite>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[0.9375rem] text-muted">
          These three figures measure different things. <Link href="/learn" className="link">Read how exposure happens</Link>
        </p>
      </section>

      <section className="mx-auto mt-16 max-w-6xl px-5 sm:mt-20 sm:px-8" aria-labelledby="biz-h">
        <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4 border border-ink bg-sheet p-5 sm:p-7">
          <div className="max-w-2xl">
            <h2 id="biz-h" className="heading text-2xl">Holding Bitcoin for a company, fund or clients?</h2>
            <p className="mt-2 text-ink-soft">
              A business assessment covers a whole book of addresses and ends in a report your auditor can check.
            </p>
          </div>
          <Link href="/business" className="inline-block bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft">
            See business assessments
          </Link>
        </div>
      </section>

      <section className="mx-auto mt-16 max-w-6xl px-5 sm:mt-20 sm:px-8" aria-labelledby="faq-h">
        <h2 id="faq-h" className="heading text-2xl">Common questions</h2>
        <div className="mt-4 border-t border-rule">
          {faq.map((item) => (
            <details key={item.q} className="group border-b border-rule">
              <summary className="flex items-baseline justify-between gap-6 py-3.5 font-semibold">
                <span>{item.q}</span>
                <span aria-hidden="true" className="text-muted group-open:hidden">+</span>
                <span aria-hidden="true" className="hidden text-muted group-open:inline">−</span>
              </summary>
              <p className="prose-block pb-5 text-ink-soft">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebApplication",
              name: site.name,
              url: site.url,
              description: site.description,
              applicationCategory: "SecurityApplication",
              operatingSystem: "Any",
              browserRequirements: "Requires JavaScript",
              offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
            },
            {
              "@type": "FAQPage",
              mainEntity: faq.map((f) => ({
                "@type": "Question",
                name: f.q,
                acceptedAnswer: { "@type": "Answer", text: f.a },
              })),
            },
          ],
        }}
      />
    </>
  );
}
