/**
 * Regression tests for the defects found by the second independent pass, the
 * one made after the first round of review fixes. Each block names the defect
 * it guards against.
 */
import { bech32, bech32m, createBase58check } from "@scure/base";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist as ENGLISH_WORDS } from "@scure/bip39/wordlists/english.js";
import { wordlist as CHINESE } from "@scure/bip39/wordlists/simplified-chinese.js";
import { describe, expect, it } from "vitest";
import { parseInput } from "../../src/engine/address.ts";
import { assessTargets, parseBatch } from "../../src/engine/assess.ts";
import { bytesToHex, concatBytes, hash160, hexToBytes, sha256Bytes } from "../../src/engine/bytes.ts";
import { KEY_NOT_READ_NOTE } from "../../src/engine/classify.ts";
import { EsploraClient } from "../../src/engine/esplora.ts";
import { findReveal, type IndexerTx } from "../../src/engine/evidence.ts";
import { keyCommitmentsInScript, keysInScript } from "../../src/engine/script.ts";
import {
  buildCsvReport,
  buildJsonReport,
  crossCheckCounts,
  crossCheckNotice,
  crossCheckWord,
  formatBtc,
  isUnconfirmed,
} from "../../src/engine/report.ts";
import { containsExtendedPublicKey, findSecret } from "../../src/engine/secrets.ts";
import type { Assessment, ParsedTarget } from "../../src/engine/types.ts";
import { OTHER_WORDLISTS } from "../../src/engine/wordlists.ts";
import { buildPdfBytes } from "../../src/lib/pdf.ts";

const b58c = createBase58check(sha256Bytes);

const G = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const G_UNCOMPRESSED =
  "0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8";
const G_HYBRID = "06" + G_UNCOMPRESSED.slice(2);
const G_P2WPKH = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const GENESIS_ADDR = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
/** Published test vectors, not keys to anything. */
const WIF = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ";
const WIF_COMPRESSED = "KwdMAjGmerYanjeui5SHS7JkmpZvVipYvB2LJGU1ZxJwYvP98617";
const HEX_KEY = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";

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
function client(name: string, route: (url: string) => Reply | undefined) {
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
  const c = new EsploraClient({ name, baseUrl: `https://${name}/api` }, { fetchFn, sleep: async () => {}, retries: 0 });
  return { c, calls };
}
const now = () => new Date("2026-12-05T00:00:00.000Z");

const push = (hex: string) => (hex.length / 2).toString(16).padStart(2, "0") + hex;
const SIG = "30" + "44".repeat(70) + "01";
const p2shAddress = (scriptHex: string) => b58c.encode(concatBytes(Uint8Array.of(0x05), hash160(hexToBytes(scriptHex))));
const p2wshAddress = (scriptHex: string) =>
  bech32.encode("bc", [0, ...bech32.toWords(sha256Bytes(hexToBytes(scriptHex)))]);

function spend(t: ParsedTarget, vin: { scriptsig?: string; witness?: string[] }): IndexerTx {
  return {
    txid: "ab".repeat(32),
    vin: [{ prevout: { scriptpubkey: t.scriptPubKey, value: 1000 }, ...vin }],
    status: { confirmed: true, block_height: 800000, block_time: 1700000000 },
  };
}

/** Deterministic pseudo-random bytes, so a failure can be reproduced. */
function bytes(seed: string, n: number): Uint8Array {
  const out = new Uint8Array(n);
  let block = sha256Bytes(new TextEncoder().encode(seed));
  for (let i = 0; i < n; i++) {
    if (i > 0 && i % 32 === 0) block = sha256Bytes(block);
    out[i] = block[i % 32];
  }
  return out;
}
const wifFor = (seed: string, compressed: boolean) =>
  b58c.encode(concatBytes(Uint8Array.of(0x80), bytes(seed, 32), compressed ? Uint8Array.of(0x01) : new Uint8Array(0)));

