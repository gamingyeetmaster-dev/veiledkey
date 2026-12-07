import type { Metadata } from "next";
import Link from "next/link";
import { Cite, SourceList } from "@/components/Cite";
import { CITATION_LIST } from "@/engine/citations";
import { REMEDIATION_CAVEATS } from "@/engine/remediation";
import { EXPLOITABILITY, EXPOSURE_LABEL, LIMITATIONS, RULES } from "@/engine/rules";
import { METHODOLOGY_VERSION } from "@/engine/types";
import { site } from "@/config/site";
import { pageMeta } from "@/lib/meta";

export const metadata: Metadata = pageMeta(
  "/methodology",
  "Methodology: the seven rules, the evidence and the limits",
  "How Veiledkey classifies Bitcoin public-key exposure: seven deterministic rules, locally verified on-chain evidence, data sources, and what the check cannot see.",
);

export default function Methodology() {
  return (
    <article className="mx-auto max-w-4xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="display text-4xl sm:text-5xl">Methodology</h1>
      <p className="mt-3 text-[0.9375rem] text-muted">
        Version {METHODOLOGY_VERSION}. Sources last verified {site.sourcesVerified}.
      </p>
      <div className="prose-block mt-6 text-lg text-ink-soft">
        <p>
          Every result on this site comes from the rules on this page applied to public chain data. There is no
          score, no weighting and no machine-learning model. Given the same list of addresses, the same chain data
          and the same search depth, the result is always the same, and you can reproduce it by hand.
        </p>
      </div>

      <h2 className="heading mt-14 text-2xl">What is being measured</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          Bitcoin signatures use the secp256k1 elliptic curve (<Cite id="sec2">SEC 2</Cite>). Shor&rsquo;s algorithm
          (<Cite id="shor">Shor, 1995</Cite>) can recover a private key from its public key on a sufficiently large
          fault-tolerant quantum computer. It cannot do that from a hash of the key. So the first question for any
          coin is whether its public key has been published.
        </p>
        <p>
          Researchers split the threat in two. <Cite id="bip360">BIP-360</Cite> calls them long-exposure and
          short-exposure attacks; <Cite id="google2026">Google&rsquo;s 2026 paper</Cite> calls them at-rest and
          on-spend attacks. An at-rest attack targets keys that stay visible for a long time. An on-spend attack
          targets the key while a transaction waits to confirm. This assessment measures at-rest exposure. On-spend
          exposure applies to every transaction type Bitcoin has today, because the key is public by the time a
          spend is broadcast, so careful address handling cannot remove it.
        </p>
      </div>

      <h2 className="heading mt-14 text-2xl">The seven rules</h2>
      <div className="mt-6 grid gap-px border border-rule bg-rule">
        {Object.values(RULES).map((r) => (
          <section key={r.id} className="bg-sheet p-5 sm:p-6" id={r.id}>
            <h3 className="heading text-lg">
              {r.id}. {r.title}
            </h3>
            <p className="mt-1 text-[0.875rem] font-semibold text-muted">Result: {EXPOSURE_LABEL[r.exposure]}</p>
            <div className="prose-block mt-3 text-[0.9375rem] text-ink-soft">
              <p>
                <strong className="text-ink">Condition.</strong> {r.condition}
              </p>
              <p>
                <strong className="text-ink">Why.</strong> {r.rationale}
              </p>
              <p className="text-[0.875rem]">
                Sources:{" "}
                {r.citations.map((c, i) => (
                  <span key={c}>
                    {i > 0 && "; "}
                    <Cite id={c} />
                  </span>
                ))}
              </p>
            </div>
          </section>
        ))}
      </div>

      <h2 className="heading mt-14 text-2xl">How an address becomes a finding</h2>
      <ol className="prose-block mt-4 grid list-decimal gap-3 pl-5 text-ink-soft">
        <li>
          <strong className="text-ink">Decode locally.</strong> Base58Check, Bech32 (<Cite id="bip173">BIP-173</Cite>)
          and Bech32m (<Cite id="bip350">BIP-350</Cite>) are decoded in your browser, with checksums and witness
          program lengths enforced. Testnet addresses and extended public keys are refused, and anything recognised
          as a private key, an extended private key or a seed phrase stops the check before a single request is
          made.
        </li>
        <li>
          <strong className="text-ink">Read the counts.</strong> Your browser asks{" "}
          <Cite id="mempool-api">mempool.space</Cite> for the address&rsquo;s funded and spent output totals, confirmed
          and unconfirmed. Responses are validated; totals are handled as exact integers.
        </li>
        <li>
          <strong className="text-ink">Apply one rule.</strong> The script type, together with the funded and spent
          output counts, selects exactly one of the seven rules.
        </li>
        <li>
          <strong className="text-ink">Find the proof.</strong> For an address exposed by a spend, the page searches
          the address&rsquo;s most recent transactions (25 to 75 at first, up to 300 on request) for a spend and reads
          the public key or script it revealed. If none is found in that range, the finding says so.
        </li>
        <li>
          <strong className="text-ink">Verify the proof.</strong> The revealed key or script is hashed in your browser
          (HASH160 or SHA-256) and must equal the hash inside your address. Evidence that does not match is thrown
          away, never shown. Every key a report lists is tied to the address in this way: it hashes to the
          address, it is written inside a script that hashes to the address, or that script holds the key&rsquo;s
          hash in the standard pay-to-key-hash form. That link does not depend on trusting the explorer. A key
          that a script checked a signature against but that cannot be tied to the address like this is not listed;
          when no key can be listed at all, the finding says that a key was published without naming one. The transaction ID, the block height, the balances and the statement
          that an address has never spent do come from the explorer.
        </li>
        <li>
          <strong className="text-ink">Cross-check.</strong> Optionally, the same counts are read from{" "}
          <Cite id="esplora-api">blockstream.info</Cite>, a separately operated explorer, and compared. The two
          services run related software, so agreement shows they hold the same data, not that two unrelated
          implementations reached the same answer. When only one of them reports a spend, the more cautious reading
          is shown.
        </li>
        <li>
          <strong className="text-ink">Link shared keys.</strong> Each revealed key is converted to every single-key
          script form it can control. If one of those is another address in your list, that address is marked exposed
          under rule R7.
        </li>
      </ol>

      <h2 className="heading mt-14 text-2xl">The second axis: can a quantum computer attack it today</h2>
      <div className="prose-block mt-4 text-ink-soft">
        {EXPLOITABILITY.body.map((p) => (
          <p key={p.slice(0, 24)}>{p}</p>
        ))}
        <p>
          For context on timelines: <Cite id="nist8547">NIST IR 8547</Cite> schedules quantum-vulnerable signature
          algorithms, ECDSA included, to be deprecated after 2030 and disallowed in US federal standards after 2035.
          Bitcoin is not bound by that schedule, but it shows when a cautious standards body expects the transition
          to be finished. NIST has standardised post-quantum
          signatures in <Cite id="fips204">FIPS 204</Cite> and <Cite id="fips205">FIPS 205</Cite>. Bitcoin has not yet
          adopted any; <Cite id="bip360">BIP-360</Cite> and <Cite id="bip361">BIP-361</Cite> are drafts.
        </p>
      </div>

      <h2 className="heading mt-14 text-2xl">The remediation estimate</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          When a balance sits behind an exposed key, the report estimates the block space and fee needed to sweep it to
          a fresh pay-to-witness-public-key-hash address. Input and output sizes use the virtual-size accounting of{" "}
          <Cite id="bip141">BIP-141</Cite> and the component sizes listed by the{" "}
          <Cite id="optech-calc">Bitcoin Optech calculator</Cite>: 148 vbytes for a P2PKH input, 68 for P2WPKH, 57.5
          for a Taproot key-path input, 31 for the output. A P2PKH input whose revealed key is uncompressed is counted
          at 180. Multisig inputs are sized from the script found in the evidence. Fee rates are read live.
        </p>
      </div>
      <ul className="prose-block mt-4 grid list-disc gap-1.5 pl-5 text-[0.9375rem] text-ink-soft">
        {REMEDIATION_CAVEATS.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>

      <h2 id="limits" className="heading mt-14 scroll-mt-6 text-2xl">Known limits</h2>
      <ul className="prose-block mt-4 grid list-disc gap-2 pl-5 text-ink-soft">
        {LIMITATIONS.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>

      <h2 className="heading mt-14 text-2xl">How the rules are tested</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          Address decoding is tested against the published vectors in BIP-173, BIP-350 and BIP-341, and against
          Bitcoin Core&rsquo;s own <span className="hex">key_io</span> test data, including the cases that must be
          rejected. Evidence extraction is tested against recorded mainnet spends of each script type, with tampered
          copies that must fail verification. Live tests confirm that mempool.space and blockstream.info agree on
          reference addresses.
        </p>
      </div>

      <h2 className="heading mt-14 text-2xl">Sources</h2>
      <div className="mt-4">
        <SourceList ids={CITATION_LIST.map((c) => c.id)} />
      </div>

      <p className="mt-12">
        <Link href="/#check" className="inline-block bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft">
          Check your addresses
        </Link>
      </p>
    </article>
  );
}
