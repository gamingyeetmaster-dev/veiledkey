/**
 * Citation registry. Every factual claim on the site and in reports points to
 * an entry here. Primary sources only: specifications, standards bodies and
 * the papers themselves.
 */
export interface Citation {
  id: string;
  title: string;
  publisher: string;
  date: string;
  url: string;
}

const list: Citation[] = [
  {
    id: "bip141",
    title: "BIP-141: Segregated Witness (Consensus layer)",
    publisher: "Bitcoin Improvement Proposals",
    date: "2015",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0141.mediawiki",
  },
  {
    id: "bip173",
    title: "BIP-173: Base32 address format for native v0-16 witness outputs",
    publisher: "Bitcoin Improvement Proposals",
    date: "2017",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0173.mediawiki",
  },
  {
    id: "bip350",
    title: "BIP-350: Bech32m format for v1+ witness addresses",
    publisher: "Bitcoin Improvement Proposals",
    date: "2020",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0350.mediawiki",
  },
  {
    id: "bip341",
    title: "BIP-341: Taproot: SegWit version 1 spending rules",
    publisher: "Bitcoin Improvement Proposals",
    date: "2020",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0341.mediawiki",
  },
  {
    id: "bip13",
    title: "BIP-13: Address Format for pay-to-script-hash",
    publisher: "Bitcoin Improvement Proposals",
    date: "2011",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0013.mediawiki",
  },
  {
    id: "bip360",
    title: "BIP-360: Pay-to-Merkle-Root (P2MR), draft",
    publisher: "Bitcoin Improvement Proposals",
    date: "2024, revised 2026",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki",
  },
  {
    id: "bip361",
    title: "BIP-361: Post Quantum Migration and Legacy Signature Sunset, draft",
    publisher: "Bitcoin Improvement Proposals",
    date: "2026",
    url: "https://github.com/bitcoin/bips/blob/master/bip-0361.mediawiki",
  },
  {
    id: "devguide-p2pk",
    title: "Bitcoin Developer Guide: Transactions (standard transaction types)",
    publisher: "developer.bitcoin.org",
    date: "ongoing",
    url: "https://developer.bitcoin.org/devguide/transactions.html",
  },
  {
    id: "sec2",
    title: "SEC 2: Recommended Elliptic Curve Domain Parameters, version 2.0 (secp256k1)",
    publisher: "Standards for Efficient Cryptography Group",
    date: "2010",
    url: "https://www.secg.org/sec2-v2.pdf",
  },
  {
    id: "shor",
    title: "Polynomial-Time Algorithms for Prime Factorization and Discrete Logarithms on a Quantum Computer",
    publisher: "Peter W. Shor, arXiv:quant-ph/9508027",
    date: "1995",
    url: "https://arxiv.org/abs/quant-ph/9508027",
  },
  {
    id: "google2026",
    title: "Securing Elliptic Curve Cryptocurrencies against Quantum Vulnerabilities: Resource Estimates and Mitigations",
    publisher: "Babbush et al., Google Quantum AI; IACR ePrint 2026/625",
    date: "March 2026",
    url: "https://eprint.iacr.org/2026/625",
  },
  {
    id: "google2026blog",
    title: "Safeguarding cryptocurrency by disclosing quantum vulnerabilities responsibly",
    publisher: "Google Research",
    date: "31 March 2026",
    url: "https://research.google/blog/safeguarding-cryptocurrency-by-disclosing-quantum-vulnerabilities-responsibly/",
  },
  {
    id: "nist8547",
    title: "NIST IR 8547: Transition to Post-Quantum Cryptography Standards",
    publisher: "National Institute of Standards and Technology",
    date: "27 October 2026",
    url: "https://csrc.nist.gov/pubs/ir/8547/final",
  },
  {
    id: "cisa2026",
    title: "Joint Statement on Recent Advances in Cryptographic and Cybersecurity Capabilities",
    publisher: "Office of the National Cyber Director, National Security Agency and Cybersecurity and Infrastructure Security Agency",
    date: "2 December 2026",
    url: "https://www.cisa.gov/news-events/news/joint-statement-recent-advances-cryptographic-and-cybersecurity-capabilities",
  },
  {
    id: "chrome2026",
    title: "Keeping HTTPS Connections Safe in Chrome",
    publisher: "Chrome Security Team, Google",
    date: "3 December 2026",
    url: "https://blog.google/security/keeping-https-connections-safe-in-chrome/",
  },
  {
    id: "devs2026",
    title: "Joint statement on post-quantum signature prioritization",
    publisher: "Nine Bitcoin developers, on Delving Bitcoin",
    date: "3 December 2026",
    url: "https://delvingbitcoin.org/t/joint-statement-on-post-quantum-signature-prioritization/3166",
  },
  {
    id: "fips204",
    title: "FIPS 204: Module-Lattice-Based Digital Signature Standard (ML-DSA)",
    publisher: "National Institute of Standards and Technology",
    date: "August 2024",
    url: "https://csrc.nist.gov/pubs/fips/204/final",
  },
  {
    id: "fips205",
    title: "FIPS 205: Stateless Hash-Based Digital Signature Standard (SLH-DSA)",
    publisher: "National Institute of Standards and Technology",
    date: "August 2024",
    url: "https://csrc.nist.gov/pubs/fips/205/final",
  },
  {
    id: "glassnode2026",
    title: "Measuring Bitcoin's Quantum-Exposed Supply",
    publisher: "Glassnode Research",
    date: "20 May 2026",
    url: "https://research.glassnode.com/measuring-bitcoins-quantum-exposed-supply/",
  },
  {
    id: "optech-calc",
    title: "Bitcoin Optech transaction size calculator",
    publisher: "Bitcoin Optech",
    date: "ongoing",
    url: "https://bitcoinops.org/en/tools/calc-size/",
  },
  {
    id: "mempool-api",
    title: "mempool.space REST API documentation",
    publisher: "mempool.space",
    date: "ongoing",
    url: "https://mempool.space/docs/api/rest",
  },
  {
    id: "esplora-api",
    title: "Esplora HTTP API",
    publisher: "Blockstream",
    date: "ongoing",
    url: "https://github.com/Blockstream/esplora/blob/master/API.md",
  },
];

export const CITATIONS: Record<string, Citation> = Object.fromEntries(list.map((c) => [c.id, c]));
export const CITATION_LIST: Citation[] = list;
