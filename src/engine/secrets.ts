/**
 * Recognising secret material in pasted text.
 *
 * The scan runs on the raw text before it is split into candidate addresses,
 * so a key is found whether it stands alone, is wrapped in brackets, follows a
 * label such as "key:", sits inside a wallet descriptor, is broken across
 * lines or carries a typo. Nothing here touches the network, and a match is
 * never echoed back.
 *
 * Shapes recognised
 * - WIF private keys (Base58Check with a 32-byte key, whatever the version
 *   byte), exact, mistyped, or split into pieces by spaces, line breaks,
 *   punctuation or line numbers
 * - BIP-32 / SLIP-132 extended private keys (xprv, yprv, zprv, tprv and so on),
 *   whole or split into pieces
 * - BIP-38 encrypted keys (6P...), whole or split
 * - Casascius mini private keys, Nostr "nsec" keys
 * - codex32 (BIP-93) seed strings
 * - raw hex that could be a 32-byte private key, with or without 0x, whole or
 *   split into groups of any size (byte pairs, a C array, colon-separated)
 * - BIP-39 seed phrases, by word list (English always; other languages where
 *   the caller supplies their lists): plain, numbered, labelled ("word 3:"),
 *   written as four-letter abbreviations, or run together in CamelCase
 *
 * Two modes. In an address field nothing but addresses belongs, so twelve
 * list words in a row are enough, with one allowed to be misspelt. In free
 * text (the inquiry form) ordinary writing must pass, and Bitcoin vocabulary
 * overlaps heavily with the BIP-39 list ("address", "public", "key", "seed",
 * "wallet"...), so there a run of list words counts only when it passes the
 * BIP-39 checksum or Electrum's seed check, or when the text is nothing but
 * the phrase.
 *
 * This is a safety net, not a proof of absence. What it does not recognise is
 * still never sent anywhere or shown back: see `parseInput` in address.ts.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { createBase58check } from "@scure/base";
import { wordlist as ENGLISH_WORDS } from "@scure/bip39/wordlists/english.js";
import { bytesToHex, sha256Bytes } from "./bytes.ts";

export type SecretCode =
  | "secret_private_key"
  | "secret_extended_private_key"
  | "secret_seed_phrase"
  | "ambiguous_hex";

export interface SecretHit {
  code: SecretCode;
  message: string;
}

export interface SecretScanOptions {
  /**
   * The text comes from a field meant for addresses. Phrase-length lists of
   * plain words, and long runs of Chinese, Japanese or Korean text, are then
   * treated as seed phrases: nothing else in such a field looks like that.
   * Wrong for free-text messages, where ordinary prose must pass.
   */
  addressField?: boolean;
  /**
   * BIP-39 word lists to recognise in addition to English. The browser checker
   * ships only the English list; the server and the command-line runner pass
   * every list (see wordlists.ts).
   */
  wordlists?: readonly (readonly string[])[];
}

export const SECRET_MESSAGE: Record<SecretCode, string> = {
  secret_private_key:
    "This looks like a private key, not an address. It was not sent anywhere. Never paste a private key into any website.",
  secret_extended_private_key:
    "This is an extended private key (xprv). It was not sent anywhere. Never paste it into any website.",
  secret_seed_phrase:
    "This looks like a seed phrase. It was not sent anywhere. Never type a seed phrase into any website.",
  ambiguous_hex:
    "A 64-character hex string could be a private key, so it is not accepted and was not sent anywhere. To check a pay-to-public-key output, paste the full public key (66 or 130 hex characters).",
};

function hit(code: SecretCode): SecretHit {
  return { code, message: SECRET_MESSAGE[code] };
}

const b58c = createBase58check(sha256Bytes);
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;
const HEX_RE = /^[0-9a-fA-F]+$/;
const encoder = new TextEncoder();

function decode58(s: string): Uint8Array | null {
  if (!BASE58_RE.test(s)) return null;
  try {
    return b58c.decode(s);
  } catch {
    return null;
  }
}

