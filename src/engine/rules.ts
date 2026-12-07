/**
 * The complete rule set. Classification is a lookup over these seven rules;
 * there is no scoring, weighting or model inference anywhere in the engine.
 */
import type { ExposureClass, RuleId } from "./types.ts";

export interface Rule {
  id: RuleId;
  exposure: ExposureClass;
  title: string;
  condition: string;
  rationale: string;
  /** Keys into the citation registry. */
  citations: string[];
}

export const RULES: Record<RuleId, Rule> = {
  R1: {
    id: "R1",
    exposure: "exposed_script",
    title: "Public key is the locking script",
    condition: "A public key was supplied and a pay-to-public-key (P2PK) output paying it exists on-chain.",
    rationale:
      "A P2PK output stores the full public key in the locking script, so the key has been public since the output was created.",
    citations: ["bip360", "google2026", "devguide-p2pk"],
  },
  R2: {
    id: "R2",
    exposure: "exposed_script",
    title: "Taproot output key is in the locking script",
    condition:
      "The address is witness version 1 with a 32-byte program (P2TR), and the program is the x-coordinate of a point on the curve.",
    rationale:
      "A Taproot address encodes the tweaked output key directly. Anyone who can solve for that key's discrete logarithm can use the key-path spend.",
    citations: ["bip341", "bip360", "google2026"],
  },
  R3: {
    id: "R3",
    exposure: "exposed_spent",
    title: "A confirmed spend revealed the key",
    condition:
      "The address is P2PKH, P2SH, P2WPKH or P2WSH and the indexer reports at least one confirmed spent output.",
    rationale:
      "Spending from a hashed address publishes the public key or the full script in the transaction. The hash no longer hides it, and anything still held at, or later sent to, the same address sits behind a public key.",
    citations: ["bip360", "google2026", "bip141"],
  },
  R4: {
    id: "R4",
    exposure: "exposed_pending",
    title: "An unconfirmed spend has broadcast the key",
    condition:
      "The address is a hashed type with no confirmed spend, and the indexer's mempool shows at least one output being spent.",
    rationale:
      "The spending transaction is public as soon as it is broadcast. If it confirms, the address moves to rule R3.",
    citations: ["bip360", "google2026"],
  },
  R5: {
    id: "R5",
    exposure: "not_exposed",
    title: "Key is still behind a hash",
    condition:
      "The address is P2PKH, P2SH, P2WPKH or P2WSH and the indexer reports no spent outputs, confirmed or unconfirmed.",
    rationale:
      "No spend from this address has published its key or script; only a hash of it is on-chain here. It becomes public the first time the owner spends. This rule sees one address at a time: the same key can still be visible under another address type or off-chain.",
    citations: ["bip360", "google2026"],
  },
  R6: {
    id: "R6",
    exposure: "unknown",
    title: "No rule decides this script",
    condition:
      "One of: a valid SegWit address whose witness version or program length has no defined meaning on mainnet; a Taproot program that is not a point on the curve; a spend that revealed a script containing no public key; or a public key with no pay-to-public-key output on-chain.",
    rationale:
      "Future witness versions are reserved for soft forks, a script without a key gives a quantum attacker no key to target, and a key that is not on-chain is not exposed by the chain. In each case the engine reports that it has no rule, and does not guess.",
    citations: ["bip141", "bip350", "bip360"],
  },
  R7: {
    id: "R7",
    exposure: "exposed_linked",
    title: "Same key is revealed elsewhere in this assessment",
    condition:
      "The address has no spend of its own, but a public key revealed by another assessed script hashes to this address.",
    rationale:
      "An address of these types is a hash of a public key, so one key maps to several addresses. Once the public key is known from any of them, every address derived from it is exposed.",
    citations: ["devguide-p2pk", "bip141", "bip360"],
  },
};

export const EXPOSURE_LABEL: Record<ExposureClass, string> = {
  exposed_script: "Key exposed by script type",
  exposed_spent: "Key exposed by a past spend",
  exposed_pending: "Key exposed by a pending spend",
  exposed_linked: "Key exposed through a linked script",
  not_exposed: "Key not exposed on-chain",
  unknown: "Not classified",
};

