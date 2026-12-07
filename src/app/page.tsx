import Link from "next/link";
import { Checker } from "@/components/Checker";
import { Cite } from "@/components/Cite";
import { JsonLd } from "@/components/JsonLd";
import { KeyStrip } from "@/components/KeyStrip";
import { SampleLink } from "@/components/SampleLink";
import { plans, site } from "@/config/site";
import { faq } from "@/content/faq";

// Specification example values: the secp256k1 generator point and its HASH160 (BIP-173).
const EXAMPLE_KEY = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const EXAMPLE_HASH = "751e76e8199196d454941c45d1b3a323f1433bd6";

const scriptRows: { type: string; prefix: string; state: "yes" | "spend" | "draft"; when: string }[] = [
  { type: "P2PK", prefix: "no address", state: "yes", when: "From the moment the output is created. The key is the locking script." },
  { type: "P2PKH", prefix: "1…", state: "spend", when: "Only after the address spends for the first time." },
  { type: "P2SH", prefix: "3…", state: "spend", when: "Only after a spend reveals the script and the keys inside it." },
  { type: "P2WPKH", prefix: "bc1q… (42 characters)", state: "spend", when: "Only after the address spends for the first time." },
  { type: "P2WSH", prefix: "bc1q… (62 characters)", state: "spend", when: "Only after a spend reveals the script and the keys inside it." },
  { type: "P2TR, Taproot", prefix: "bc1p…", state: "yes", when: "From the moment the address exists. It encodes the output key directly." },
  { type: "P2MR, proposed", prefix: "bc1z…", state: "draft", when: "Draft BIP-360 removes the key-path spend. Not active on mainnet." },
];