/**
 * True when `s` is a Base58Check string carrying a private key: a version
 * byte and 32 bytes, with an optional 0x01 compression flag. The version byte
 * is not checked, so keys of other chains (Litecoin, Dogecoin, Dash) count:
 * the same key controls coins wherever it is used.
 */
function isValidWif(s: string): boolean {
  const payload = decode58(s);
  if (!payload) return false;
  return payload.length === 33 || (payload.length === 34 && payload[33] === 0x01);
}

/** True when `s` is a checksum-valid BIP-32 serialisation of a private key. */
function isValidXprv(s: string): boolean {
  const payload = decode58(s);
  return payload !== null && payload.length === 78 && payload[45] === 0x00;
}

/** True when `s` is a checksum-valid BIP-32 serialisation of a public key. */
function isValidXpub(s: string): boolean {
  const payload = decode58(s);
  return payload !== null && payload.length === 78 && (payload[45] === 0x02 || payload[45] === 0x03);
}

/** True when `s` is a checksum-valid BIP-38 encrypted key. */
function isValidBip38(s: string): boolean {
  const payload = decode58(s);
  return payload !== null && payload.length === 39 && payload[0] === 0x01 && (payload[1] === 0x42 || payload[1] === 0x43);
}

/** Casascius mini key: 22, 26 or 30 Base58 characters starting with S, where SHA-256(key + "?") begins with 0x00. */
function isMiniKey(s: string): boolean {
  if (!/^S[1-9A-HJ-NP-Za-km-z]{21}([1-9A-HJ-NP-Za-km-z]{4}){0,2}$/.test(s)) return false;
  return sha256Bytes(encoder.encode(s + "?"))[0] === 0x00;
}

/**
 * Extended private keys start with one of ten four-letter prefixes (xprv,
 * yprv, zprv, Yprv, Zprv, tprv, uprv, vprv, Uprv, Vprv) and run to about 111
 * Base58 characters.
 *
 * The prefix must begin the run, so the letters "prv" inside an ordinary
 * address are never mistaken for one. A prefix in the middle of a run counts
 * only when at least 100 more Base58 characters follow. No address is that
 * long, and a Lightning invoice, which is, uses "0" and "l", which Base58
 * does not.
 */
const XPRV_START_RE = /^[xyzYZtuvUV]prv[A-Za-z0-9]{8,}$/;
const XPRV_INSIDE_RE = /[xyzYZtuvUV]prv[1-9A-HJ-NP-Za-km-z]{100,}/;

