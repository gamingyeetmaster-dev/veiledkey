import type { Metadata } from "next";
import Link from "next/link";
import { Cite } from "@/components/Cite";
import { JsonLd } from "@/components/JsonLd";
import { KeyStrip } from "@/components/KeyStrip";
import { site } from "@/config/site";
import { pageMeta } from "@/lib/meta";

export const metadata: Metadata = pageMeta(
  "/learn",
  "Bitcoin and quantum computers: what public-key exposure means",
  "A plain-language guide to Bitcoin's quantum exposure: why visible public keys matter, which address types reveal them, what BIP-360 would change, and what holders can do now.",
);

// Adapted from the table in BIP-360.
const scriptRows: { type: string; prefix: string; state: "yes" | "spend" | "draft"; when: string }[] = [
  { type: "P2PK", prefix: "no address", state: "yes", when: "From the moment the output is created. The key is the locking script." },
  { type: "P2PKH", prefix: "1…", state: "spend", when: "Only after the address spends for the first time." },
  { type: "P2SH", prefix: "3…", state: "spend", when: "Only after a spend reveals the script and the keys inside it." },
  { type: "P2WPKH", prefix: "bc1q… (42 characters)", state: "spend", when: "Only after the address spends for the first time." },
  { type: "P2WSH", prefix: "bc1q… (62 characters)", state: "spend", when: "Only after a spend reveals the script and the keys inside it." },
  { type: "P2TR, Taproot", prefix: "bc1p…", state: "yes", when: "From the moment the address exists. It encodes the output key directly." },
  { type: "P2MR, proposed", prefix: "bc1z…", state: "draft", when: "Draft BIP-360 removes the key-path spend. Not active on mainnet." },
];

const toc = [
  ["hash", "Why a hash protects a key"],
  ["reuse", "Why address reuse is the main cause"],
  ["taproot", "Why Taproot is different"],
  ["types", "Which address types show the key"],
  ["december", "What changed in December 2026"],
  ["today", "What a quantum computer could do today"],
  ["two-attacks", "At-rest and on-spend attacks"],
  ["proposals", "What Bitcoin developers are proposing"],
  ["do", "What a holder can do now"],
];

