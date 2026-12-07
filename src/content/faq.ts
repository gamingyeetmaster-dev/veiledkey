export const faq: { q: string; a: string }[] = [
  {
    q: "Is my Bitcoin at risk from quantum computers right now?",
    a: "No publicly known quantum computer can derive a Bitcoin private key from a public key today. NIST's October 2026 transition report says no cryptanalytically relevant quantum computer currently exists. One widely cited estimate, from Google in March 2026, is that such an attack would need a fault-tolerant machine with fewer than half a million physical qubits; other estimates assume different hardware and reach different figures. What this check tells you is whether your key is already visible, which decides whether your coins would be reachable the day such a machine exists.",
  },
  {
    q: "Do I need to enter a private key or seed phrase?",
    a: "Never. The check only needs public addresses. Before anything is sent, the page looks for private keys, extended private keys and seed phrases in what you pasted. When it recognises one it clears the field and sends nothing. No detector catches every case, so treat it as a safety net: never paste a secret into any website.",
  },
  {
    q: "Can you see which addresses I check?",
    a: "No. The analysis runs in your browser, and this site's servers never receive your addresses. Your browser asks mempool.space and blockstream.info for public chain data directly. Those services see each address with your IP address, as they would if you used their explorers; they can also tell that the request came from this site and that addresses checked together arrived together. The page's Content-Security-Policy header tells your browser to block background requests from this page to any other host.",
  },
  {
    q: "Why does my Taproot (bc1p) address show as exposed when I have never spent from it?",
    a: "A Taproot address encodes its output public key directly rather than a hash of it. That is how BIP-341 is designed. BIP-360, a draft proposal, exists precisely because of this: it would add an output type without the key-path spend.",
  },
  {
    q: "My address shows as not exposed. Does that mean it is quantum-safe?",
    a: "It means no spend from that address has published its key, so the chain holds only a hash of it there. Three caveats apply. The same key may be visible under another address type that was not part of your check. A key can be known off-chain, for example if you shared an xpub with a service, signed a message, or spent the same key on a fork such as Bitcoin Cash. And the key becomes public for good the moment you spend, starting while the transaction waits to confirm.",
  },
  {
    q: "What should I do if a key is exposed?",
    a: "There is no emergency today. If the address still holds a balance, the usual remedy is to move it once to a fresh, never-used address that hides the key behind a hash (bc1q, or legacy 1… or 3…), not a Taproot bc1p address, and not to reuse addresses afterwards. That removes at-rest exposure only. A complete fix needs post-quantum signatures in Bitcoin itself, which is still at the proposal stage.",
  },
  {
    q: "How is this different from a quantum risk score?",
    a: "There is no score. Each address is matched against one of seven published rules. Where a spend revealed the key and that spend is found in the scanned history, the result shows the transaction and the key itself, which your browser re-hashes to confirm it belongs to your address. Anyone can re-check a finding without trusting us.",
  },
  {
    q: "Why not accept an xpub so I can check a whole wallet at once?",
    a: "Because handing an extended public key to a website is itself a form of key exposure: it reveals the public keys for every address in the wallet. Paste the addresses instead.",
  },
];