/** Checks one unbroken run of letters and digits. */
function scanRun(run: string, addressField: boolean): SecretHit | null {
  if (XPRV_START_RE.test(run) || XPRV_INSIDE_RE.test(run)) return hit("secret_extended_private_key");

  // Hex that could be a raw private key or a serialised WIF payload.
  const has0x = /^0x/i.test(run);
  const hex = has0x ? run.slice(2) : run;
  if (hex.length > 0 && HEX_RE.test(hex)) {
    const n = hex.length;
    const lower = hex.toLowerCase();
    // 64 characters is a 32-byte key; one either side allows for a typo.
    if (n >= 63 && n <= 65) return hit("ambiguous_hex");
    if (has0x && n === 62) return hit("ambiguous_hex");
    // Version byte (0x80 mainnet, 0xef testnet) + 32-byte key, with optional 0x01 compression flag and 4-byte checksum.
    const wifPrefix = lower.startsWith("80") || lower.startsWith("ef");
    if (wifPrefix && (n === 66 || n === 74)) return hit("secret_private_key");
    if (wifPrefix && (n === 68 || n === 76) && lower.slice(66, 68) === "01") return hit("secret_private_key");
    return null;
  }

  // WIF: 51 characters starting 5 (or 9 on testnet), 52 starting K or L (c on testnet).
  // A mistyped or truncated key is still nearly the whole secret, so the shape is enough.
  // In free text the run must also contain a digit, as all but about one key in five
  // thousand do, because a very long word (a German compound, say) has the same shape.
  if (/^[5KL9c][A-Za-z0-9]{48,53}$/.test(run) && (addressField || /\d/.test(run))) return hit("secret_private_key");
  // The same encoding with another chain's version byte starts with another character.
  if (run.length >= 50 && run.length <= 53 && isValidWif(run)) return hit("secret_private_key");
  // BIP-38 encrypted private key: 58 characters starting 6P.
  if (/^6P[A-Za-z0-9]{52,60}$/.test(run)) return hit("secret_private_key");
  if (isMiniKey(run)) return hit("secret_private_key");
  // A Nostr secret key (NIP-19 "nsec") is a secp256k1 private key in Bech32.
  if (/^nsec1[02-9ac-hj-np-z]{50,}$/i.test(run)) return hit("secret_private_key");
  // codex32 (BIP-93) seed or share: "ms1" followed by at least 44 Bech32 characters.
  if (/^ms1[02-9ac-hj-np-z]{44,}$/i.test(run)) return hit("secret_seed_phrase");

  // A valid WIF or BIP-38 key glued to other characters, for example "privkeyKx..." or "1Kx...".
  if (run.length > 51) {
    for (let i = 0; i + 51 <= run.length; i++) {
      const c = run[i];
      if (c === "6") {
        if (i + 58 <= run.length && isValidBip38(run.slice(i, i + 58))) return hit("secret_private_key");
        continue;
      }
      if (c !== "5" && c !== "K" && c !== "L" && c !== "9" && c !== "c") continue;
      if (isValidWif(run.slice(i, i + 51)) || (i + 52 <= run.length && isValidWif(run.slice(i, i + 52)))) {
        return hit("secret_private_key");
      }
    }
  }
  // Exactly 64 hex characters glued to a label or a suffix ("key0c28...", "0c28...h").
  if (/(?:^|[^0-9a-fA-F])[0-9a-fA-F]{64}(?:[^0-9a-fA-F]|$)/.test(run)) return hit("ambiguous_hex");
  return null;
}

/** Runs long enough to be a piece of a key rather than a word: sixteen characters or more. */
function longRuns(runs: string[]): string[] {
  return runs.filter((r) => r.length >= 16);
}

/** A piece of hex as people write it in a list: "0c", "0x0c", "x0c". */
function hexPiece(run: string): string | null {
  const body = run.replace(/^0?x/i, "");
  return body.length > 0 && HEX_RE.test(body) ? body : null;
}

/**
 * Looks for a secret that was broken into pieces: wrapped across lines, or
 * grouped with spaces, dots, colons, commas or dashes.
 *
 * Neighbouring runs are joined and tested. A joined WIF, extended private key
 * or BIP-38 key must pass its checksum, so ordinary text cannot trigger it by
 * chance. Joined hex counts when the pieces, of any size, add up to a private
 * key's length, contain at least six of the letters a to f between them and
 * use at least twelve of the sixteen hex digits. A random key has about
 * twenty-four letters and uses fifteen or sixteen digits; a list of numbers
 * has no letters, and a list of room or part codes uses few digits.
 *
 * In free text the pieces must add up to exactly 64 characters. In an address
 * field, where no list of hex belongs, 63 to 65 are enough, which allows for
 * one mistyped character.
 */