export const EXPOSURE_SHORT: Record<ExposureClass, string> = {
  exposed_script: "Exposed",
  exposed_spent: "Exposed",
  exposed_pending: "Exposed",
  exposed_linked: "Exposed",
  not_exposed: "Not exposed",
  unknown: "Unclassified",
};

export function isExposed(c: ExposureClass): boolean {
  return c === "exposed_script" || c === "exposed_spent" || c === "exposed_pending" || c === "exposed_linked";
}

/**
 * The second axis, deliberately constant: whether an exposed key can be
 * attacked today. It does not vary per address, so it is stated once.
 *
 * `recent` is the short form of the December 2026 paragraph in `body`, shown
 * beside the headline so that "no quantum computer can" is not read as "no
 * one is worried".
 */
/**
 * What the site can honestly say about attacks on a visible key, with the date
 * it was last checked against public reporting. It is a statement of what we
 * know, not a guarantee. Re-check and move the date together.
 */
export const NO_ATTACK_AS_OF = "7 December 2026";
export const NO_KNOWN_ATTACK = `As of ${NO_ATTACK_AS_OF} we know of no published attack that recovers a Bitcoin private key from its public key.`;

export const EXPLOITABILITY = {
  headline: "Not exploitable with any publicly known quantum computer today",
  recent: `In December 2026 US cyber agencies said discoveries disclosed by US technology companies affect \u201csome cryptography currently in use\u201d, without naming which. ${NO_KNOWN_ATTACK}`,
  body: [
    "An attack on a key has to start from the public key. With published methods, the only practical way to recover the private key from it is to run Shor's algorithm on a fault-tolerant, cryptanalytically relevant quantum computer. NIST's October 2026 transition report states that no such computer currently exists.",
    "A widely cited public estimate, from Google Quantum AI in March 2026, is that breaking a 256-bit elliptic-curve key would take fewer than 500,000 physical qubits running for minutes on a superconducting architecture with 0.1% physical error rates. Other published estimates assume different hardware and arrive at different figures. All of them describe what would be needed, not a machine that has been built.",
    `On 2 December 2026 the US Office of the National Cyber Director, the NSA and CISA said that American \u201cSuper Intelligence\u201d companies, the statement's term for the developers of so-called frontier models, have disclosed discoveries that \u201cimpact the security of some cryptography currently in use\u201d, and that these advances \u201cdo not present an immediate and widespread threat to that cryptography\u201d. The statement names no algorithm. The next day nine Bitcoin developers made post-quantum signatures their \u201ctop priority\u201d and said they were \u201cnot aware of any concrete attacks\u201d. ${NO_KNOWN_ATTACK}`,
    "Exposure matters because it is permanent. A key that is public today stays public. A future attack on that key, quantum or classical, could reach the funds behind it even if the owner never touches them again.",
  ],
  citations: ["google2026", "google2026blog", "nist8547", "cisa2026", "devs2026"],
} as const;

export const LIMITATIONS: string[] = [
  "Only on-chain Bitcoin mainnet data is assessed. A public key can also become known off-chain: through a signed message, a spend of the same key on a fork such as Bitcoin Cash, or an extended public key (xpub) shared with a wallet service, exchange or accountant.",
  "\"Not exposed\" means no spend from that address has published its key. Linked exposure (rule R7) is detected only between scripts in the same assessment, so a never-spent address can still share a key with a P2PK output or another address that was not included.",
  "Classification relies on the transaction counts reported by the block explorer API. Where evidence is shown, the revealed key or script has been re-hashed locally and matched to the address; where it is not, the finding rests on the indexer's spent-output count.",
  "A multisig or other script address counts as exposed once its script is revealed and contains a public key, even though an attacker would need to break as many keys as the script's threshold requires. A revealed script with no public key is reported as not classified.",
  "Balances and exposure reflect the chain at the time of the assessment and change as transactions confirm.",
  "This is a technical exposure assessment. It is not an audit opinion, a guarantee of security, or financial advice.",
];
