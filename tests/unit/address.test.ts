import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { looksLikeSeedPhrase, parseInput, siblingScripts, splitInput } from "../../src/engine/address.ts";
import { parsePublicKey } from "../../src/engine/secp256k1.ts";

const fx = (name: string) => readFileSync(join(__dirname, "../fixtures", name), "utf8");

/** Pulls `* <tt>A</tt>: <tt>B</tt>` and `* <tt>A</tt>: reason` rows out of a BIP's test-vector lists. */
function bipList(text: string, heading: RegExp): { item: string; detail: string }[] {
  const start = text.search(heading);
  if (start < 0) throw new Error("heading not found: " + heading);
  const rows: { item: string; detail: string }[] = [];
  const lines = text.slice(start).split("\n").slice(1);
  let started = false;
  for (const line of lines) {
    const m = line.match(/^\* <tt>([^<]*)<\/tt>(?::\s*(.*))?$/);
    if (m) {
      started = true;
      rows.push({ item: m[1], detail: (m[2] ?? "").replace(/<\/?tt>/g, "").trim() });
    } else if (started) {
      break;
    }
  }
  return rows;
}

const bip350 = fx("bip-0350.mediawiki");
const bip173 = fx("bip-0173.mediawiki");

describe("BIP-350 SegWit address vectors", () => {
  const valid = bipList(bip350, /The following list gives valid segwit addresses/);
  const invalid = bipList(bip350, /The following list gives invalid segwit addresses/);

  it("loads the published vectors", () => {
    expect(valid.length).toBe(8);
    expect(invalid.length).toBe(15);
  });

  it.each(valid)("valid: $item", ({ item, detail }) => {
    const r = parseInput(item);
    if (item.toLowerCase().startsWith("bc1")) {
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.target.scriptPubKey).toBe(detail);
        expect(r.target.display).toBe(item.toLowerCase());
      }
    } else {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("wrong_network");
    }
  });

  it.each(invalid)("invalid: $item ($detail)", ({ item }) => {
    expect(parseInput(item).ok).toBe(false);
  });
});

describe("BIP-173 invalid address vectors", () => {
  const invalid = bipList(bip173, /The following list gives invalid segwit addresses/);
  it("loads the published vectors", () => {
    expect(invalid.length).toBeGreaterThanOrEqual(8);
  });
  it.each(invalid)("invalid: $item ($detail)", ({ item }) => {
    expect(parseInput(item).ok).toBe(false);
  });
});

describe("BIP-341 Taproot wallet vectors", () => {
  const vectors = JSON.parse(fx("bip341-wallet-test-vectors.json")).scriptPubKey as {
    expected: { scriptPubKey: string; bip350Address: string };
  }[];
  it.each(vectors.map((v) => v.expected))("$bip350Address", ({ scriptPubKey, bip350Address }) => {
    const r = parseInput(bip350Address);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.target.scriptType).toBe("p2tr");
      expect(r.target.witnessVersion).toBe(1);
      expect(r.target.scriptPubKey).toBe(scriptPubKey);
    }
  });
});

describe("Bitcoin Core key_io vectors", () => {
  type Meta = { chain: string; isPrivkey: boolean };
  const valid = JSON.parse(fx("key_io_valid.json")) as [string, string, Meta][];
  const invalid = JSON.parse(fx("key_io_invalid.json")) as [string][];

  const mainAddresses = valid.filter(([, , m]) => m.chain === "main" && !m.isPrivkey);
  const privateKeys = valid.filter(([, , m]) => m.isPrivkey);
  const otherChains = valid.filter(([, , m]) => m.chain !== "main" && !m.isPrivkey);

  it("covers every group", () => {
    expect(mainAddresses.length).toBeGreaterThan(5);
    expect(privateKeys.length).toBeGreaterThan(5);
    expect(otherChains.length).toBeGreaterThan(5);
  });

  it.each(mainAddresses)("mainnet address %s -> %s", (address, script) => {
    const r = parseInput(address);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.target.scriptPubKey).toBe(script);
  });

  it.each(privateKeys)("private key is refused and withheld: %#", (wif) => {
    const r = parseInput(wif);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.secret).toBe(true);
      expect(r.error.code).toBe("secret_private_key");
      expect(r.error.input).toBe("[withheld]");
      expect(JSON.stringify(r)).not.toContain(wif);
    }
  });

  it.each(otherChains)("non-mainnet address %s is refused", (address) => {
    const r = parseInput(address);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("wrong_network");
  });

  it.each(invalid)("invalid string is refused: %#", (s) => {
    expect(parseInput(s).ok).toBe(false);
  });
});

describe("script type classification", () => {
  const cases: [string, string][] = [
    ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "p2pkh"],
    ["34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo", "p2sh"],
    ["bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "p2wpkh"],
    ["bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3", "p2wsh"],
    ["bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0", "p2tr"],
    ["bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs", "witness_unknown"],
    ["BC1SW50QGDZ25J", "witness_unknown"],
  ];
  it.each(cases)("%s is %s", (input, type) => {
    const r = parseInput(input);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.target.scriptType).toBe(type);
  });

  it("trims surrounding whitespace", () => {
    const r = parseInput("  1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa\n");
    expect(r.ok).toBe(true);
  });

  it("reports a checksum failure for a one-character typo", () => {
    const r = parseInput("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("bad_checksum");
  });
});