function scanJoined(runs: string[], addressField: boolean): SecretHit | null {
  const shortest = addressField ? 63 : 64;
  const longest = addressField ? 65 : 64;
  let ambiguous: SecretHit | null = null;
  for (let i = 0; i < runs.length; i++) {
    const first = runs[i];
    const base58 = BASE58_RE.test(first);

    // Base58 pieces that together make a checksum-valid WIF.
    if (base58 && /^[5KL9c]/.test(first)) {
      let joined = first;
      for (let j = i + 1; j < runs.length && joined.length < 52; j++) {
        if (!BASE58_RE.test(runs[j])) break;
        joined += runs[j];
        if ((joined.length === 51 || joined.length === 52) && isValidWif(joined)) return hit("secret_private_key");
      }
    }

    // Pieces, down to one character each, that together make a checksum-valid
    // extended private key (about 111 characters).
    if (base58 && /^[xyzYZtuvUV]/.test(first)) {
      let joined = first;
      for (let j = i + 1; j < runs.length && joined.length < 112; j++) {
        if (!BASE58_RE.test(runs[j])) break;
        joined += runs[j];
        if (joined.length >= 4 && !/^[xyzYZtuvUV]prv/.test(joined)) break;
        if (joined.length >= 110 && joined.length <= 112 && isValidXprv(joined)) return hit("secret_extended_private_key");
      }
    }

    // Pieces that together make a checksum-valid BIP-38 key (58 characters).
    if (base58 && /^6/.test(first)) {
      let joined = first;
      for (let j = i + 1; j < runs.length && joined.length < 58; j++) {
        if (!BASE58_RE.test(runs[j])) break;
        joined += runs[j];
        if (joined.length === 58 && isValidBip38(joined)) return hit("secret_private_key");
      }
    }

    // Hex pieces that together are as long as a private key.
    const head = ambiguous ? null : hexPiece(first);
    if (head && head.length < 63) {
      let joined = head.toLowerCase();
      for (let j = i + 1; j < runs.length && joined.length < longest; j++) {
        const piece = hexPiece(runs[j]);
        if (!piece) break;
        joined += piece.toLowerCase();
        if (joined.length < shortest || joined.length > longest) continue;
        const letters = (joined.match(/[a-f]/g) ?? []).length;
        if (letters >= 6 && new Set(joined).size >= 12) {
          ambiguous = hit("ambiguous_hex");
          break;
        }
      }
    }
  }
  return ambiguous;
}

/**
 * True when the text holds an extended public key (xpub, ypub, zpub and so
 * on), whole or split into pieces. An xpub is not a secret in the sense the
 * rest of this file means, but it reveals every public key of a wallet, so
 * callers that forward text to other people refuse it as well.
 */
export function containsExtendedPublicKey(text: string): boolean {
  for (const variant of scanVariants(text)) {
    const all = Array.from(variant.matchAll(/[A-Za-z0-9]+/g), (m) => m[0]);
    if (xpubIn(all) || xpubIn(longRuns(all))) return true;
  }
  return false;
}

function xpubIn(runs: string[]): boolean {
  for (let i = 0; i < runs.length; i++) {
    const first = runs[i];
    if (/[A-Za-z]pub[1-9A-HJ-NP-Za-km-z]{90,}/.test(first)) return true;
    if (!BASE58_RE.test(first) || !/^[xyzYZtuvUV]/.test(first)) continue;
    let joined = first;
    for (let j = i + 1; j < runs.length && joined.length < 112; j++) {
      if (!BASE58_RE.test(runs[j])) break;
      joined += runs[j];
      if (joined.length >= 4 && !/^[xyzYZtuvUV]pub/.test(joined)) break;
      if (joined.length >= 110 && joined.length <= 112 && isValidXpub(joined)) return true;
    }
  }
  return false;
}

/**
 * Line numbers and list labels in front of the pieces of a secret ("1. ...",
 * "2) ...", "Line 3: ...", "a) ...", or a bare number at the start of each
 * line as `cat -n` prints) would otherwise sit between the pieces and stop
 * them joining. Returns the text as it is, followed by copies with such labels
 * removed where it has any.
 */
