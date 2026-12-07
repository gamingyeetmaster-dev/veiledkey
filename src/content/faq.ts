import { NO_KNOWN_ATTACK } from "@/engine/rules";

export const faq: { q: string; a: string }[] = [
  {
    q: "Is my Bitcoin at risk right now?",
    a: `${NO_KNOWN_ATTACK} NIST's October 2026 report says no quantum computer able to do it exists. In December 2026 US cyber agencies said newly disclosed discoveries affect some cryptography in use, without naming which, and nine Bitcoin developers made post-quantum signatures their top priority while saying they knew of no concrete attack. A visible key is what such an attack would start from, and this check shows whether yours is visible.`,
  },
  {
    q: "Do I need to enter a private key or seed phrase?",
    a: "No, and you should never paste one into any website. The check only needs public addresses. Before anything is sent, the page looks for private keys, extended private keys and seed phrases in what you pasted. When it recognises one it clears the field and sends nothing. No detector catches every case, so treat it as a safety net.",
  },
  {
    q: "Can you see which addresses I check?",
    a: "No. Your browser asks mempool.space and blockstream.info for public chain data directly, and this site's servers never receive your addresses. Those two services see each address with your IP address, as they would if you used their own sites. They can also tell that the request came from this site, and that addresses checked together arrived together. When a check finishes, the page tells this site one word: whether it was the built-in sample or other addresses.",
  },
  {
    q: "Why does my Taproot (bc1p) address show as exposed when I have never spent from it?",
    a: "A Taproot address contains its public key directly, where older address types contain a hash of the key. BIP-341 designed it that way. BIP-360, a draft proposal, would add an address type that does not put a key on-chain until the coins are spent.",
  },
  {
    q: "My address shows as not exposed. Does that mean it is safe?",
    a: "It means no spend from that address has published its key, so the chain holds only a hash of it there. Three caveats apply. The same key may be visible under another address type that was not part of your check. A key can be known off-chain, for example if you shared an xpub with a service, signed a message, or spent the same key on a fork such as Bitcoin Cash. And the key becomes public for good the moment you spend, starting while the transaction waits to confirm.",
  },
  {
    q: "What should I do if a key is exposed?",
    a: `${NO_KNOWN_ATTACK} Nobody can say how long that will hold. If the address still holds a balance, the usual remedy is to move it once to a fresh, never-used address that hides the key behind a hash (bc1q, or legacy 1… or 3…), and not to reuse addresses afterwards. A Taproot bc1p address would expose the new key at once. Moving the coins removes the exposure while they sit unspent. A complete fix needs post-quantum signatures in Bitcoin itself, and nine developers have said they intend to draft proposals by the end of January 2027.`,
  },
  {
    q: "How is this different from a quantum risk score?",
    a: "Each address is matched against one of seven published rules, and there is no score. Where a spend revealed the key and that spend is found in the scanned history, the result shows the transaction and the key itself, which your browser re-hashes to confirm it belongs to your address. Anyone can re-check a finding without trusting us.",
  },
  {
    q: "Why not accept an xpub so I can check a whole wallet at once?",
    a: "Handing an extended public key to a website is itself a form of key exposure: it reveals the public keys for every address in the wallet. Paste the addresses instead.",
  },
];