describe("a piece of a broken-up private key is never repeated back", () => {
  const secrets = [
    WIF,
    WIF_COMPRESSED,
    HEX_KEY,
    ...Array.from({ length: 20 }, (_, i) => wifFor(`wif-${i}`, i % 2 === 0)),
    ...Array.from({ length: 10 }, (_, i) => bytesToHex(bytes(`hex-${i}`, 32))),
  ];

  it("when it is wrapped onto two lines at any column", () => {
    for (const secret of secrets) {
      for (let col = 1; col < secret.length; col++) {
        const pieces = [secret.slice(0, col), secret.slice(col)];
        const b = parseBatch(`${GENESIS_ADDR}\n${pieces.join("\n")}`);
        const out = JSON.stringify(b);
        for (const piece of pieces) {
          if (piece.length >= 8) expect(out.includes(piece), `${secret.slice(0, 6)}… at column ${col}`).toBe(false);
        }
        // Nothing made from the pieces is ever looked up.
        expect(b.targets.every((t) => t.display === GENESIS_ADDR)).toBe(true);
      }
    }
  });

  it("when it is wrapped at a fixed width, as an email or a PDF does", () => {
    for (const secret of secrets) {
      for (const width of [8, 16, 20, 26, 30, 32, 34, 40]) {
        const pieces = secret.match(new RegExp(`.{1,${width}}`, "g")) ?? [];
        const b = parseBatch(pieces.join("\r\n"));
        const out = JSON.stringify(b);
        for (const piece of pieces) {
          if (piece.length >= 8) expect(out.includes(piece), `${secret.slice(0, 6)}… at width ${width}`).toBe(false);
        }
        expect(b.targets).toEqual([]);
      }
    }
  });

  it("and the reports carry only a length and a position for such an entry", async () => {
    // 34 characters starting with 1, exactly the shape of an address, taken from the middle of a key.
    const fragment = "1" + WIF_COMPRESSED.slice(3, 36);
    const { c } = client("a.test", () => ({ json: fundedOnce }));
    const b = parseBatch(`${GENESIS_ADDR}\n${fragment}`);
    expect(b.rejected).toHaveLength(1);
    expect(b.rejected[0]).toMatchObject({ input: "[34-character entry not shown]", code: "bad_checksum", position: 2 });
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const json = JSON.stringify(buildJsonReport(a));
    const csv = buildCsvReport(a);
    const pdf = new TextDecoder("latin1").decode(await buildPdfBytes(a));
    for (const report of [json, csv, pdf]) expect(report.includes(fragment)).toBe(false);
    expect(json).toContain('"position":2');
    expect(pdf).toContain("Entry 2, [34-character entry not shown]");
  });

  it("only text that passed an address checksum is ever shown again", () => {
    const hidden = [
      GENESIS_ADDR.slice(0, -1) + "b", // Base58, one character wrong
      G_P2WPKH.slice(0, -1) + "5", // Bech32, one character wrong
      "bc1Qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", // mixed case
      "02" + "f".repeat(64), // 66 hex characters that are not a point on the curve
      "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsy", // testnet prefix, checksum wrong
    ];
    for (const entry of hidden) {
      const r = parseInput(entry);
      expect(r.ok, entry).toBe(false);
      if (!r.ok) expect(r.error.input, entry).toBe(`[${entry.length}-character entry not shown]`);
    }
    // A well-formed address for another network is public and is named, so the reason is clear.
    const testnet = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx";
    const r = parseInput(testnet);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ input: testnet, code: "wrong_network" });
  });
});

describe("a valid address is never mistaken for a private key", () => {
  it("the four addresses that contain the letters 'prv'", () => {
    const addresses = [
      "bc1q9af7l7g2cyec4pkprv3ysx7c05p74a2fwaent3",
      "1AusDsoprvepSCkqg933c8XM2D1Txh7AGr",
      "3EDHYyz9zprv8PF1fwxkAzXfZpFH17iVGM",
      "bc1p6wq2fdxxp7axfdgaqwagzaasthsprvf2g8z7f24zc93eja2s38hqdacjdj",
    ];
    for (const a of addresses) {
      expect(findSecret(a, { addressField: true }), a).toBeNull();
      expect(parseInput(a).ok, a).toBe(true);
    }
    const b = parseBatch(addresses.join("\n"));
    expect(b.secret).toBeNull();
    expect(b.targets).toHaveLength(4);
  });

  it("15,000 generated addresses of every type, alone and as one list", () => {
    const all: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const h20 = bytes(`a-${i}`, 20);
      const h32 = bytes(`b-${i}`, 32);
      all.push(
        b58c.encode(concatBytes(Uint8Array.of(0x00), h20)),
        b58c.encode(concatBytes(Uint8Array.of(0x05), h20)),
        bech32.encode("bc", [0, ...bech32.toWords(h20)]),
        bech32.encode("bc", [0, ...bech32.toWords(h32)]),
        bech32m.encode("bc", [1, ...bech32m.toWords(h32)]),
      );
    }
    const flagged = all.filter((a) => findSecret(a, { addressField: true }) !== null);
    expect(flagged).toEqual([]);
    // Upper-case Bech32, as a QR code carries it, must pass as well.
    const upper = all.filter((a) => a.startsWith("bc1")).map((a) => a.toUpperCase());
    expect(upper.filter((a) => findSecret(a, { addressField: true }) !== null)).toEqual([]);
    const b = parseBatch(all.join("\n"));
    expect(b.secret).toBeNull();
    expect(b.rejected).toEqual([]);
    expect(b.targets).toHaveLength(all.length);
  });

  it("extended private keys are still caught, with every prefix and when glued to a word", () => {
    const xprv =
      "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
    for (const prefix of ["xprv", "yprv", "zprv", "Yprv", "Zprv", "tprv", "uprv", "vprv", "Uprv", "Vprv"]) {
      expect(findSecret(prefix + xprv.slice(4))?.code, prefix).toBe("secret_extended_private_key");
    }
    expect(findSecret("backup" + xprv)?.code).toBe("secret_extended_private_key");
    expect(findSecret(xprv.slice(0, 40))?.code).toBe("secret_extended_private_key");
  });
});