describe("public keys", () => {
  const G = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
  const G_UNCOMPRESSED =
    "0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8";
  const GENESIS =
    "04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f";

  it("decompresses the SEC 2 generator point", () => {
    expect(parsePublicKey(G)?.uncompressed).toBe(G_UNCOMPRESSED);
    expect(parsePublicKey(G_UNCOMPRESSED)?.compressed).toBe(G);
  });

  it("rejects points that are not on the curve", () => {
    expect(parsePublicKey(G_UNCOMPRESSED.slice(0, -1) + "9")).toBeNull();
    expect(parsePublicKey("02" + "f".repeat(64))).toBeNull();
    expect(parsePublicKey("05" + G.slice(2))).toBeNull();
    // G has an even y, so 0x07 (odd) is the wrong hybrid prefix for it.
    expect(parsePublicKey("07" + G_UNCOMPRESSED.slice(2))).toBeNull();
    const r = parseInput("02" + "f".repeat(64));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("bad_public_key");
  });

  it("accepts a hybrid encoding whose prefix matches the parity of y", () => {
    const hybrid = "06" + G_UNCOMPRESSED.slice(2);
    const k = parsePublicKey(hybrid);
    expect(k?.encoding).toBe("hybrid");
    expect(k?.compressed).toBe(G);
    expect(k?.uncompressed).toBe(G_UNCOMPRESSED);
    expect(parsePublicKey(G)?.hybrid).toBe(hybrid);
  });

  it("builds the P2PK locking script and its indexer lookup hash", () => {
    const r = parseInput(GENESIS);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.target.scriptType).toBe("p2pk");
      expect(r.target.inputKind).toBe("pubkey");
      expect(r.target.scriptPubKey).toBe("41" + GENESIS + "ac");
      // Verified against the live mempool.space and blockstream.info scripthash endpoints.
      expect(r.target.scriptHash).toBe("3318537dfb3135df9f3d950dbdf8a7ae68dd7c7dfef61ed17963ff80f3850474");
    }
  });

  it("derives every single-key script form of a key", () => {
    const sib = siblingScripts(G);
    const byRelation = Object.fromEntries(sib.map((s) => [s.relation, s.target.display]));
    expect(byRelation["P2PKH, compressed key"]).toBe("1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH");
    expect(byRelation["P2PKH, uncompressed key"]).toBe("1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm");
    expect(byRelation["P2WPKH"]).toBe("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
    expect(byRelation["P2SH-wrapped P2WPKH"]).toBe("3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN");
    expect(byRelation["P2PK, compressed key"]).toBe(G);
    expect(byRelation["P2PK, uncompressed key"]).toBe(G_UNCOMPRESSED);
  });

  it("links the genesis coinbase key to the genesis address", () => {
    const sib = siblingScripts(GENESIS).map((s) => s.target.display);
    expect(sib).toContain("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa");
  });
});

describe("secret material is refused before any lookup", () => {
  const bip32 = fx("bip-0032.mediawiki");
  const xprv = bip32.match(/xprv[1-9A-HJ-NP-Za-km-z]{107}/g) ?? [];
  const xpub = bip32.match(/xpub[1-9A-HJ-NP-Za-km-z]{107}/g) ?? [];

  it("loads BIP-32 vectors", () => {
    expect(xprv.length).toBeGreaterThan(5);
    expect(xpub.length).toBeGreaterThan(5);
  });

  it.each([...new Set(xprv)])("extended private key refused: %#", (k) => {
    const r = parseInput(k);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("secret_extended_private_key");
      expect(r.error.secret).toBe(true);
      expect(JSON.stringify(r)).not.toContain(k);
    }
  });

  it.each([...new Set(xpub)])("extended public key refused with an explanation: %#", (k) => {
    const r = parseInput(k);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("extended_public_key");
      expect(r.error.secret).toBe(false);
    }
  });

  it("withholds private keys even when a typo breaks the checksum", () => {
    const wif = "5JuW2AMDYu4xVwRG9DZW18VbzQrGcd5RCgb99sS6ehJsNQXu5b8";
    const r = parseInput(wif);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("secret_private_key");
      expect(JSON.stringify(r)).not.toContain(wif);
    }
    const compressed = "L" + "a".repeat(51);
    const r2 = parseInput(compressed);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.secret).toBe(true);
  });

  it("refuses a 64-character hex string and withholds it", () => {
    const hex = "8f8943bf956de595665c38ffff23827e17c10cdc1c27a028caae6c9810626198";
    const r = parseInput(hex);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("ambiguous_hex");
      expect(JSON.stringify(r)).not.toContain(hex);
    }
  });

  const phrase = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  it("detects a seed phrase in pasted text", () => {
    expect(looksLikeSeedPhrase(phrase)).toBe(true);
    expect(looksLikeSeedPhrase("  " + phrase.replace(/ /g, "\n"))).toBe(true);
    const s = splitInput(phrase);
    expect(s.seedPhraseDetected).toBe(true);
    expect(s.secret?.code).toBe("secret_seed_phrase");
    expect(s.candidates).toEqual([]);
    const r = parseInput(phrase);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("secret_seed_phrase");
      expect(JSON.stringify(r)).not.toContain("abandon");
    }
  });

  it("does not mistake an address list for a seed phrase", () => {
    const text = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa, bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4\n34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo";
    expect(looksLikeSeedPhrase(text)).toBe(false);
    const s = splitInput(text);
    expect(s.candidates.length).toBe(3);
  });
});

describe("splitInput", () => {
  it("splits on commas, whitespace and quotes, and removes duplicates", () => {
    const s = splitInput(
      '"1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4\n' +
        "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    );
    expect(s.candidates).toEqual([
      "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
      "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4",
    ]);
    expect(s.duplicates).toBe(2);
  });
});