export default function Learn() {
  return (
    <article className="mx-auto max-w-4xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="display text-4xl sm:text-5xl">Bitcoin, quantum computers and the public key</h1>
      <p className="prose-block mt-6 text-lg text-ink-soft">
        Headlines say a third of all bitcoin is &ldquo;quantum vulnerable&rdquo;. This guide explains what that phrase
        measures, what it leaves out, and how to tell which side of the line your own coins are on. Figures and
        quotations link to their sources.
      </p>
      <nav aria-label="On this page" className="mt-8 border-l-2 border-rule pl-5 text-[0.9375rem]">
        <ul className="grid gap-1.5">
          {toc.map(([id, label]) => (
            <li key={id}>
              <a className="link" href={`#${id}`}>{label}</a>
            </li>
          ))}
        </ul>
      </nav>

      <h2 id="hash" className="heading mt-14 scroll-mt-6 text-2xl">Why a hash protects a key</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          Every bitcoin is locked to a script. For most addresses that script contains a hash of a public key, not the
          key itself. <Cite id="devguide-p2pk">The Bitcoin developer guide</Cite> describes the design as keeping
          public keys &ldquo;hidden (hashed) until the first time satoshis sent to those addresses are spent.&rdquo;
        </p>
        <p>
          Shor&rsquo;s algorithm attacks the mathematical link between a public key and its private key. A hash has no
          such structure to exploit, so a coin whose key has never been published is out of that algorithm&rsquo;s
          reach.
        </p>
      </div>
      <div className="mt-6 grid gap-4 border border-rule bg-sheet p-5">
        <div>
          <p className="mb-1.5 text-[0.875rem] text-muted">What the chain stores for an unspent address: a 20-byte hash</p>
          <KeyStrip hex="751e76e8199196d454941c45d1b3a323f1433bd6" mode="veil" label="Hash of a public key" />
        </div>
        <div>
          <p className="mb-1.5 text-[0.875rem] text-muted">What a spend publishes: the 33-byte key</p>
          <KeyStrip hex="0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798" mode="bare" label="A public key" />
        </div>
      </div>

      <h2 id="reuse" className="heading mt-14 scroll-mt-6 text-2xl">Why address reuse is the main cause</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          To spend, you must show the public key so the network can check your signature. From then on that key is in
          the blockchain permanently. If the address still holds coins afterwards, or receives more later, those coins
          sit behind a key anyone can read.
        </p>
        <p>
          <Cite id="glassnode2026">Glassnode&rsquo;s May 2026 study</Cite> found 6.04 million BTC with visible keys and
          attributed 4.12 million of it to this &ldquo;operational&rdquo; cause rather than to the script type. The
          same study puts exchange-related balances at about 40% of that operational figure.
        </p>
      </div>

      <h2 id="taproot" className="heading mt-14 scroll-mt-6 text-2xl">Why Taproot is different</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          Taproot addresses, the ones starting with <span className="hex">bc1p</span>, encode a public key directly
          (<Cite id="bip341">BIP-341</Cite>). There is no hash in front of it, so the key is visible from the moment the
          address is shared, whether or not it has ever spent. The same is true of the very early pay-to-public-key
          outputs, which <Cite id="google2026">Google&rsquo;s paper</Cite> counts at a little over 1.7 million BTC.
        </p>
        <p>
          This was a deliberate choice. <Cite id="bip341">BIP-341&rsquo;s rationale</Cite> says that putting the key
          in the output saves space, and argues that hiding a key behind a hash protects against quantum computers
          only weakly, because coins are unprotected while a spend confirms and much of the supply already has visible
          keys. It does mean a Taproot address is always reported as exposed here.
        </p>
      </div>

      <h2 id="types" className="heading mt-14 scroll-mt-6 text-2xl">Which address types show the key</h2>
      <p className="prose-block mt-4 text-ink-soft">
        Adapted from the table in <Cite id="bip360">BIP-360</Cite>. &ldquo;After a spend&rdquo; is why address reuse
        matters: the first spend publishes the key, and everything left at that address, or sent to it later, sits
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

      <h2 id="december" className="heading mt-14 scroll-mt-6 text-2xl">What changed in December 2026</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          On 2 December the US Office of the National Cyber Director, the NSA and CISA published{" "}
          <Cite id="cisa2026">a joint statement</Cite> saying that American &ldquo;Super Intelligence&rdquo;
          companies, its term for the developers of so-called frontier models, have disclosed discoveries that
          &ldquo;impact the security of some cryptography currently in use&rdquo;. It names no algorithm, and gives
          the agencies&rsquo; assessment that these advances &ldquo;do not present an immediate and widespread threat
          to that cryptography&rdquo;.
        </p>
        <p>
          On 3 December <Cite id="chrome2026">Google said</Cite> Chrome is moving the web to post-quantum
          cryptography &ldquo;at a further accelerated pace to reflect increased urgency&rdquo;, and intends to stop
          trusting certificate-authority keys on the P-256 elliptic curve from 15 March 2027. The post does not
          mention Bitcoin, which uses a different curve of the same size, secp256k1.
        </p>
        <p>
          The same day <Cite id="devs2026">nine Bitcoin developers</Cite> wrote that they are making post-quantum
          signatures &ldquo;our top priority&rdquo; and intend to draft proposals by the end of January 2027. They
          added: &ldquo;We are not aware of any concrete attacks, and have no non-public information, but feel the
          time to act is now.&rdquo;
        </p>
        <p>
          No statement says a Bitcoin key has been broken. The agencies and Google both say their work on new
          cryptography has been accelerated, and the developers say &ldquo;the time to act is now&rdquo;. An attack
          on Bitcoin&rsquo;s signatures would have to start from a visible public key, whether it comes from a
          quantum computer or from new mathematics. This site checks for that.
        </p>
      </div>

      <h2 id="today" className="heading mt-14 scroll-mt-6 text-2xl">What a quantum computer could do today</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          Nothing to a Bitcoin key. <Cite id="nist8547">NIST&rsquo;s transition report</Cite>, finalised in October
          2026, sets dates for retiring today&rsquo;s signature algorithms while acknowledging that no cryptanalytically
          relevant quantum computer exists yet.
        </p>
        <p>
          What has changed is the estimate of what one would need. In March 2026{" "}
          <Cite id="google2026">Google Quantum AI</Cite> reported resource estimates for the 256-bit elliptic-curve
          problem: circuits that use fewer than 1,200 logical qubits and 90 million Toffoli gates, which it estimated a
          superconducting machine with fewer than half a million physical qubits could run in minutes. Google did not
          share the circuits themselves and published a zero-knowledge proof of them instead (
          <Cite id="google2026blog">their explanation</Cite>). Other 2026 estimates assume different hardware and
          arrive at different figures.
        </p>
        <p>
          Nobody can responsibly give a date. The useful point is that exposure is permanent while hardware only
          improves, so the question is how long a visible key will keep holding value.
        </p>
      </div>

      <h2 id="two-attacks" className="heading mt-14 scroll-mt-6 text-2xl">At-rest and on-spend attacks</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          <Cite id="google2026">Google&rsquo;s paper</Cite> defines at-rest attacks as those &ldquo;targeting public
          keys that remain exposed onchain or offchain for long periods of time&rdquo; and on-spend attacks as those
          &ldquo;targeting transactions in transit.&rdquo; <Cite id="bip360">BIP-360</Cite> uses the names
          long-exposure and short-exposure for the same split.
        </p>
        <p>
          The difference matters because an at-rest attacker has unlimited time, while an on-spend attacker has to beat
          the next block. The first can be avoided today with care. The second needs a change to Bitcoin itself.
        </p>
      </div>

      <h2 id="proposals" className="heading mt-14 scroll-mt-6 text-2xl">What Bitcoin developers are proposing</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          <Cite id="bip360">BIP-360</Cite> proposes a new output type, pay-to-Merkle-root, with addresses starting{" "}
          <span className="hex">bc1z</span>. It works like Taproot without the key-path spend, so no public key sits
          on-chain at rest. It is a draft. It does not add a post-quantum signature scheme and it is not active.
        </p>
        <p>
          <Cite id="bip361">BIP-361</Cite>, also a draft, sketches a staged retirement of today&rsquo;s signature
          schemes once a post-quantum one exists. NIST has standardised candidates such as ML-DSA (
          <Cite id="fips204">FIPS 204</Cite>) and SLH-DSA (<Cite id="fips205">FIPS 205</Cite>); Bitcoin has not chosen
          one.
        </p>
      </div>

      <h2 id="do" className="heading mt-14 scroll-mt-6 text-2xl">What a holder can do now</h2>
      <ul className="prose-block mt-4 grid list-disc gap-2 pl-5 text-ink-soft">
        <li>Find out which of your addresses already have a visible key. That is what the check on this site does.</li>
        <li>Use each address once. Receive to a fresh address, and when you spend, spend the whole balance.</li>
        <li>
          If an exposed address holds a meaningful balance, consider moving it once to a fresh address that hides its
          key behind a hash (<span className="hex">bc1q</span>, not Taproot <span className="hex">bc1p</span>). Read
          the <Link className="link" href="/methodology">caveats</Link> first: the move publishes the old key for
          good, the coins being moved are at risk until the transaction confirms, and the new address is not
          post-quantum.
        </li>
        <li>Treat an xpub like a list of public keys, because it is one. Share it only where you must.</li>
        <li>Never give a seed phrase or private key to any checker. None is needed.</li>
      </ul>

      <p className="mt-12">
        <Link href="/#check" className="inline-block bg-ink px-5 py-2.5 font-semibold text-white hover:bg-ink-soft">
          Check your addresses
        </Link>
      </p>

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Article",
          headline: "Bitcoin, quantum computers and the public key",
          description: metadata.description,
          author: { "@type": "Organization", name: site.name, url: site.url },
          publisher: { "@type": "Organization", name: site.name, url: site.url },
          mainEntityOfPage: `${site.url}/learn`,
        }}
      />
    </article>
  );
}