describe("a public key can be entered in the forms people have it in", () => {
  it("with a 0x prefix", () => {
    for (const key of [G, G_UNCOMPRESSED]) {
      expect(findSecret("0x" + key, { addressField: true })).toBeNull();
      const r = parseInput("0x" + key);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.target.inputKind).toBe("pubkey");
    }
    // 0x and 64 hex characters is still the length of a private key.
    expect(findSecret("0x" + HEX_KEY, { addressField: true })?.code).toBe("ambiguous_hex");
  });

  it("an output that uses the hybrid encoding is found from the compressed key", async () => {
    const hybrid = target(G_HYBRID);
    const { c, calls } = client("a.test", (u) =>
      u.includes(`/scripthash/${hybrid.scriptHash}`) ? { json: fundedOnce } : u.includes("/scripthash/") ? { json: body() } : undefined,
    );
    const b = parseBatch(G);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    expect(calls.some((u) => u.includes(hybrid.scriptHash))).toBe(true);
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0].target.display).toBe(G_HYBRID);
    expect(a.findings[0].exposure).toBe("exposed_script");
    expect(a.findings[0].exposedSats).toBe(100_000);
    expect(a.findings[0].notes.join(" ")).toMatch(/You entered the compressed form of this key/);
  });
});

describe("a script that checks a signature stays exposed even when its key is not in the script", () => {
  const hashed = "76a914" + bytesToHex(hash160(hexToBytes(G))) + "88ac"; // the P2PKH pattern as a script
  const bare = "ac"; // OP_CHECKSIG alone
  const sha = "76a820" + bytesToHex(sha256Bytes(hexToBytes(G))) + "88ac"; // OP_DUP OP_SHA256 <hash> OP_EQUALVERIFY OP_CHECKSIG
  const hashLock = "a914" + bytesToHex(hash160(hexToBytes(G))) + "87"; // OP_HASH160 <hash> OP_EQUAL, no signature

  it("reads the key from the spending input when the script commits to it", () => {
    for (const script of [hashed, sha]) {
      const viaWitness = target(p2wshAddress(script));
      const w = findReveal(viaWitness, [spend(viaWitness, { witness: [SIG, G, script] })]);
      expect(w?.publicKeys, script).toEqual([G]);
      expect(w?.checksSignature).toBe(true);
      const viaScriptSig = target(p2shAddress(script));
      const s = findReveal(viaScriptSig, [spend(viaScriptSig, { scriptsig: push(SIG) + push(G) + push(script) })]);
      expect(s?.publicKeys, script).toEqual([G]);
    }
  });

  it("lists a key from the input only when the script shows it is the key that was checked", () => {
    const OTHER = "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";
    // OP_CHECKSIG alone takes its key from the input, but nothing in the address says which key,
    // so none is listed. The script still counts as one that checks a signature.
    const lone = target(p2wshAddress(bare));
    const loneSpend = findReveal(lone, [spend(lone, { witness: [OTHER, SIG, G, bare] })]);
    expect(loneSpend?.publicKeys).toEqual([]);
    expect(loneSpend?.checksSignature).toBe(true);

    // A hash lock followed by a signature check: OP_SHA256 <hash> OP_EQUALVERIFY <key> OP_CHECKSIG.
    // The hashed item is a secret value that happens to be shaped like a key. Only the key in the script is listed.
    const lock = "a820" + bytesToHex(sha256Bytes(hexToBytes(OTHER))) + "88" + push(G) + "ac";
    const locked = target(p2wshAddress(lock));
    const ev = findReveal(locked, [spend(locked, { witness: [SIG, OTHER, lock] })]);
    expect(ev?.publicKeys).toEqual([G]);

    // OP_HASH160 <hash> OP_EQUALVERIFY OP_CHECKSIG without OP_DUP: the hashed item is used up by the comparison.
    const noDup = "a914" + bytesToHex(hash160(hexToBytes(OTHER))) + "88ac";
    const nd = target(p2wshAddress(noDup));
    const ev2 = findReveal(nd, [spend(nd, { witness: [SIG, G, OTHER, noDup] })]);
    expect(ev2?.publicKeys).toEqual([]);
    expect(ev2?.checksSignature).toBe(true);

    // <point> OP_DROP <key> OP_CHECKSIG: the dropped push is a label.
    const labelled = push(OTHER) + "75" + push(G) + "ac";
    expect(keysInScript(labelled).publicKeys).toEqual([G]);
    expect(keyCommitmentsInScript(lock)).toEqual({ hash160: [], sha256: [] });
    expect(keyCommitmentsInScript(hashed).hash160).toHaveLength(1);
  });

  it("does not take a hash-lock preimage for a key", () => {
    const t = target(p2wshAddress(hashLock));
    const ev = findReveal(t, [spend(t, { witness: [G, hashLock] })]);
    expect(ev?.publicKeys).toEqual([]);
    expect(ev?.checksSignature).toBe(false);
  });

  it("reports the address as exposed when the explorer's data lacks the key", async () => {
    const address = p2wshAddress(hashed);
    const t = target(address);
    // The explorer returns the script but not the rest of the witness.
    const { c } = client("a.test", (u) => (u.endsWith("/txs") ? { json: [spend(t, { witness: [hashed] })] } : { json: spentOnce }));
    const b = parseBatch(address);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const f = a.findings[0];
    expect(f.exposure).toBe("exposed_spent");
    expect(f.exposedSats).toBe(200_000);
    expect(f.evidence?.publicKeys).toEqual([]);
    expect(f.evidence?.checksSignature).toBe(true);
    expect(f.notes).toContain(KEY_NOT_READ_NOTE);
    expect(a.summary.exposedSats).toBe(200_000);
  });

  it("still reports a script with no signature check as not classified", async () => {
    const address = p2wshAddress(hashLock);
    const t = target(address);
    const { c } = client("a.test", (u) => (u.endsWith("/txs") ? { json: [spend(t, { witness: [G, hashLock] })] } : { json: spentOnce }));
    const b = parseBatch(address);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    expect(a.findings[0].exposure).toBe("unknown");
    expect(a.findings[0].ruleId).toBe("R6");
    expect(a.summary.exposedSats).toBe(0);
  });
});

