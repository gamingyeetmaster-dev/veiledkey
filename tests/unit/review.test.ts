/**
 * Regression tests for the defects found by the independent pre-launch review.
 * Each block names the defect it guards against.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bech32, bech32m, createBase58check } from "@scure/base";
import { wordlist as SPANISH } from "@scure/bip39/wordlists/spanish.js";
import { wordlist as JAPANESE } from "@scure/bip39/wordlists/japanese.js";
import { wordlist as CHINESE } from "@scure/bip39/wordlists/simplified-chinese.js";
import { wordlist as KOREAN } from "@scure/bip39/wordlists/korean.js";
import { describe, expect, it } from "vitest";
import { parseInput, siblingScripts } from "../../src/engine/address.ts";
import { assessTargets, deepenEvidence, parseBatch } from "../../src/engine/assess.ts";
import { bytesToHex, concatBytes, hash160, hexToBytes, sha256Bytes } from "../../src/engine/bytes.ts";
import { classify } from "../../src/engine/classify.ts";
import { EsploraClient, EsploraError, mapLimit, parseStatsBody, validateStats } from "../../src/engine/esplora.ts";
import { extractReveal, findReveal, type IndexerTx } from "../../src/engine/evidence.ts";
import { inputVbytes, planRemediation } from "../../src/engine/remediation.ts";
import { buildCsvReport, buildJsonReport } from "../../src/engine/report.ts";
import { keysInScript } from "../../src/engine/script.ts";
import { findSecret } from "../../src/engine/secrets.ts";
import type { Finding, ParsedTarget, ScriptStats, TxoStats } from "../../src/engine/types.ts";

const b58c = createBase58check(sha256Bytes);

const G = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const G_UNCOMPRESSED =
  "0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8";
const G_HYBRID = "06" + G_UNCOMPRESSED.slice(2);
const G_P2PKH = "1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH";
const G_P2WPKH = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const G_P2SH_P2WPKH = "3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN";
const GENESIS_KEY =
  "04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f";
const GENESIS_ADDR = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const P2TR = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0";
const EMPTY_SCRIPT_P2SH = "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy";

function target(input: string): ParsedTarget {
  const r = parseInput(input);
  if (!r.ok) throw new Error(`test input did not parse: ${input} (${r.error.code})`);
  return r.target;
}

type RawStats = { funded_txo_count: number; funded_txo_sum: number; spent_txo_count: number; spent_txo_sum: number; tx_count: number };
const zero: RawStats = { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 };
const body = (chain: Partial<RawStats> = {}, mempool: Partial<RawStats> = {}) => ({
  chain_stats: { ...zero, ...chain },
  mempool_stats: { ...zero, ...mempool },
});
const fundedOnce = body({ funded_txo_count: 1, funded_txo_sum: 100_000, tx_count: 1 });
const spentOnce = body({ funded_txo_count: 2, funded_txo_sum: 300_000, spent_txo_count: 1, spent_txo_sum: 100_000, tx_count: 3 });

type Reply = { status?: number; json?: unknown; text?: string };
type Route = (url: string) => Reply | undefined;

function client(name: string, route: Route, extra: ConstructorParameters<typeof EsploraClient>[1] = {}) {
  const calls: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const r =
      (url.endsWith("/blocks/tip/height")
        ? { text: "900000" }
        : url.endsWith("/blocks/tip/hash")
          ? { text: "0".repeat(64) }
          : url.endsWith("/v1/fees/recommended")
            ? { json: { fastestFee: 10, hourFee: 4, economyFee: 1 } }
            : undefined) ?? route(url);
    if (!r) return new Response("not found", { status: 404 });
    return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  }) as typeof fetch;
  const c = new EsploraClient({ name, baseUrl: `https://${name}/api` }, { fetchFn, sleep: async () => {}, retries: 0, ...extra });
  return { c, calls };
}

const now = () => new Date("2026-12-05T00:00:00.000Z");

function txo(o: Partial<RawStats>): TxoStats {
  return {
    funded_txo_count: o.funded_txo_count ?? 0,
    funded_txo_sum: BigInt(o.funded_txo_sum ?? 0),
    spent_txo_count: o.spent_txo_count ?? 0,
    spent_txo_sum: BigInt(o.spent_txo_sum ?? 0),
    tx_count: o.tx_count ?? 0,
  };
}
const stats = (chain: Partial<RawStats> = {}, mempool: Partial<RawStats> = {}): ScriptStats => ({
  chain: txo(chain),
  mempool: txo(mempool),
});

const p2pkhAddress = (keyHex: string) => b58c.encode(concatBytes(Uint8Array.of(0x00), hash160(hexToBytes(keyHex))));
const p2shAddress = (scriptHex: string) => b58c.encode(concatBytes(Uint8Array.of(0x05), hash160(hexToBytes(scriptHex))));
const push = (hex: string) => (hex.length / 2).toString(16).padStart(2, "0") + hex;
const SIG = "30" + "44".repeat(70) + "01";

function spend(t: ParsedTarget, vin: { scriptsig?: string; witness?: string[] }, confirmed = true): IndexerTx {
  return {
    txid: "ab".repeat(32),
    vin: [{ prevout: { scriptpubkey: t.scriptPubKey, value: 1000 }, ...vin }],
    status: confirmed ? { confirmed: true, block_height: 800000, block_time: 1700000000 } : { confirmed: false },
  };
}

describe("a pasted public key is not, by being pasted, on-chain", () => {
  it("is not classified when no pay-to-public-key output exists, and exposes nothing", async () => {
    const { c } = client("a.test", (u) =>
      u.includes("/scripthash/") ? { json: body() } : u.includes("/address/") ? { json: fundedOnce } : undefined,
    );
    const b = parseBatch(`${G} ${G_P2PKH} ${G_P2WPKH} ${G_P2SH_P2WPKH}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const key = a.findings.find((f) => f.target.display === G);
    expect(key?.exposure).toBe("unknown");
    expect(key?.ruleId).toBe("R6");
    // The funded, never-spent addresses of that key stay "not exposed": nothing on-chain reveals the key.
    for (const addr of [G_P2PKH, G_P2WPKH, G_P2SH_P2WPKH]) {
      const f = a.findings.find((x) => x.target.display === addr);
      expect(f?.exposure).toBe("not_exposed");
      expect(f?.linked).toBeUndefined();
    }
    expect(a.summary.exposedSats).toBe(0);
    // The key is not listed as "revealed" in the CSV either.
    expect(buildCsvReport(a).split("\r\n")[1]).not.toContain(`,${G},`);
  });

  it("looks the key up under its other encoding and reports the output that exists", async () => {
    const uncompressedHash = target(GENESIS_KEY).scriptHash;
    const compressed = siblingScripts(GENESIS_KEY).find((s) => s.relation === "P2PK, compressed key")!.target;
    const { c, calls } = client("a.test", (u) =>
      u.endsWith(`/scripthash/${uncompressedHash}`)
        ? { json: body({ funded_txo_count: 19, funded_txo_sum: 5_001_036_288, tx_count: 19 }) }
        : u.includes("/scripthash/")
          ? { json: body() }
          : u.includes(GENESIS_ADDR)
            ? { json: fundedOnce }
            : undefined,
    );
    const b = parseBatch(`${compressed.display} ${GENESIS_ADDR}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    expect(calls.some((u) => u.endsWith(`/scripthash/${compressed.scriptHash}`))).toBe(true);
    expect(calls.some((u) => u.endsWith(`/scripthash/${uncompressedHash}`))).toBe(true);
    const out = a.findings.find((f) => f.target.display === GENESIS_KEY);
    expect(out?.ruleId).toBe("R1");
    expect(out?.balanceSats).toBe(5_001_036_288);
    expect(out?.notes.join(" ")).toMatch(/You entered the compressed form/);
    // The pasted, unfunded encoding is not listed as a second row.
    expect(a.findings.some((f) => f.target.display === compressed.display)).toBe(false);
    // And the address of that key is now linked through the output that really exists.
    expect(a.findings.find((f) => f.target.display === GENESIS_ADDR)?.ruleId).toBe("R7");
  });

  it("treats two encodings of one key as one entry", () => {
    const b = parseBatch(`${G} ${G_UNCOMPRESSED}`);
    expect(b.targets.length).toBe(1);
    expect(b.duplicates).toBe(1);
  });
});

describe("secret material is recognised in the forms people actually paste", () => {
  const wifUncompressed = b58c.encode(concatBytes(Uint8Array.of(0x80), hexToBytes("0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d")));
  const wifCompressed = b58c.encode(
    concatBytes(Uint8Array.of(0x80), hexToBytes("0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d"), Uint8Array.of(0x01)),
  );
  const wifTestnet = b58c.encode(
    concatBytes(Uint8Array.of(0xef), hexToBytes("0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d"), Uint8Array.of(0x01)),
  );
  const hexKey = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";
  const bip32 = readFileSync(join(__dirname, "../fixtures/bip-0032.mediawiki"), "utf8");
  const xprv = (bip32.match(/xprv[1-9A-HJ-NP-Za-km-z]{107}/) ?? [""])[0];
  const xpub = (bip32.match(/xpub[1-9A-HJ-NP-Za-km-z]{107}/) ?? [""])[0];
  const words = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");

  it("uses well-formed test vectors", () => {
    expect(wifUncompressed).toBe("5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ");
    expect(wifCompressed.length).toBe(52);
    expect(wifTestnet[0]).toBe("c");
    expect(xprv.length).toBe(111);
  });

  const mini = (() => {
    // A Casascius mini key is any 30-character Base58 string starting with S whose SHA-256 with "?" appended begins 0x00.
    const enc = new TextEncoder();
    for (let i = 0; i < 100000; i++) {
      const s = "S" + b58c.encode(sha256Bytes(enc.encode(String(i)))).slice(0, 29);
      if (sha256Bytes(enc.encode(s + "?"))[0] === 0) return s;
    }
    throw new Error("no mini key found");
  })();

  const cases: [string, string][] = [
    ["WIF, uncompressed", wifUncompressed],
    ["WIF, compressed", wifCompressed],
    ["WIF, testnet", wifTestnet],
    ["WIF missing its last character", wifCompressed.slice(0, -1)],
    ["WIF with an extra character", wifCompressed + "x"],
    ["WIF with a mistyped character outside Base58", wifCompressed.slice(0, 20) + "0" + wifCompressed.slice(21)],
    ["testnet WIF with a typo", wifTestnet.slice(0, 30) + "O" + wifTestnet.slice(31)],
    ["WIF in brackets", `(${wifCompressed})`],
    ["WIF after a script-type label", `p2wpkh:${wifCompressed}`],
    ["WIF after key=", `privkey=${wifCompressed}`],
    ["WIF followed by a full stop", `My key is ${wifCompressed}.`],
    ["WIF glued to a word", `privkey${wifCompressed}`],
    ["WIF inside a descriptor", `wpkh(${wifCompressed})#abcdefgh`],
    ["xprv", xprv],
    ["xprv inside a descriptor", `wpkh(${xprv}/84'/0'/0'/0/*)`],
    ["xprv glued to a word", `key${xprv}`],
    ["xprv with a mistyped character", xprv.slice(0, 40) + "0" + xprv.slice(41)],
    ["yprv-style prefix", "yprv" + xprv.slice(4)],
    ["vprv-style prefix", "vprv" + xprv.slice(4)],
    ["uprv-style prefix", "uprv" + xprv.slice(4)],
    ["Uprv-style prefix", "Uprv" + xprv.slice(4)],
    ["Vprv-style prefix", "Vprv" + xprv.slice(4)],
    ["BIP-38 encrypted key", "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg"],
    ["mini private key", mini],
    ["64 hex characters", hexKey],
    ["64 hex characters, upper case", hexKey.toUpperCase()],
    ["0x-prefixed hex key", "0x" + hexKey],
    ["hex key that begins bc1", "bc1" + hexKey.slice(3)],
    ["hex key missing a character", hexKey.slice(1)],
    ["hex key with an extra character", hexKey + "a"],
    ["hex WIF payload", "80" + hexKey],
    ["hex WIF payload with compression flag", "80" + hexKey + "01"],
    ["seed phrase", words.join(" ")],
    ["seed phrase, Title Case", words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")],
    ["seed phrase, UPPER CASE", words.join(" ").toUpperCase()],
    ["seed phrase, numbered", words.map((w, i) => `${i + 1}. ${w}`).join(" ")],
    ["seed phrase, numbered one per line", words.map((w, i) => `${i + 1}) ${w}`).join("\n")],
    ["seed phrase, quoted", `"${words.join(" ")}"`],
    ["seed phrase, each word quoted", words.map((w) => `"${w}"`).join(", ")],
    ["seed phrase, hyphen-separated", words.join("-")],
    ["seed phrase, pipe-separated", words.join("|")],
    ["seed phrase with a trailing full stop", words.join(" ") + "."],
    ["seed phrase after a label", `my seed: ${words.join(" ")}`],
    ["seed phrase with one mistyped word", [...words.slice(0, 5), "sausagee", ...words.slice(6)].join(" ")],
    ["seed phrase among addresses", `${GENESIS_ADDR}\n${words.join(" ")}\n${P2TR}`],
    ["Spanish seed phrase pasted alone", SPANISH.slice(100, 112).join(" ")],
    ["Japanese seed phrase", JAPANESE.slice(100, 112).join("　")],
    ["Chinese seed phrase", CHINESE.slice(100, 112).join(" ")],
    ["Korean seed phrase", KOREAN.slice(100, 112).join(" ")],
  ];

  it.each(cases)("%s", (label, text) => {
    // Found by the scanner.
    expect(findSecret(text, { addressField: true })).not.toBeNull();
    // Refused as a single entry, with nothing echoed.
    const r = parseInput(text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.secret).toBe(true);
      expect(r.error.input).toBe("[withheld]");
    }
    // Refused as part of a batch. A real secret stops everything; ambiguous hex is skipped.
    // (A non-English phrase written in Latin letters is only recognised when pasted on its own;
    // among other entries its words are rejected one by one, and still never repeated.)
    const b = parseBatch(`${GENESIS_ADDR}\n${text}`);
    if (!label.startsWith("Spanish")) expect(b.secret).not.toBeNull();
    if (b.secret && b.secret.code !== "ambiguous_hex") expect(b.targets).toEqual([]);
    // Nothing from the secret survives into anything a report could contain.
    const dump = JSON.stringify(b);
    for (const piece of text.split(/[^A-Za-z0-9぀-ヿ一-鿿가-힯]+/).filter((p) => p.length >= 6)) {
      if (piece === GENESIS_ADDR || piece === P2TR) continue;
      expect(dump).not.toContain(piece);
    }
  });

  it("keeps an extended public key out of results and reports too", () => {
    const b = parseBatch(`${xpub} ${GENESIS_ADDR}`);
    expect(b.targets.length).toBe(1);
    expect(b.rejected[0].code).toBe("extended_public_key");
    expect(JSON.stringify(b)).not.toContain(xpub);
  });

  it("never repeats an entry it does not recognise", () => {
    const junk = ["hello", "wallet-backup-2024", "KzNotQuiteAKey", "0xdeadbeef", "Sabc"];
    const b = parseBatch(junk.join("\n"));
    expect(b.rejected.length).toBe(junk.length);
    for (const j of junk) expect(JSON.stringify(b)).not.toContain(j);
  });

  it("does not repeat a mistyped address either, and says which entry it was", () => {
    // A string that fails its checksum cannot be told apart from a piece of a
    // line-wrapped private key, so only its length and position are reported.
    const typo = GENESIS_ADDR.slice(0, -1) + "b";
    const r = parseInput(typo);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("bad_checksum");
      expect(r.error.input).toBe("[34-character entry not shown]");
    }
    const b = parseBatch(`${GENESIS_ADDR}\n${GENESIS_ADDR}\n${typo}`);
    expect(b.duplicates).toBe(1);
    expect(b.rejected).toHaveLength(1);
    expect(b.rejected[0].position).toBe(3);
    expect(JSON.stringify(b)).not.toContain(typo);
  });
});

describe("ordinary text is not mistaken for a seed phrase", () => {
  it.each([
    ["an English sentence", "Hello, please send the quote for our cold wallet review and the full report when ready. Thanks"],
    ["a CSV header row", "address,label,balance,owner,notes,type,account,wallet,created,updated,source,status,comment"],
    ["wallet labels", "cold wallet main reserve backup treasury vault storage hot trading payroll escrow custody"],
    ["a long list of addresses", Array(30).fill(`${GENESIS_ADDR} ${P2TR}`).join("\n")],
  ])("%s", (_, text) => {
    expect(findSecret(text)).toBeNull();
    const hit = findSecret(text, { addressField: true });
    expect(hit?.code).not.toBe("secret_private_key");
    if (text.includes(GENESIS_ADDR)) expect(hit).toBeNull();
  });

  it("does not stop a CSV export with a header row and labels", () => {
    const csv = `address,label,balance\n${GENESIS_ADDR},Cold wallet,57.7\n"${P2TR}",Taproot test,0.1\n`;
    const b = parseBatch(csv);
    expect(b.secret).toBeNull();
    expect(b.targets.map((t) => t.display)).toEqual([GENESIS_ADDR, P2TR]);
  });

  it("free-text messages are only flagged for a real wordlist phrase or key", () => {
    const twelve = "Please send me a quote for five hundred addresses by next week";
    expect(twelve.split(" ").length).toBe(12);
    expect(findSecret(twelve)).toBeNull();
    expect(findSecret("legal winner thank year wave sausage worth useful legal winner thank yellow")?.code).toBe("secret_seed_phrase");
  });
});

describe("address parsing", () => {
  it("rejects a Bech32 string whose human-readable part is not exactly bc", () => {
    const program = bech32.toWords(hexToBytes("751e76e8199196d454941c45d1b3a323f1433bd6"));
    for (const hrp of ["bc1x", "bc1"]) {
      const fake = bech32.encode(hrp, [0, ...program]);
      expect(fake.startsWith("bc1")).toBe(true);
      const r = parseInput(fake);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("bad_format");
    }
    const fakeTaproot = bech32m.encode("bc1", [1, ...bech32.toWords(hexToBytes(G.slice(2)))]);
    expect(parseInput(fakeTaproot).ok).toBe(false);
    // The fake does not push the real address out as a "duplicate".
    const real = bech32.encode("bc", [0, ...program]);
    const b = parseBatch(`${bech32.encode("bc1x", [0, ...program])} ${real}`);
    expect(b.targets.map((t) => t.display)).toEqual([real]);
    expect(b.duplicates).toBe(0);
  });

  it("accepts an address written as a payment link or wrapped in punctuation", () => {
    const b = parseBatch(`bitcoin:${G_P2WPKH}?amount=0.1 (${GENESIS_ADDR}) ${P2TR}.`);
    expect(b.targets.map((t) => t.display)).toEqual([G_P2WPKH, GENESIS_ADDR, P2TR]);
    expect(b.rejected).toEqual([]);
  });
});

describe("a revealed script without a key is not reported as an exposed key", () => {
  const t = target(EMPTY_SCRIPT_P2SH);

  it("this well-known address is the hash of the empty script", () => {
    expect(t.program).toBe(bytesToHex(hash160(new Uint8Array(0))));
  });

  it("reads the empty redeem script that OP_0 pushes", () => {
    // Spent on mainnet with the signature script OP_1 OP_0.
    const ev = findReveal(t, [spend(t, { scriptsig: "5100" })]);
    expect(ev).not.toBeNull();
    expect(ev?.kind).toBe("p2sh-script");
    expect(ev?.publicKeys).toEqual([]);
  });

  it("is reported as not classified, with nothing counted as exposed", async () => {
    const { c } = client("a.test", (u) =>
      u.endsWith("/txs") ? { json: [spend(t, { scriptsig: "5100" })] } : { json: spentOnce },
    );
    const b = parseBatch(EMPTY_SCRIPT_P2SH);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const f = a.findings[0];
    expect(f.exposure).toBe("unknown");
    expect(f.ruleId).toBe("R6");
    expect(f.exposedSats).toBe(0);
    expect(f.notes.join(" ")).toMatch(/contains no signature check, so no public key is involved/);
    expect(f.notes.join(" ")).not.toMatch(/Every public key inside that script is now public/);
    expect(a.summary.exposedSats).toBe(0);
    expect(a.summary.unknownSats).toBe(200_000);
    expect(a.remediation.lines).toEqual([]);
  });

  it("does not list a key-shaped data push in a script that checks no signature", () => {
    // OP_HASH160 <20 bytes> OP_EQUALVERIFY <33-byte curve point> OP_DROP OP_1
    const script = "a914" + "11".repeat(20) + "88" + push(G) + "7551";
    expect(keysInScript(script).publicKeys).toEqual([]);
    // The same push followed by OP_CHECKSIG is a key.
    expect(keysInScript(push(G) + "ac").publicKeys).toEqual([G]);
  });
});

describe("evidence the first version missed", () => {
  it("a hybrid-encoded key revealed by a P2PKH spend", () => {
    const t = target(p2pkhAddress(G_HYBRID));
    const ev = findReveal(t, [spend(t, { scriptsig: push(SIG) + push(G_HYBRID) })]);
    expect(ev?.publicKeys).toEqual([G_HYBRID]);
    // The hybrid form links back to the same key's other addresses.
    expect(siblingScripts(G_HYBRID).map((s) => s.target.display)).toContain(G_P2WPKH);
    expect(siblingScripts(G).map((s) => s.target.display)).toContain(t.display);
  });

  it("a key that is not the last push of a P2PKH signature script", () => {
    const t = target(G_P2PKH);
    // <signature> <public key> <junk> OP_DROP
    const reveal = extractReveal(t, { scriptsig: push(SIG) + push(G) + push("deadbeef") + "75" });
    expect(reveal?.publicKeys).toEqual([G]);
    // A push that merely hashes correctly but is not a curve point is not a key.
    expect(extractReveal(t, { scriptsig: push(SIG) + push("00".repeat(33)) })).toBeNull();
  });

  it("a key supplied on the stack to a script that holds only its hash", () => {
    // P2PKH-style script wrapped in P2SH: OP_DUP OP_HASH160 <hash> OP_EQUALVERIFY OP_CHECKSIG
    const script = "76a914" + bytesToHex(hash160(hexToBytes(G))) + "88ac";
    const t = target(p2shAddress(script));
    const ev = findReveal(t, [spend(t, { scriptsig: push(SIG) + push(G) + push(script) })]);
    expect(ev?.kind).toBe("p2sh-script");
    expect(ev?.publicKeys).toEqual([G]);
    // A key on the stack that the script does not commit to is ignored.
    const other = "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";
    const ev2 = findReveal(t, [spend(t, { scriptsig: push(SIG) + push(other) + push(script) })]);
    expect(ev2?.publicKeys).toEqual([]);
  });

  it("the same, for a witness script", () => {
    const script = "76a914" + bytesToHex(hash160(hexToBytes(G))) + "88ac";
    const program = bytesToHex(sha256Bytes(hexToBytes(script)));
    const t = target(bech32.encode("bc", [0, ...bech32.toWords(hexToBytes(program))]));
    expect(t.scriptType).toBe("p2wsh");
    const ev = findReveal(t, [spend(t, { witness: [SIG, G, script] })]);
    expect(ev?.publicKeys).toEqual([G]);
  });
});

describe("when the two indexers disagree, the cautious reading is shown", () => {
  it("a spend seen by only one of them still counts", async () => {
    const primary = client("a.test", () => ({ json: fundedOnce }));
    const secondary = client("b.test", (u) => (u.endsWith("/txs") ? { json: [] } : { json: spentOnce }));
    const b = parseBatch(G_P2WPKH);
    const a = await assessTargets(b.targets, b.rejected, {
      primary: primary.c,
      secondary: secondary.c,
      crossCheck: true,
      now,
    });
    const f = a.findings[0];
    expect(f.exposure).toBe("exposed_spent");
    expect(f.source).toBe("b.test");
    expect(f.crossCheck?.status).toBe("mismatch");
    expect(f.crossCheck?.detail).toMatch(/more cautious reading/);
  });

  it("an agreeing pair is unaffected, and a harmless difference is only flagged", async () => {
    const primary = client("a.test", () => ({ json: fundedOnce }));
    const behind = client("b.test", () => ({ json: body() }));
    const b = parseBatch(G_P2WPKH);
    const a = await assessTargets(b.targets, b.rejected, { primary: primary.c, secondary: behind.c, crossCheck: true, now });
    expect(a.findings[0].exposure).toBe("not_exposed");
    expect(a.findings[0].source).toBe("a.test");
    expect(a.findings[0].crossCheck?.status).toBe("mismatch");
  });
});

describe("remediation sizes", () => {
  function finding(input: string, s: ScriptStats, patch: Partial<Finding> = {}): Finding {
    return { ...classify(target(input), s, "test"), ...patch };
  }
  const reused = stats({ funded_txo_count: 2, funded_txo_sum: 300_000, spent_txo_count: 1, spent_txo_sum: 100_000, tx_count: 3 });
  const ev = (kind: Finding["evidence"] extends infer E ? (E extends { kind: infer K } ? K : never) : never, publicKeys: string[], threshold?: { m: number; n: number }) =>
    ({ txid: "0".repeat(64), vin: 0, confirmed: true, verified: true as const, kind, publicKeys, threshold, checksSignature: true });

  it("a wrapped-SegWit address known only through its linked key is still estimated", async () => {
    const { c } = client("a.test", (u) =>
      u.includes("/scripthash/") ? { json: fundedOnce } : u.includes(G_P2SH_P2WPKH) ? { json: fundedOnce } : undefined,
    );
    const b = parseBatch(`${G} ${G_P2SH_P2WPKH}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const line = a.remediation.lines.find((l) => l.display === G_P2SH_P2WPKH);
    expect(line?.vbytes).toBe(Math.ceil(91 + 41.5));
    expect(a.remediation.unestimated).toBe(0);
  });

  it("counts unconfirmed deposits and spends in the number of outputs to move", () => {
    const onlyPending = classify(target(P2TR), stats({}, { funded_txo_count: 1, funded_txo_sum: 50_000, tx_count: 1 }), "test");
    expect(onlyPending.utxoCount).toBe(1);
    expect(planRemediation([onlyPending]).lines.length).toBe(1);
    const beingSpent = classify(
      target(G_P2WPKH),
      stats({ funded_txo_count: 2, funded_txo_sum: 200_000, tx_count: 2 }, { spent_txo_count: 2, spent_txo_sum: 200_000, tx_count: 1 }),
      "test",
    );
    expect(beingSpent.utxoCount).toBe(0);
    expect(planRemediation([beingSpent]).lines).toEqual([]);
  });

  it("sizes a P2PKH input by the key the spend revealed", () => {
    expect(inputVbytes(finding(G_P2PKH, reused, { evidence: ev("p2pkh", [G]) }))).toBe(148);
    expect(inputVbytes(finding(G_P2PKH, reused, { evidence: ev("p2pkh", [G_UNCOMPRESSED]) }))).toBe(180);
    expect(
      inputVbytes(finding(G_P2PKH, reused, { linked: { publicKey: G_UNCOMPRESSED, revealedBy: "x", relation: "P2PKH, uncompressed key" } })),
    ).toBe(180);
  });

  it("sizes a multisig script by the keys it actually contains", () => {
    const p2sh = "34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo";
    const compressed = inputVbytes(finding(p2sh, reused, { evidence: ev("p2sh-multisig", [G, G, G], { m: 2, n: 3 }) }));
    const uncompressed = inputVbytes(
      finding(p2sh, reused, { evidence: ev("p2sh-multisig", [G_UNCOMPRESSED, G_UNCOMPRESSED, G_UNCOMPRESSED], { m: 2, n: 3 }) }),
    );
    expect(compressed).toBe(297);
    // Script grows by 3 x 32 bytes to 201, and its push still takes a two-byte prefix.
    expect(uncompressed).toBe(297 + 96);
  });

  it("fetches fee rates when a deeper scan first turns up exposed value", async () => {
    const recorded = JSON.parse(readFileSync(join(__dirname, "../fixtures/reveals.json"), "utf8")).reveals as {
      kind: string;
      address: string;
      tx: IndexerTx;
    }[];
    const rec = recorded.find((r) => r.kind === "p2wpkh")!;
    const spent = target(rec.address);
    const key = findReveal(spent, [rec.tx])!.publicKeys[0];
    const sibling = siblingScripts(key).find((s) => s.relation === "P2PKH, compressed key")!.target.display;
    const { c, calls } = client("a.test", (u) =>
      u.endsWith("/txs")
        ? { json: [rec.tx] }
        : u.includes(rec.address)
          ? { json: body({ funded_txo_count: 1, funded_txo_sum: 5000, spent_txo_count: 1, spent_txo_sum: 5000, tx_count: 2 }) }
          : { json: fundedOnce },
    );
    const b = parseBatch(`${rec.address} ${sibling}`);
    const first = await assessTargets(b.targets, b.rejected, { primary: c, now, evidencePages: 0 });
    expect(first.summary.exposedSats).toBe(0);
    expect(first.remediation.feeSats).toBeUndefined();
    expect(calls.some((u) => u.endsWith("/v1/fees/recommended"))).toBe(false);
    const deeper = await deepenEvidence(first, 0, c, 1);
    expect(deeper.findings[1].ruleId).toBe("R7");
    expect(deeper.summary.exposedSats).toBe(100_000);
    expect(deeper.remediation.feeSats?.economy).toBe(deeper.remediation.totalVbytes);
  });

  it("a deeper scan of an address that never spent changes nothing", async () => {
    const { c, calls } = client("a.test", () => ({ json: fundedOnce }));
    const b = parseBatch(G_P2WPKH);
    const first = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const before = calls.length;
    const again = await deepenEvidence(first, 0, c, 3);
    expect(again).toBe(first);
    expect(calls.length).toBe(before);
  });
});

describe("the indexer client under failure", () => {
  it("times out a response whose body never arrives", async () => {
    const c = new EsploraClient(
      { name: "slow.test", baseUrl: "https://slow.test/api" },
      {
        fetchFn: (async (_: RequestInfo | URL, init?: RequestInit) =>
          ({
            ok: true,
            status: 200,
            headers: new Headers(),
            text: () =>
              new Promise<string>((_, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
              }),
          }) as unknown as Response) as typeof fetch,
        sleep: async () => {},
        retries: 0,
        timeoutMs: 20,
      },
    );
    await expect(c.getStats(target(G_P2WPKH))).rejects.toMatchObject({ kind: "timeout" });
  });

  it("stops waiting between attempts as soon as the run is cancelled", async () => {
    const controller = new AbortController();
    const c = new EsploraClient(
      { name: "busy.test", baseUrl: "https://busy.test/api" },
      {
        fetchFn: (async () => new Response("", { status: 503 })) as typeof fetch,
        sleep: () => new Promise((r) => setTimeout(r, 60_000)),
        retries: 3,
        signal: controller.signal,
      },
    );
    const started = Date.now();
    setTimeout(() => controller.abort(), 15);
    await expect(c.getStats(target(G_P2WPKH))).rejects.toMatchObject({ kind: "aborted" });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("rejects statistics that contradict themselves or belong to another address", () => {
    expect(() => validateStats(body({ funded_txo_count: 1, funded_txo_sum: 10, spent_txo_sum: 5 }))).toThrow(EsploraError);
    expect(() => validateStats(body({ funded_txo_sum: 10 }))).toThrow(EsploraError);
    const t = target(GENESIS_ADDR);
    expect(() => validateStats({ address: G_P2PKH, ...fundedOnce }, t)).toThrow(/different address/);
    expect(validateStats({ address: GENESIS_ADDR, ...fundedOnce }, t).chain.funded_txo_count).toBe(1);
    const key = target(GENESIS_KEY);
    expect(() => validateStats({ scripthash: "00".repeat(32), ...fundedOnce }, key)).toThrow(/different script/);
    // Bech32 addresses compare without regard to case.
    expect(validateStats({ address: G_P2WPKH.toUpperCase(), ...fundedOnce }, target(G_P2WPKH)).chain.tx_count).toBe(1);
  });

  it("does not turn a malformed number into a valid total", () => {
    const text = (sum: string) =>
      `{"chain_stats":{"funded_txo_count":1,"funded_txo_sum":${sum},"spent_txo_count":0,"spent_txo_sum":0,"tx_count":1},"mempool_stats":{"funded_txo_count":0,"funded_txo_sum":0,"spent_txo_count":0,"spent_txo_sum":0,"tx_count":0}}`;
    expect(validateStats(parseStatsBody(text("7"))).chain.funded_txo_sum).toBe(7n);
    expect(() => parseStatsBody(text("007"))).toThrow();
    // A valid JSON number that is an exact integer is read as that integer.
    expect(validateStats(parseStatsBody(text("1e3"))).chain.funded_txo_sum).toBe(1000n);
    expect(() => validateStats(parseStatsBody(text("7.5")))).toThrow(EsploraError);
    // One too large to be exact as a JSON number is refused, never rounded.
    expect(() => validateStats(parseStatsBody(text("1.8e16")))).toThrow(EsploraError);
  });

  it.each(["", "abc", "0x1f", "1e3", "-1", "12.5", " "])("rejects the chain height %j", async (height) => {
    const { c } = client("a.test", () => undefined);
    const odd = new EsploraClient(c.source, {
      fetchFn: (async (u: RequestInfo | URL) =>
        new Response(String(u).endsWith("/height") ? height : "0".repeat(64))) as typeof fetch,
      retries: 0,
    });
    await expect(odd.getTip()).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("refuses to page from a malformed transaction ID", async () => {
    const { c, calls } = client("a.test", () => ({ json: [] }));
    await expect(c.getTxs(target(G_P2WPKH), "../../admin")).rejects.toMatchObject({ kind: "invalid_response" });
    expect(calls.length).toBe(0);
  });

  it("mapLimit falls back to one at a time for a limit that is not a number", async () => {
    expect(await mapLimit([1, 2, 3], Number.NaN, async (x) => x + 1)).toEqual([2, 3, 4]);
    expect(await mapLimit([1, 2, 3], 0, async (x) => x + 1)).toEqual([2, 3, 4]);
  });
});

describe("assessment bookkeeping", () => {
  it("assesses a script once even when it is passed in twice", async () => {
    const { c, calls } = client("a.test", () => ({ json: fundedOnce }));
    const t = target(G_P2WPKH);
    const a = await assessTargets([t, { ...t }], [], { primary: c, now });
    expect(a.findings.length).toBe(1);
    expect(calls.filter((u) => u.includes("/address/")).length).toBe(1);
  });

  it("the CSV accounts for every input: assessed, not assessed and rejected", async () => {
    const { c } = client("a.test", (u) => (u.includes(P2TR) ? { status: 500 } : { json: fundedOnce }));
    const b = parseBatch(`${G_P2WPKH} ${P2TR} not-an-address`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const lines = buildCsvReport(a).trim().split("\r\n");
    expect(lines.length).toBe(4);
    expect(lines.map((l) => l.split(",")[1])).toEqual(["status", "assessed", "not_assessed", "rejected"]);
    expect(lines[2].startsWith(`${P2TR},not_assessed,P2TR (Taproot),`)).toBe(true);
    // Every row has the same number of columns as the header.
    const cols = lines[0].split(",").length;
    for (const l of lines) expect(l.replace(/"[^"]*"/g, "x").split(",").length).toBe(cols);
    const json = buildJsonReport(a);
    expect(json.notAssessed.length).toBe(1);
    expect(json.rejectedInputs[0].input).toBe("[14-character entry not shown]");
  });
});

describe("outputs that have no key", () => {
  it("a Taproot program that is not a point on the curve is not reported as an exposed key", () => {
    // x = 5 has no square root for x^3 + 7 on secp256k1.
    let x = "";
    for (let i = 1; i < 50 && !x; i++) {
      const candidate = i.toString(16).padStart(64, "0");
      if (!parseInput("02" + candidate).ok) x = candidate;
    }
    const addr = bech32m.encode("bc", [1, ...bech32.toWords(hexToBytes(x))]);
    const f = classify(target(addr), stats({ funded_txo_count: 1, funded_txo_sum: 1000, tx_count: 1 }), "test");
    expect(f.exposure).toBe("unknown");
    expect(f.ruleId).toBe("R6");
    expect(f.exposedSats).toBe(0);
    expect(f.notes.join(" ")).toMatch(/cannot be spent/);
    // A valid program is unaffected.
    expect(classify(target(P2TR), stats(), "test").ruleId).toBe("R2");
  });

  it("describes a pay-to-anchor output as keyless", () => {
    const anchor = "bc1pfeessrawgf";
    const t = target(anchor);
    expect(t.scriptPubKey).toBe("51024e73");
    const f = classify(t, stats(), "test");
    expect(f.exposure).toBe("unknown");
    expect(f.notes.join(" ")).toMatch(/pay-to-anchor/);
  });
});