const LIST_LABEL_RE = /(^|[\s,;([{])(?:\(?\d{1,3}[.):\]]|(?:line|part|row|no|nr)\s*[.#:]?\s*\d{1,3}\s*[.):\-]?|#\s*\d{1,3}\s*[.):\-]?)(?=\s)/giu;
const LINE_NUMBER_RE = /^[ \t]*(?:\d{1,3}(?:[.):\]\-][ \t]*|[ \t]+)|[A-Za-z][.):][ \t]*)/gmu;
function withoutListLabels(text: string): string[] {
  const out = [text];
  for (const stripped of [text.replace(LIST_LABEL_RE, "$1"), text.replace(LINE_NUMBER_RE, "")]) {
    if (!out.includes(stripped)) out.push(stripped);
  }
  return out;
}

/**
 * The forms of a text that the key scan reads. Full-width letters and digits
 * become ordinary ones and invisible characters (zero-width spaces, soft
 * hyphens) are removed, so neither can break a secret into pieces the scan
 * would miss. A second form drops accents and other combining marks, so a
 * mark placed between two characters of a key does not split it. Each form is
 * read with and without list labels.
 */
function scanVariants(text: string): string[] {
  const clean = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  const variants = withoutListLabels(clean);
  const unmarked = clean.normalize("NFD").replace(/[\p{M}\uFE00-\uFE0F]/gu, "");
  if (unmarked !== clean.normalize("NFD")) {
    for (const v of withoutListLabels(unmarked)) if (!variants.includes(v)) variants.push(v);
  }
  return variants;
}

const LETTERS_RE = /^[\p{L}\p{M}]+$/u;
const DIGITS_RE = /^\p{N}+$/u;
/** Han, kana and hangul: scripts that never appear in an address. */
const EAST_ASIAN_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{M}]+$/u;
const HAN_RE = /^\p{Script=Han}+$/u;
/** BIP-39 phrase lengths, plus the 20 and 33 words of a SLIP-39 share. */
const PHRASE_LENGTHS = new Set([12, 15, 18, 21, 24, 20, 33]);
const BIP39_LENGTHS = [12, 15, 18, 21, 24] as const;
const BIP39_LENGTH_SET = new Set<number>(BIP39_LENGTHS);

interface WordList {
  /** Position of each word, compared as BIP-39 compares them: NFKD, lower case. */
  index: Map<string, number>;
  /**
   * First four letters to position, for lists where four letters identify a
   * word (English). People abbreviate phrases this way on metal backups.
   */
  prefix: Map<string, number> | null;
  english: boolean;
  /** Every word is one character (the two Chinese lists). */
  singleCharacter: boolean;
}

const prepared = new WeakMap<readonly string[], WordList>();
function wordList(list: readonly string[]): WordList {
  let found = prepared.get(list);
  if (!found) {
    const index = new Map<string, number>();
    list.forEach((w, i) => index.set(w.normalize("NFKD").toLowerCase(), i));
    const english = list === ENGLISH_WORDS;
    let prefix: Map<string, number> | null = null;
    if (english) {
      prefix = new Map();
      for (const [w, i] of index) if (w.length > 4) prefix.set(w.slice(0, 4), i);
    }
    const singleCharacter = list.every((w) => [...w.normalize("NFKD")].length === 1);
    found = { index, prefix, english, singleCharacter };
    prepared.set(list, found);
  }
  return found;
}
const ENGLISH = wordList(ENGLISH_WORDS);

/**
 * Words of the text in order, lower-cased, with list numbering removed.
 * Splitting on everything that is not a letter, mark or digit means quotes,
 * hyphens, pipes, full stops and brackets all act as separators.
 */
function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((t) => t.length > 0 && !DIGITS_RE.test(t));
}