describe("secrets in forms the first detector let through", () => {
  const field = { addressField: true } as const;

  it.each([
    ["a WIF in groups of four", (WIF.match(/.{1,4}/g) ?? []).join(" ")],
    ["a WIF wrapped across three lines", (WIF_COMPRESSED.match(/.{1,20}/g) ?? []).join("\n")],
    ["a WIF with zero-width characters inside", WIF.split("").join("​")],
    ["a WIF in full-width characters", WIF.replace(/[!-~]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0))],
    ["a WIF broken by dots", (WIF.match(/.{1,17}/g) ?? []).join(".")],
    ["a testnet WIF payload in hex", "ef" + HEX_KEY],
    ["a mainnet WIF payload in hex, compressed", "80" + HEX_KEY + "01"],
    ["a Nostr secret key", "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"],
    ["a codex32 secret", "ms10testsxxxxxxxxxxxxxxxxxxxxxxxxxx4nzvca9cmczlw"],
  ])("%s is a secret", (_, text) => {
    const hit = findSecret(text, field);
    expect(hit).not.toBeNull();
    expect(hit?.code).not.toBe("ambiguous_hex");
    const b = parseBatch(`${GENESIS_ADDR}\n${text}`);
    expect(b.targets).toEqual([]);
    expect(JSON.stringify(b)).not.toContain(text.slice(0, 12));
  });

  it.each([
    ["grouped in eights", (HEX_KEY.match(/.{1,8}/g) ?? []).join(" ")],
    ["with colons", (HEX_KEY.match(/.{1,4}/g) ?? []).join(":")],
    ["wrapped onto two lines", HEX_KEY.slice(0, 32) + "\n" + HEX_KEY.slice(32)],
    ["upper case with dashes", (HEX_KEY.toUpperCase().match(/.{1,16}/g) ?? []).join("-")],
  ])("a 64-character hex key %s is held back", (_, text) => {
    expect(findSecret(text, field)?.code).toBe("ambiguous_hex");
  });

  it("a list of plain numbers or short hex words is not a key", () => {
    expect(findSecret("1000 2000 3000 4000 5000 6000 7000 8000 9000 1000 2000 3000 4000 5000 6000 7000", field)).toBeNull();
    expect(findSecret("dead beef cafe", field)).toBeNull();
  });

  it("a 20-word SLIP-39 share pasted into the address field", () => {
    const share =
      "duckling enlarge academic academic agency result length solution fridge kidney coal piece deal husband erode duke ajar critical decision keyboard";
    expect(findSecret(share, field)?.code).toBe("secret_seed_phrase");
  });
});

describe("seed phrases in every BIP-39 language are refused where the full word lists are loaded", () => {
  it("each of the nine other languages, at 12 and 24 words", () => {
    for (const [i, list] of OTHER_WORDLISTS.entries()) {
      for (const size of [16, 32]) {
        const phrase = entropyToMnemonic(bytes(`entropy-${i}-${size}`, size), list as string[]);
        expect(findSecret(`our backup is: ${phrase}`, { wordlists: OTHER_WORDLISTS })?.code, phrase.slice(0, 24)).toBe(
          "secret_seed_phrase",
        );
        // The command-line runner refuses a file that contains one, before anything is sent.
        const b = parseBatch(`${GENESIS_ADDR}\n${phrase}`, { wordlists: OTHER_WORDLISTS });
        expect(b.seedPhraseDetected).toBe(true);
        expect(b.targets).toEqual([]);
      }
    }
  });

  it("ordinary writing in those languages is not mistaken for one", () => {
    for (const message of [
      "ビットコインの保有アドレスについて見積もりをお願いします。約五百件のアドレスがあります。来週までにご連絡いただけますか。",
      "我们公司持有大约五百个比特币地址，希望了解投资组合报告的价格和交付时间。请在下周之前回复，谢谢。",
      "저희 회사는 약 오백 개의 비트코인 주소를 보유하고 있으며 포트폴리오 보고서의 가격과 일정에 대해 알고 싶습니다. 다음 주까지 회신 부탁드립니다.",
      "Nuestra empresa mantiene unas quinientas direcciones y queremos un presupuesto para el informe de cartera antes del próximo consejo de marzo.",
      "Nous détenons environ cinq cents adresses réparties entre trois dépositaires et souhaitons un devis pour le rapport avant la fin du mois.",
      "Abbiamo circa cinquecento indirizzi presso tre depositari e vorremmo un preventivo per il rapporto entro la fine del mese prossimo.",
      "Máme přibližně pět set adres u tří správců a rádi bychom dostali cenovou nabídku na zprávu do konce příštího měsíce.",
      "Temos cerca de quinhentos endereços em três custodiantes e gostaríamos de um orçamento para o relatório até ao final do próximo mês.",
    ]) {
      expect(findSecret(message, { wordlists: OTHER_WORDLISTS }), message.slice(0, 20)).toBeNull();
    }
  });
});