export default function Home() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pt-8 sm:px-8 sm:pt-16">
        <div className="grid items-end gap-x-12 gap-y-8 lg:grid-cols-[1.25fr_1fr]">
          <div>
            <h1 className="display text-[clamp(1.75rem,8.2vw,2rem)] sm:text-6xl">Is the public key behind your Bitcoin already public?</h1>
            <p className="prose-block mt-5 text-[1.0625rem] text-ink-soft sm:mt-6 sm:text-lg">
              A quantum computer could only go after coins whose public key is visible. Paste your addresses to see
              which keys are and, where a spend revealed one, the transaction that did it.
            </p>
            <p className="prose-block mt-3 text-[1.0625rem] sm:mt-4 sm:text-lg">
              The addresses you check never reach us: your browser asks public block explorers directly. An
              address is public information that nobody can spend with today, and this site never asks for a
              private key or seed phrase.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 sm:mt-6">
              <SampleLink className="inline-block bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft">
                Try it with sample addresses
              </SampleLink>
              <p className="text-[0.9375rem] text-muted">
                No Bitcoin of your own? The sample includes the public key from Bitcoin&rsquo;s first block.
              </p>
            </div>
          </div>
          <figure className="grid gap-4 border-l-2 border-rule pl-5">
            <div>
              <figcaption className="mb-1.5 text-[0.875rem] text-muted">
                Before an address spends, the chain holds only a hash of the key
              </figcaption>
              <KeyStrip hex={EXAMPLE_HASH} mode="veil" cols={22} label="A public key hidden behind its hash" />
            </div>
            <div>
              <p className="mb-1.5 text-[0.875rem] text-muted">After one spend, the key itself is on-chain for good</p>
              <KeyStrip hex={EXAMPLE_KEY} mode="bare" unveil cols={22} label={`A revealed public key: ${EXAMPLE_KEY}`} />
            </div>
            <p className="text-[0.8125rem] text-muted">
              Example values from <Cite id="bip173">BIP-173</Cite>.
            </p>
          </figure>
        </div>

        <div id="check" className="mt-10 scroll-mt-6">
          <Checker />
        </div>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5 sm:px-8" aria-labelledby="two-h">
        <h2 id="two-h" className="display max-w-3xl text-3xl sm:text-4xl">
          Two different questions. We keep them separate.
        </h2>
        <div className="mt-8 grid gap-px border border-rule bg-rule md:grid-cols-2">
          <div className="bg-sheet p-6 sm:p-8">
            <h3 className="heading text-xl text-bare">Is the key visible?</h3>
            <div className="prose-block mt-3 text-ink-soft">
              <p>
                This is a fact about your address, and the blockchain records it. Either a public key has been
                published there or it has not.
              </p>
              <p>
                We answer it with seven fixed rules. When a spend published the key and we find that spend in the
                address&rsquo;s recent history, we show the transaction and the key itself, and your browser hashes
                that key to confirm it really belongs to your address.
              </p>
            </div>
          </div>
          <div className="bg-sheet p-6 sm:p-8">
            <h3 className="heading text-xl">Can anyone use it yet?</h3>
            <div className="prose-block mt-3 text-ink-soft">
              <p>
                This is a fact about quantum hardware, and it is the same for every address. Today the answer is no.{" "}
                <Cite id="nist8547">NIST</Cite> states that no cryptanalytically relevant quantum computer exists.
              </p>
              <p>
                <Cite id="google2026">Google Quantum AI&rsquo;s March 2026 paper</Cite> estimates the job at fewer
                than 500,000 physical qubits running for minutes.{" "}
                <Cite id="google2026blog">Google describes that</Cite> as an approximately 20-fold reduction in the
                qubits required, which is why exposure is worth knowing about now.
              </p>
            </div>
          </div>
        </div>
        <p className="prose-block mt-6 text-ink-soft">
          A single score cannot be checked, and it moves whenever someone changes a weighting. A rule and a
          transaction ID can be checked by anyone. <Link href="/methodology" className="link">Read the full methodology</Link>.
        </p>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5 sm:px-8" aria-labelledby="types-h">
        <h2 id="types-h" className="display max-w-3xl text-3xl sm:text-4xl">Which address types put the key on-chain</h2>
        <p className="prose-block mt-4 text-ink-soft">
          Adapted from the table in <Cite id="bip360">BIP-360</Cite>. &ldquo;After a spend&rdquo; is why address reuse
          matters: the first spend publishes the key, and everything left at, or later sent to, that address sits
          behind it.
        </p>
        <div className="mt-6 overflow-x-auto border border-rule bg-sheet">
          <table className="w-full min-w-[40rem] border-collapse text-left text-[0.9375rem]">
            <thead>
              <tr className="border-b border-rule text-[0.875rem] text-muted">
                <th scope="col" className="px-4 py-3 font-semibold sm:px-6">Output type</th>
                <th scope="col" className="px-4 py-3 font-semibold">Address starts with</th>
                <th scope="col" className="px-4 py-3 font-semibold">Key visible at rest</th>
                <th scope="col" className="px-4 py-3 font-semibold sm:pr-6">When</th>
              </tr>
            </thead>
            <tbody>
              {scriptRows.map((r) => (
                <tr key={r.type} className="border-b border-rule-soft last:border-b-0">
                  <th scope="row" className="whitespace-nowrap px-4 py-3 font-semibold sm:px-6">{r.type}</th>
                  <td className="hex px-4 py-3">{r.prefix}</td>
                  <td className="px-4 py-3">
                    {r.state === "yes" ? (
                      <span className="bg-bare-wash px-2 py-0.5 font-semibold text-bare">Always</span>
                    ) : r.state === "spend" ? (
                      <span className="bg-veil-wash px-2 py-0.5 font-semibold text-veil">After a spend</span>
                    ) : (
                      <span className="bg-amber-wash px-2 py-0.5 font-semibold text-amber">Not active</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-soft sm:pr-6">{r.when}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5 sm:px-8" aria-labelledby="scale-h">
        <h2 id="scale-h" className="display max-w-3xl text-3xl sm:text-4xl">How much Bitcoin is exposed depends on who is counting</h2>
        <p className="prose-block mt-4 text-ink-soft">
          Published estimates differ because they count different things. We quote them with their dates rather than
          pick one.
        </p>
        <dl className="mt-6 grid gap-px border border-rule bg-rule md:grid-cols-3">
          <div className="bg-sheet p-6">
            <dt className="text-[0.875rem] text-muted">Glassnode, 20 May 2026</dt>
            <dd className="mt-2">
              <span className="heading text-2xl">6.04 million BTC</span>
              <p className="mt-2 text-[0.9375rem] text-ink-soft">
                30.2% of issued supply has a visible key: 1.92 million from the script type itself, 4.12 million from
                how addresses were used. <Cite id="glassnode2026">Source</Cite>
              </p>
            </dd>
          </div>
          <div className="bg-sheet p-6">
            <dt className="text-[0.875rem] text-muted">BIP-361 draft, as of 1 March 2026</dt>
            <dd className="mt-2">
              <span className="heading text-2xl">Over 34%</span>
              <p className="mt-2 text-[0.9375rem] text-ink-soft">
                of all bitcoin &ldquo;have revealed a public key on-chain&rdquo;, according to the proposal&rsquo;s
                motivation section. <Cite id="bip361">Source</Cite>
              </p>
            </dd>
          </div>
          <div className="bg-sheet p-6">
            <dt className="text-[0.875rem] text-muted">Google Quantum AI, March 2026</dt>
            <dd className="mt-2">
              <span className="heading text-2xl">About 1.7 million BTC</span>
              <p className="mt-2 text-[0.9375rem] text-ink-soft">
                &ldquo;nearly 9% of all bitcoin&rdquo; sits in pay-to-public-key outputs alone, the oldest and most
                directly exposed type. <Cite id="google2026">Source</Cite>
              </p>
            </dd>
          </div>
        </dl>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5 sm:px-8" aria-labelledby="biz-h">
        <div className="grid gap-x-12 gap-y-8 border border-ink bg-sheet p-6 sm:p-10 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <h2 id="biz-h" className="display text-3xl sm:text-4xl">Holding Bitcoin for a company, fund or clients?</h2>
            <div className="prose-block mt-4 text-ink-soft">
              <p>
                The free check handles {site.freeLimit} addresses at a time. A business assessment covers a whole
                book of addresses: a deeper search for the transaction that revealed each exposed key, balances
                compared across two explorers, and a remediation plan with fee estimates, in a report you can hand to
                a board, an auditor or an insurer.
              </p>
              <p>
                It is vendor-neutral. We do not sell custody, a wallet or a token, so the report has nothing to steer
                you toward.
              </p>
            </div>
            <Link href="/business" className="mt-6 inline-block bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft">
              See business assessments
            </Link>
          </div>
          <dl className="grid content-start gap-px self-start border border-rule bg-rule">
            {[plans.free, plans.report, plans.treasury].map((p) => (
              <div key={p.name} className="flex items-baseline justify-between gap-4 bg-sheet px-4 py-3">
                <dt>
                  <span className="font-semibold">{p.name}</span>
                  <span className="block text-[0.875rem] text-muted">{p.limit}</span>
                </dt>
                <dd className="heading whitespace-nowrap text-lg">{p.price}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5 sm:px-8" aria-labelledby="faq-h">
        <h2 id="faq-h" className="display text-3xl sm:text-4xl">Questions people ask first</h2>
        <div className="mt-6 border-t border-rule">
          {faq.map((item) => (
            <details key={item.q} className="group border-b border-rule">
              <summary className="flex items-baseline justify-between gap-6 py-4 font-semibold">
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