/** "word 3:", "No. 4", "#5": labels written in front of each word of a phrase. */
const WORD_LABEL_RE = /(?:\b(?:word|no|nr|number|n)\s*[.#:°]?\s*|#\s*)\d{1,2}(?!\d)\s*[:.)\-]?|\b\d{1,2}(?:st|nd|rd|th)\b/giu;

/**
 * The letter sequences of the text, in order: labels dropped, CamelCase
 * split, digits and punctuation treated as separators. "1legal", "legal1",
 * "word1: legal" and "LegalWinner" all yield "legal".
 */
function letterRuns(text: string): string[] {
  return (
    text
      .replace(WORD_LABEL_RE, " ")
      .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
      .normalize("NFKD")
      .toLowerCase()
      .match(/[\p{L}\p{M}]+/gu) ?? []
  );
}

/** BIP-39: the last bits of a phrase are a checksum of the rest. One random phrase in 16 (12 words) to 256 (24 words) passes. */
function checksumOk(indices: number[]): boolean {
  const total = indices.length * 11;
  const checksumBits = total / 33;
  const entropyBytes = (total - checksumBits) / 8;
  const data = new Uint8Array(Math.ceil(total / 8));
  let bit = 0;
  for (const v of indices) {
    for (let b = 10; b >= 0; b--, bit++) {
      if ((v >> b) & 1) data[bit >> 3] |= 0x80 >> (bit & 7);
    }
  }
  const hash = sha256Bytes(data.subarray(0, entropyBytes));
  return data[entropyBytes] >> (8 - checksumBits) === hash[0] >> (8 - checksumBits);
}

const SEED_VERSION = encoder.encode("Seed version");
/** Electrum's own seeds use the English list without the BIP-39 checksum; they are marked by a hash prefix instead. */
function electrumOk(phrase: string[]): boolean {
  const tag = bytesToHex(hmac(sha512, SEED_VERSION, encoder.encode(phrase.join(" "))));
  return tag.startsWith("01") || tag.startsWith("100") || tag.startsWith("101") || tag.startsWith("102");
}

/** True when `token`, all lower case, is twelve or more English list words run together. */
function isGluedPhrase(token: string): boolean {
  const n = token.length;
  if (n < 36) return false;
  // most[i]: the largest number of list words that exactly cover the first i letters, or -1.
  const most = new Int16Array(n + 1).fill(-1);
  most[0] = 0;
  for (let i = 0; i < n; i++) {
    if (most[i] < 0) continue;
    for (let len = 3; len <= 8 && i + len <= n; len++) {
      if (ENGLISH.index.has(token.slice(i, i + len)) && most[i] + 1 > most[i + len]) most[i + len] = most[i] + 1;
    }
  }
  return most[n] >= 12;
}

/**
 * A word repeated between the words of a phrase ("legal (ok) winner (ok)...")
 * keeps them from standing in a row. When one word that is on no list occurs
 * eleven times or more, returns the runs without it; otherwise null.
 */
function withoutFiller(runs: string[], lists: WordList[]): string[] | null {
  const counts = new Map<string, number>();
  let filler = "";
  let most = 0;
  for (const t of runs) {
    if (lists.some((l) => l.index.has(t))) continue;
    const n = (counts.get(t) ?? 0) + 1;
    counts.set(t, n);
    if (n > most) {
      most = n;
      filler = t;
    }
  }
  return most >= 11 ? runs.filter((t) => t !== filler) : null;
}

/**
 * Chinese phrases in free text. The Chinese lists hold the 2,048 commonest
 * characters, so in ordinary writing nearly every character is on them, and
 * of any twelve in a row one set in sixteen passes the checksum by chance.
 * Sliding a window along the text would therefore refuse ordinary messages.
 * Instead a phrase must stand apart, in one of the ways people write one:
 *
 * - unbroken: a run of characters exactly a phrase long ("...：辈收瑞紫函弹风瓦塔系框容");
 * - in equal groups: neighbouring runs of the same size, one character each
 *   as wallets print them or four at a time, that together are exactly a
 *   phrase long.
 *
 * Either way every character must be on the list and the phrase must pass
 * the BIP-39 checksum.
 */
function chinesePhraseIn(runs: string[], list: WordList): boolean {
  const split = runs.map((r) => [...r]);
  const valid = (characters: string[]): boolean => {
    if (!BIP39_LENGTH_SET.has(characters.length)) return false;
    const indices = characters.map((c) => list.index.get(c) ?? -1);
    return indices.every((v) => v >= 0) && checksumOk(indices);
  };
  for (let i = 0; i < split.length; ) {
    if (valid(split[i])) return true;
    // The stretch of neighbouring runs that have the same number of characters, all of them listed.
    const size = split[i].length;
    const listed = (r: string[]) => r.length === size && r.every((c) => list.index.has(c));
    let j = i;
    while (j < split.length && listed(split[j])) j++;
    if (j > i + 1 && valid(split.slice(i, j).flat())) return true;
    i = Math.max(j, i + 1);
  }
  return false;
}

/** True when `runs` hold a seed phrase from one of the lists. */
function phraseIn(runs: string[], addressField: boolean, lists: WordList[]): boolean {
  for (const list of lists) {
    // Position of each run on this list, or -1. `strict` takes whole words only;
    // `loose` also takes four-letter abbreviations.
    const strict = runs.map((t) => list.index.get(t) ?? -1);
    const loose = list.prefix ? runs.map((t, i) => (strict[i] >= 0 ? strict[i] : t.length === 4 ? (list.prefix?.get(t) ?? -1) : -1)) : strict;

    if (list.singleCharacter && !addressField) {
      if (chinesePhraseIn(runs, list)) return true;
      continue;
    }

    // The text is nothing but a phrase, allowing one misspelt word.
    if (BIP39_LENGTH_SET.has(runs.length) || runs.length === 13) {
      const onList = strict.filter((v) => v >= 0).length;
      if (onList >= runs.length - 1) return true;
    }

    let strictRun = 0;
    for (let i = 0; i < runs.length; i++) {
      strictRun = strict[i] >= 0 ? strictRun + 1 : 0;
      // Nothing but addresses belongs in an address field, so twelve list words in a row are a phrase.
      if (addressField && strictRun >= 12) return true;
      // Electrum's own seeds: twelve English words whose hash carries its version mark.
      if (list.english && strictRun >= 12 && electrumOk(runs.slice(i - 11, i + 1))) return true;
    }

    // A window of phrase length that passes the BIP-39 checksum.
    let looseRun = 0;
    for (let i = 0; i < runs.length; i++) {
      looseRun = loose[i] >= 0 ? looseRun + 1 : 0;
      for (const n of BIP39_LENGTHS) {
        if (looseRun < n) break;
        if (checksumOk(loose.slice(i - n + 1, i + 1))) return true;
      }
    }
  }
  return false;
}

/**
 * Ways to read `token`, all lower case, as English list words run together
 * into a phrase of BIP-39 length. Returns the words of each reading, up to a
 * small number of readings: where one word ends and the next begins is not
 * always unique ("the" + "me" or "theme").
 */
function gluedReadings(token: string): string[][] {
  const n = token.length;
  if (n < 36 || n > 24 * 8) return [];
  // reachable[i]: the rest of the token from i can be covered by list words.
  const reachable = new Uint8Array(n + 1);
  reachable[n] = 1;
  for (let i = n - 3; i >= 0; i--) {
    for (let len = 3; len <= 8 && i + len <= n; len++) {
      if (reachable[i + len] && ENGLISH.index.has(token.slice(i, i + len))) {
        reachable[i] = 1;
        break;
      }
    }
  }
  if (!reachable[0]) return [];
  const readings: string[][] = [];
  let steps = 0;
  const walk = (i: number, sofar: string[]): void => {
    if (readings.length >= 64 || (steps += 1) > 20_000 || sofar.length > 24) return;
    if (i === n) {
      if (BIP39_LENGTH_SET.has(sofar.length)) readings.push([...sofar]);
      return;
    }
    for (let len = 3; len <= 8 && i + len <= n; len++) {
      const word = token.slice(i, i + len);
      if (!reachable[i + len] || !ENGLISH.index.has(word)) continue;
      sofar.push(word);
      walk(i + len, sofar);
      sofar.pop();
    }
  };
  walk(0, []);
  return readings;
}

/** True when `token` is an English phrase run together that passes the BIP-39 checksum or Electrum's seed check. */
function isGluedValidPhrase(token: string): boolean {
  return gluedReadings(token).some(
    (reading) =>
      checksumOk(reading.map((w) => ENGLISH.index.get(w) as number)) || (reading.length === 12 && electrumOk(reading)),
  );
}

function looksLikeSeed(text: string, addressField: boolean, lists: WordList[]): boolean {
  const runs = letterRuns(text);
  if (phraseIn(runs, addressField, lists)) return true;
  const bare = withoutFiller(runs, lists);
  if (bare && phraseIn(bare, addressField, lists)) return true;

  // English words run together in lower case with no separator, checked like any other phrase.
  if (runs.some(isGluedValidPhrase)) return true;

  if (!addressField) return false;

  // From here on: an address field, where prose does not belong.
  const w = words(text);
  if (w.length === 0) return false;
  const letters = w.map((t) => LETTERS_RE.test(t));

  // Twelve consecutive words of which at least eleven are on one list: a phrase with one mistyped word.
  if (w.length >= 12) {
    for (const list of lists) {
      let lettersInWindow = 0;
      let onList = 0;
      for (let i = 0; i < w.length; i++) {
        lettersInWindow += letters[i] ? 1 : 0;
        onList += list.index.has(w[i]) ? 1 : 0;
        if (i >= 12) {
          lettersInWindow -= letters[i - 12] ? 1 : 0;
          onList -= list.index.has(w[i - 12]) ? 1 : 0;
        }
        if (i >= 11 && lettersInWindow === 12 && onList >= 11) return true;
      }
    }
  }

  const eastAsian = w.map((t) => EAST_ASIAN_RE.test(t));
  // Twelve or more consecutive words in Chinese, Japanese or Korean script.
  let run = 0;
  for (let i = 0; i < w.length; i++) {
    run = eastAsian[i] ? run + 1 : 0;
    if (run >= 12) return true;
  }
  // A Chinese phrase written without spaces: one word of exactly phrase length.
  if (w.some((t) => HAN_RE.test(t) && BIP39_LENGTH_SET.has([...t].length))) return true;

  // The whole entry is a phrase-length list of plain words and nothing else.
  if (PHRASE_LENGTHS.has(w.length) && letters.every(Boolean)) {
    const plausible = w.every((t, i) => eastAsian[i] || (t.length >= 3 && t.length <= 12));
    if (plausible) return true;
  }

  // English words run together with no separator at all.
  return runs.some(isGluedPhrase);
}

/** True when the text contains what looks like a seed phrase, judged as the contents of an address field. */
export function looksLikeSeedPhrase(text: string): boolean {
  return looksLikeSeed(text.normalize("NFKC").replace(/\p{Cf}/gu, ""), true, [ENGLISH]);
}

/**
 * Returns the first secret-shaped thing found in `text`, or null.
 * Definite secrets are reported ahead of ambiguous hex.
 */
export function findSecret(text: string, opts: SecretScanOptions = {}): SecretHit | null {
  if (!text) return null;
  const clean = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  const variants = scanVariants(text);

  let ambiguous: SecretHit | null = null;
  for (const variant of variants) {
    const runs = Array.from(variant.matchAll(/[A-Za-z0-9]+/g), (m) => m[0]);
    for (const run of runs) {
      const found = scanRun(run, opts.addressField ?? false);
      if (!found) continue;
      if (found.code !== "ambiguous_hex") return found;
      ambiguous ??= found;
    }
    const joined = scanJoined(runs, opts.addressField ?? false);
    if (joined && joined.code !== "ambiguous_hex") return joined;
    ambiguous ??= joined;
    // The pieces of a key with ordinary words between them ("part one: ... part two: ...",
    // or one half in the name field and the other in the message): the long runs on their own.
    const long = longRuns(runs);
    if (long.length !== runs.length) {
      const apart = scanJoined(long, opts.addressField ?? false);
      if (apart && apart.code !== "ambiguous_hex") return apart;
      ambiguous ??= apart;
    }
  }

  const lists = [ENGLISH, ...(opts.wordlists ?? []).map(wordList)];
  if (looksLikeSeed(clean, opts.addressField ?? false, lists)) return hit("secret_seed_phrase");
  return ambiguous;
}