describe("a result the second explorer did not confirm cannot read as settled", () => {
  async function assessment(secondaryMode: "match" | "behind" | "down" | "none"): Promise<Assessment> {
    const primary = client("a.test", () => ({ json: fundedOnce }));
    const secondary =
      secondaryMode === "none"
        ? undefined
        : client("b.test", () =>
            secondaryMode === "match" ? { json: fundedOnce } : secondaryMode === "behind" ? { json: body() } : { status: 503 },
          );
    const b = parseBatch(`${G_P2WPKH}\n${GENESIS_ADDR}`);
    return assessTargets(b.targets, b.rejected, {
      primary: primary.c,
      secondary: secondary?.c,
      crossCheck: secondaryMode !== "none",
      now,
    });
  }

  it("says nothing when every row matched", async () => {
    const a = await assessment("match");
    expect(crossCheckCounts(a.findings)).toEqual({ matched: 2, differed: 0, unavailable: 0, notCompared: 0 });
    expect(crossCheckNotice(a.findings)).toBeNull();
    expect(a.findings.some(isUnconfirmed)).toBe(false);
  });

  it("warns in the summary, the JSON and the PDF when the explorers disagree about a 'not exposed' row", async () => {
    const a = await assessment("behind");
    expect(a.findings.map((f) => f.exposure)).toEqual(["not_exposed", "not_exposed"]);
    expect(crossCheckCounts(a.findings)).toMatchObject({ differed: 2, matched: 0 });
    expect(a.findings.every(isUnconfirmed)).toBe(true);
    expect(a.findings.map(crossCheckWord)).toEqual(["differs", "differs"]);
    const notice = crossCheckNotice(a.findings);
    expect(notice).toMatch(/^2 of 2 results are not confirmed by a second block explorer: the two explorers disagreed on 2\./);
    expect(notice).toMatch(/including any shown as not exposed/);
    const json = buildJsonReport(a);
    expect(json.crossCheck).toMatchObject({ differed: 2, notice });
    const pdf = new TextDecoder("latin1").decode(await buildPdfBytes(a));
    expect(pdf).toContain("Rows not confirmed by a second explorer");
    expect(pdf).toContain("2 of 2 results are not confirmed");
    expect(pdf).toContain("(differs)");
  });

  it("warns when the second explorer did not answer", async () => {
    const a = await assessment("down");
    expect(crossCheckCounts(a.findings)).toMatchObject({ unavailable: 2 });
    expect(crossCheckNotice(a.findings)).toMatch(/one explorer did not answer for 2\./);
    const pdf = new TextDecoder("latin1").decode(await buildPdfBytes(a));
    expect(pdf).toContain("Rows not confirmed by a second explorer");
    expect(pdf).toContain("(unavailable)");
  });

  it("says so when no second explorer was consulted at all", async () => {
    const a = await assessment("none");
    expect(crossCheckCounts(a.findings)).toMatchObject({ notCompared: 2 });
    expect(crossCheckNotice(a.findings)).toBe(
      "These results come from one block explorer. They were not compared with a second one.",
    );
    expect(a.findings.some(isUnconfirmed)).toBe(false);
    const pdf = new TextDecoder("latin1").decode(await buildPdfBytes(a));
    expect(pdf).toContain("These results come from one block explorer.");
    expect(pdf).not.toContain("Rows not confirmed by a second explorer");
  });
});

describe("findings of the fourth independent check", () => {
  const field = { addressField: true } as const;
  const free = { wordlists: OTHER_WORDLISTS } as const;
  const SEED = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  const words = SEED.split(" ");
  const p2wpkh = (seed: string) => bech32.encode("bc", [0, ...bech32.toWords(bytes(seed, 20))]);

  it.each([
    ["labelled word1:, word2:", words.map((w, i) => `word${i + 1}: ${w}`).join(" ")],
    ["labelled No. 1, No. 2", words.map((w, i) => `No. ${i + 1} ${w}`).join("\n")],
    ["with ordinals", words.map((w, i) => `${i + 1}${["st", "nd", "rd"][i] ?? "th"} ${w}`).join(", ")],
    ["with a tick after every word", words.map((w) => `${w} (ok)`).join(" ")],
    ["shortened to four letters", words.map((w) => w.slice(0, 4)).join(" ")],
    ["in CamelCase", words.map((w) => w[0].toUpperCase() + w.slice(1)).join("")],
  ])("a seed phrase %s is recognised in a message and in the address field", (_, text) => {
    expect(findSecret(`Our backup: ${text}. Please advise.`, free)?.code).toBe("secret_seed_phrase");
    expect(findSecret(text, field)?.code).toBe("secret_seed_phrase");
  });

  it.each([
    ["as byte pairs", (HEX_KEY.match(/../g) ?? []).join(" ")],
    ["colon separated", (HEX_KEY.match(/../g) ?? []).join(":")],
    ["as a C array", (HEX_KEY.match(/../g) ?? []).map((b) => `0x${b}`).join(", ")],
    ["in groups of three", (HEX_KEY.match(/.{1,3}/g) ?? []).join(" ")],
    ["as 0x words", (HEX_KEY.match(/.{8}/g) ?? []).map((b) => `0x${b}`).join(" ")],
    ["glued to a label", `key${HEX_KEY}`],
    ["with an h suffix", `${HEX_KEY}h`],
  ])("a hex private key %s is held back in a message and in the address field", (_, text) => {
    expect(findSecret(`The key is ${text} thanks`, free)?.code).toBe("ambiguous_hex");
    expect(findSecret(text, field)?.code).toBe("ambiguous_hex");
  });

  it.each([
    ["a WIF on numbered lines", (WIF.match(/.{1,17}/g) ?? []).map((part, i) => `${i + 1}. ${part}`).join("\n")],
    ["a WIF with a digit glued in front", `1${WIF}`],
    ["a WIF broken by combining accents", (WIF.match(/.{1,4}/g) ?? []).join("́")],
    ["a Litecoin WIF", b58c.encode(concatBytes(Uint8Array.of(0xb0), hexToBytes(HEX_KEY), Uint8Array.of(0x01)))],
    [
      "an extended private key in groups of four",
      (
        "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi".match(
          /.{1,4}/g,
        ) ?? []
      ).join(" "),
    ],
    [
      "a BIP-38 key on two lines",
      "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6\nbNk8J7Nzm5H7kxEbn2Nh2ZoGg",
    ],
    ["a BIP-38 key glued to a label", "enc6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg"],
  ])("%s is a secret", (_, text) => {
    for (const opts of [free, field]) {
      const hit = findSecret(text, opts);
      expect(hit).not.toBeNull();
      expect(hit?.code).not.toBe("ambiguous_hex");
    }
    const b = parseBatch(`${GENESIS_ADDR}\n${text}`);
    expect(b.targets).toEqual([]);
  });

  it("an extended public key split over two lines is recognised", () => {
    const xpub =
      "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";
    expect(containsExtendedPublicKey(xpub)).toBe(true);
    expect(containsExtendedPublicKey(`${xpub.slice(0, 60)}\n${xpub.slice(60)}`)).toBe(true);
    expect(containsExtendedPublicKey(`1. ${xpub.slice(0, 40)}\n2. ${xpub.slice(40, 80)}\n3. ${xpub.slice(80)}`)).toBe(true);
    expect(containsExtendedPublicKey(`We hold funds at ${GENESIS_ADDR} and ${G_P2WPKH}.`)).toBe(false);
  });

  it("ordinary messages made of Bitcoin vocabulary, codes and hashes are not refused", () => {
    for (const text of [
      "Topics: wallet, address, key, seed, public, private, exchange, custody, audit, report, risk, quantum.",
      "Agenda: scope, price, timeline, access, report format, review call, sign off, invoice, next steps, contact, renewal, notice.",
      "Rooms booked: A101 A102 A103 A104 B201 B202 B203 B204 C301 C302 C303 C304 D401 D402 D403 D404",
      "Commits to review: 3f2a91c 9b01d4e 77ac0f3 e41b9d2 0c5f8a7 b92e4d1 5a7c3f0 d18e6b4 4f90a2c",
      "Fiscal years 2019 2020 2021 2022 2023 2024 2025 2026, cost codes dead beef cafe f00d.",
      "We hold about 120 addresses, mostly bc1q. Two are multisig. Can you assess them this month?",
    ]) {
      expect(findSecret(text, free), text).toBeNull();
    }
  });

  it("Chinese writing is not refused, and a Chinese seed phrase still is", () => {
    const prose = "我 们 公 司 想 了 解 一 下 贵 方 的 评 估 服 务 以 及 报 价 和 交 付 时 间 请 尽 快 回 复 谢 谢";
    expect(findSecret(prose, free)).toBeNull();
    expect(findSecret(prose.replace(/ /g, ""), free)).toBeNull();
    for (const size of [16, 32]) {
      const phrase = entropyToMnemonic(bytes(`zh-${size}`, size), CHINESE);
      expect(findSecret(phrase, free)?.code).toBe("secret_seed_phrase");
      expect(findSecret(phrase.replace(/\s/g, ""), free)?.code).toBe("secret_seed_phrase");
      expect(findSecret(`备份 backup: ${phrase} thanks`, free)?.code).toBe("secret_seed_phrase");
    }
  });

  it("the notice also counts rows that were not compared at all", async () => {
    const { c } = client("a.test", () => ({ json: fundedOnce }));
    const b = parseBatch([p2wpkh("n1"), p2wpkh("n2"), p2wpkh("n3")].join("\n"));
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    a.findings[0].crossCheck = { source: "b.test", status: "mismatch", detail: "differs" };
    a.findings[1].crossCheck = { source: "b.test", status: "match" };
    const notice = crossCheckNotice(a.findings) ?? "";
    expect(notice).toMatch(/^1 of 3 results are not confirmed by a second block explorer/);
    expect(notice).toMatch(/A further 1 result was not compared with a second explorer at all\.$/);
  });

  it("a rejected entry carries its position in the CSV too, and never its text", async () => {
    const { c } = client("a.test", () => ({ json: fundedOnce }));
    const typo = GENESIS_ADDR.slice(0, -1) + "b";
    const b = parseBatch(`${G_P2WPKH}\n${typo}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now });
    const csv = buildCsvReport(a);
    expect(csv).toMatch(/\[34-character entry not shown\],rejected,.*Entry 2: /);
    expect(csv).not.toContain(typo);
  });

  it("entries that could not be assessed are listed in input order, however the lookups finish", async () => {
    const addresses = [p2wpkh("f1"), p2wpkh("f2"), p2wpkh("f3"), p2wpkh("f4")];
    const delay = new Map(addresses.map((a, i) => [target(a).scriptHash, 40 - i * 10]));
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/blocks/tip/height")) return new Response("900000");
      if (url.endsWith("/blocks/tip/hash")) return new Response("0".repeat(64));
      const hash = /scripthash\/([0-9a-f]{64})/.exec(url)?.[1] ?? "";
      await new Promise((r) => setTimeout(r, delay.get(hash) ?? 0));
      return new Response("unavailable", { status: 503 });
    }) as typeof fetch;
    const c = new EsploraClient({ name: "a.test", baseUrl: "https://a.test/api" }, { fetchFn, sleep: async () => {}, retries: 0 });
    const b = parseBatch(addresses.join("\n"));
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now, concurrency: 4 });
    expect(a.failed.map((f) => f.target.display)).toEqual(addresses);
    expect(buildJsonReport(a).notAssessed.map((x) => x.input)).toEqual(addresses);
  });

  it("two encodings of one key do not count a third encoding's output twice", async () => {
    const hybrid = target(G_HYBRID);
    const { c, calls } = client("a.test", (u) =>
      u.includes(`/scripthash/${hybrid.scriptHash}`) ? { json: fundedOnce } : u.includes("/scripthash/") ? { json: body() } : undefined,
    );
    const a = await assessTargets([target(G), target(G_UNCOMPRESSED)], [], { primary: c, now });
    expect(a.findings.filter((f) => f.target.display === G_HYBRID)).toHaveLength(1);
    expect(a.summary.exposedSats).toBe(100_000);
    expect(calls.filter((u) => u.endsWith(`/scripthash/${hybrid.scriptHash}`))).toHaveLength(1);
  });

  it("the PDF keeps a three-digit row number and a six-figure balance on one line", async () => {
    const addresses = Array.from({ length: 120 }, (_, i) => p2wpkh(`pdf-${i}`));
    const rich = addresses[110];
    const big = 12_345_678_901_234;
    const { c } = client("a.test", (u) =>
      u.includes(rich)
        ? { json: body({ funded_txo_count: 2, funded_txo_sum: big + 1000, spent_txo_count: 1, spent_txo_sum: 1000, tx_count: 3 }) }
        : { json: fundedOnce },
    );
    const b = parseBatch(addresses.join("\n"));
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now, evidencePages: 0 });
    expect(a.findings[110].balanceSats).toBe(big);
    const pdf = new TextDecoder("latin1").decode(await buildPdfBytes(a));
    expect(formatBtc(big)).toBe("123,456.78901234");
    expect(pdf).toContain(`(${formatBtc(big)})`);
    expect(pdf).toContain("(111)");
    expect(pdf).toContain("(120)");
  });
});

describe("findings of the fifth independent check", () => {
  const field = { addressField: true } as const;
  const free = { wordlists: OTHER_WORDLISTS } as const;
  const XPRV =
    "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
  const XPUB =
    "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";
  const halves = (secret: string) => [secret.slice(0, Math.ceil(secret.length / 2)), secret.slice(Math.ceil(secret.length / 2))];

  it("a Chinese phrase is recognised in free text when it stands apart, and ordinary Chinese is not", () => {
    for (const size of [16, 20, 24, 28, 32]) {
      const phrase = entropyToMnemonic(bytes(`zh5-${size}`, size), CHINESE);
      const unspaced = phrase.replace(/\s/g, "");
      const grouped = (unspaced.match(/.{1,4}/gu) ?? []).join(" ");
      for (const text of [`助记词：${unspaced}`, `seed: ${unspaced}`, `备份 ${phrase}`, size % 16 === 0 ? grouped : phrase]) {
        expect(findSecret(text, free)?.code, text).toBe("secret_seed_phrase");
      }
    }
    for (const text of [
      "我 是 王 小 明 来 自 北 京 市 朝 阳 区",
      "我 们 想 了 解 评 估 服 务 的 价 格",
      "安全可靠，方便快捷，欢迎咨询。请问报价是多少？",
    ]) {
      expect(findSecret(text, free), text).toBeNull();
    }
  });

  it("an extended key written one character at a time is recognised", () => {
    for (const sep of ["\n", ".", " ", "-"]) {
      expect(findSecret(XPRV.split("").join(sep), free)?.code).toBe("secret_extended_private_key");
      expect(findSecret(XPRV.split("").join(sep), field)?.code).toBe("secret_extended_private_key");
      expect(containsExtendedPublicKey(XPUB.split("").join(sep))).toBe(true);
    }
    expect(containsExtendedPublicKey(XPUB.split("").join("́"))).toBe(true);
    expect(containsExtendedPublicKey(XPUB.split("").join("️"))).toBe(true);
    // Ordinary words that begin with the same letters are not the start of one.
    expect(findSecret("the very useful tprvate zebra you use to type text", free)).toBeNull();
    expect(containsExtendedPublicKey("you use the xpub to view the wallet, they said")).toBe(false);
  });

  it("an English phrase run together in lower case is recognised in free text by its checksum", () => {
    const glued = "legalwinnerthankyearwavesausageworthusefullegalwinnerthankyellow";
    expect(findSecret(`the words are ${glued} ok`, free)?.code).toBe("secret_seed_phrase");
    for (let i = 0; i < 20; i++) {
      const phrase = entropyToMnemonic(bytes(`glued-${i}`, i % 2 === 0 ? 16 : 32), ENGLISH_WORDS);
      expect(findSecret(phrase.replace(/ /g, ""), free)?.code, phrase).toBe("secret_seed_phrase");
    }
    // Long words and run-together text that are not a valid phrase pass.
    for (const text of [
      "Rindfleischetikettierungsueberwachungsaufgabenuebertragungsgesetz",
      "pneumonoultramicroscopicsilicovolcanoconiosis and supercalifragilisticexpialidocious",
      "abandonabandonabandonabandonabandonabandonabandonabandonabandonabandonabandonabandon",
    ]) {
      expect(findSecret(text, free), text).toBeNull();
    }
  });

  it.each([
    ["a bare number and a space", (h: string, i: number) => `${i + 1} ${h}`],
    ["a number and a colon with no space", (h: string, i: number) => `${i + 1}:${h}`],
    ["cat -n numbering", (h: string, i: number) => `     ${i + 1}\t${h}`],
    ["a number and a bracket with no space", (h: string, i: number) => `${i + 1})${h}`],
  ])("a key on lines numbered with %s is recognised", (_, label) => {
    for (const secret of [WIF, WIF_COMPRESSED, HEX_KEY, XPRV]) {
      const text = halves(secret).map(label).join("\n");
      expect(findSecret(text, free), text).not.toBeNull();
      expect(findSecret(text, field), text).not.toBeNull();
      // The batch is held: a definite secret empties it, and a hex string that may be one blocks the check.
      const b = parseBatch(`${GENESIS_ADDR}\n${text}`);
      expect(b.secret).not.toBeNull();
      if (secret !== HEX_KEY) expect(b.targets).toEqual([]);
      expect(JSON.stringify(b)).not.toContain(secret.slice(0, 12));
    }
    expect(containsExtendedPublicKey(halves(XPUB).map(label).join("\n"))).toBe(true);
  });

  it("a numbered list of addresses is still read as addresses", () => {
    const list = [GENESIS_ADDR, G_P2WPKH].map((a, i) => `${i + 1} ${a}`).join("\n");
    expect(findSecret(list, field)).toBeNull();
    expect(parseBatch([GENESIS_ADDR, G_P2WPKH].join("\n")).targets).toHaveLength(2);
  });

  it("pushes removed by OP_2DROP are not keys of the script", () => {
    const OTHER = "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";
    const THIRD = "02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9";
    // <OTHER> <THIRD> OP_2DROP <G> OP_CHECKSIG
    expect(keysInScript(push(OTHER) + push(THIRD) + "6d" + push(G) + "ac").publicKeys).toEqual([G]);
    // <OTHER> OP_DROP <THIRD> <G> OP_CHECKSIGVERIFY ... : only the dropped push is left out.
    expect(keysInScript(push(OTHER) + "75" + push(THIRD) + "ad" + push(G) + "ac").publicKeys).toEqual([THIRD, G]);
  });

  it("two encodings of one key give the same report whichever lookup finishes first", async () => {
    const hybrid = target(G_HYBRID);
    const run = async (delays: number[]) => {
      let call = 0;
      const fetchFn = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/blocks/tip/height")) return new Response("900000");
        if (url.endsWith("/blocks/tip/hash")) return new Response("0".repeat(64));
        if (url.endsWith("/v1/fees/recommended")) return new Response(JSON.stringify({ fastestFee: 10, hourFee: 4, economyFee: 1 }));
        await new Promise((r) => setTimeout(r, delays[call++ % delays.length]));
        if (!url.includes("/scripthash/")) return new Response("not found", { status: 404 });
        return new Response(JSON.stringify(url.endsWith(`/scripthash/${hybrid.scriptHash}`) ? fundedOnce : body()));
      }) as typeof fetch;
      const c = new EsploraClient({ name: "a.test", baseUrl: "https://a.test/api" }, { fetchFn, sleep: async () => {}, retries: 0 });
      const a = await assessTargets([target(G), target(G_UNCOMPRESSED)], [], { primary: c, now, concurrency: 2, evidencePages: 0 });
      return JSON.stringify(buildJsonReport(a));
    };
    const first = await run([0]);
    for (const delays of [[5, 0], [0, 5], [3, 1, 4, 1, 5], [9, 2, 6, 5, 3]]) {
      expect(await run(delays)).toBe(first);
    }
    expect(JSON.parse(first).findings.filter((f: { input: string }) => f.input === G_HYBRID)).toHaveLength(1);
  });
});
