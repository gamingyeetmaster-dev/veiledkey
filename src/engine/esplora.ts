/**
 * Client for Esplora-compatible block explorer APIs (mempool.space,
 * blockstream.info and self-hosted instances).
 *
 * Every response is validated before use. Transient failures are retried with
 * exponential backoff; HTTP 429 honours Retry-After.
 */
import type { IndexerTx } from "./evidence.ts";
import type { ChainTip, FeeRates, ParsedTarget, ScriptStats, TxoStats } from "./types.ts";

export interface EsploraSource {
  name: string;
  baseUrl: string;
}

export const MEMPOOL_SPACE: EsploraSource = {
  name: "mempool.space",
  baseUrl: "https://mempool.space/api",
};

export const BLOCKSTREAM: EsploraSource = {
  name: "blockstream.info",
  baseUrl: "https://blockstream.info/api",
};

export type EsploraErrorKind =
  | "network"
  | "timeout"
  | "rate_limited"
  | "http"
  | "invalid_response"
  | "aborted";

export class EsploraError extends Error {
  kind: EsploraErrorKind;
  status?: number;
  constructor(kind: EsploraErrorKind, message: string, status?: number) {
    super(message);
    this.name = "EsploraError";
    this.kind = kind;
    this.status = status;
  }
}

export interface ClientOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** Additional attempts after the first. */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

/** 21 million BTC in satoshis: no balance can exceed this. */
const MAX_MONEY = 2_100_000_000_000_000n;

function isCount(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

/** Accepts a safe integer, or a string of digits (how large totals are preserved), as a bigint. */
function toSats(v: unknown): bigint | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null;
  if (typeof v === "string" && /^\d{1,30}$/.test(v)) return BigInt(v);
  if (typeof v === "bigint") return v >= 0n ? v : null;
  return null;
}

function validateTxo(raw: unknown, where: string): TxoStats {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new EsploraError("invalid_response", `${where}: missing stats`);
  for (const k of ["funded_txo_count", "spent_txo_count", "tx_count"] as const) {
    if (!isCount(o[k])) {
      throw new EsploraError("invalid_response", `${where}: field ${k} is not a non-negative integer`);
    }
  }
  const funded = toSats(o.funded_txo_sum);
  const spent = toSats(o.spent_txo_sum);
  if (funded === null || spent === null) {
    throw new EsploraError("invalid_response", `${where}: satoshi totals are not exact non-negative integers`);
  }
  const stats: TxoStats = {
    funded_txo_count: o.funded_txo_count as number,
    funded_txo_sum: funded,
    spent_txo_count: o.spent_txo_count as number,
    spent_txo_sum: spent,
    tx_count: o.tx_count as number,
  };
  // No outputs means no value. (The reverse does not hold: an output can carry zero satoshis.)
  if ((stats.funded_txo_count === 0 && funded !== 0n) || (stats.spent_txo_count === 0 && spent !== 0n)) {
    throw new EsploraError("invalid_response", `${where}: a satoshi total is non-zero with no outputs counted`);
  }
  // Unconfirmed spends may consume confirmed outputs, so this only holds for confirmed stats.
  if (where === "chain_stats") {
    if (stats.spent_txo_count > stats.funded_txo_count || spent > funded) {
      throw new EsploraError("invalid_response", "chain_stats: spent exceeds funded");
    }
    if (funded - spent > MAX_MONEY) {
      throw new EsploraError("invalid_response", "chain_stats: balance exceeds the 21 million BTC supply");
    }
  }
  return stats;
}

export function validateStats(raw: unknown, target?: ParsedTarget): ScriptStats {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new EsploraError("invalid_response", "response is not an object");
  // The indexer names the address or script hash it is answering for. If that
  // is not the one that was asked about, the statistics belong to something else.
  if (target) {
    if (typeof o.address === "string" && target.inputKind === "address") {
      if (o.address.toLowerCase() !== target.display.toLowerCase()) {
        throw new EsploraError("invalid_response", "response is for a different address");
      }
    }
    if (typeof o.scripthash === "string" && o.scripthash.toLowerCase() !== target.scriptHash) {
      throw new EsploraError("invalid_response", "response is for a different script");
    }
  }
  const chain = validateTxo(o.chain_stats, "chain_stats");
  const mempool = validateTxo(o.mempool_stats, "mempool_stats");
  const net = chain.funded_txo_sum - chain.spent_txo_sum + mempool.funded_txo_sum - mempool.spent_txo_sum;
  if (net > MAX_MONEY || net < -MAX_MONEY) {
    throw new EsploraError("invalid_response", "balance is out of range");
  }
  return { chain, mempool };
}

/**
 * Parses an address-statistics body without losing precision. Cumulative
 * satoshi totals on busy addresses exceed 2^53, which JSON.parse would round,
 * so those two fields are quoted in the raw text first and read as bigint.
 */
export function parseStatsBody(text: string): unknown {
  // Only a well-formed JSON integer is quoted. Anything else (a leading zero,
  // a fraction, an exponent) is left as it is and fails validation.
  const quoted = text.replace(
    /"(funded_txo_sum|spent_txo_sum)"\s*:\s*(0|[1-9]\d*)(?=\s*[,}])/g,
    '"$1":"$2"',
  );
  return JSON.parse(quoted);
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class EsploraClient {
  readonly source: EsploraSource;
  private fetchFn: typeof fetch;
  private timeoutMs: number;
  private retries: number;
  private sleep: (ms: number) => Promise<void>;
  private signal?: AbortSignal;

  constructor(source: EsploraSource, opts: ClientOptions = {}) {
    this.source = source;
    this.fetchFn = opts.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.timeoutMs = opts.timeoutMs ?? 15000;
    this.retries = opts.retries ?? 3;
    this.sleep = opts.sleep ?? defaultSleep;
    this.signal = opts.signal;
  }

  private cancelled(): EsploraError {
    return new EsploraError("aborted", "cancelled");
  }

  /** Waits between attempts, and stops waiting the moment the run is cancelled. */
  private async pause(ms: number): Promise<void> {
    const signal = this.signal;
    if (!signal) return this.sleep(ms);
    if (signal.aborted) throw this.cancelled();
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(this.cancelled());
      signal.addEventListener("abort", onAbort, { once: true });
      this.sleep(ms).then(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        },
        (e) => {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        },
      );
    });
  }

  /**
   * Fetches a path and returns the response body as text. The body is read
   * while the timeout and the cancel signal are still armed, so a server that
   * sends headers and then stalls cannot hang the run.
   */
  private async request(path: string): Promise<string> {
    let lastError: EsploraError | null = null;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (this.signal?.aborted) throw this.cancelled();
      let wait = 800 * 2 ** attempt;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onAbort = () => controller.abort();
      this.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const res = await this.fetchFn(this.source.baseUrl + path, {
          signal: controller.signal,
          headers: { accept: "application/json, text/plain" },
          // Addresses must never leak through a Referer header.
          referrerPolicy: "no-referrer",
          credentials: "omit",
          cache: "no-store",
        });
        if (res.ok) return await res.text();
        if (res.status === 429) {
          const ra = Number(res.headers.get("retry-after"));
          lastError = new EsploraError("rate_limited", `${this.source.name} is rate-limiting requests`, 429);
          wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 1500 * 2 ** attempt;
        } else if (res.status >= 500) {
          lastError = new EsploraError("http", `${this.source.name} returned HTTP ${res.status}`, res.status);
        } else {
          // A client error will not change on a second attempt.
          throw new EsploraError("http", `${this.source.name} returned HTTP ${res.status}`, res.status);
        }
      } catch (e) {
        if (e instanceof EsploraError) throw e;
        if (this.signal?.aborted) throw this.cancelled();
        const timedOut = controller.signal.aborted;
        lastError = new EsploraError(
          timedOut ? "timeout" : "network",
          timedOut ? `${this.source.name} did not respond in time` : `Could not reach ${this.source.name}`,
        );
      } finally {
        clearTimeout(timer);
        this.signal?.removeEventListener("abort", onAbort);
      }
      if (attempt >= this.retries) throw lastError;
      await this.pause(wait);
    }
    throw lastError ?? new EsploraError("network", `Could not reach ${this.source.name}`);
  }

  private async json(path: string): Promise<unknown> {
    const text = await this.request(path);
    try {
      return JSON.parse(text);
    } catch {
      throw new EsploraError("invalid_response", `${this.source.name} returned unreadable data`);
    }
  }

  private scriptPath(target: ParsedTarget): string {
    // Addresses use the documented address endpoint; bare public keys have no
    // address, so they are looked up by the SHA-256 of their locking script.
    return target.inputKind === "address"
      ? `/address/${encodeURIComponent(target.display)}`
      : `/scripthash/${target.scriptHash}`;
  }

  async getStats(target: ParsedTarget): Promise<ScriptStats> {
    const text = await this.request(this.scriptPath(target));
    let raw: unknown;
    try {
      raw = parseStatsBody(text);
    } catch {
      throw new EsploraError("invalid_response", `${this.source.name} returned unreadable data`);
    }
    return validateStats(raw, target);
  }

  /** One page of transactions touching the script, newest first. */
  async getTxs(target: ParsedTarget, afterTxid?: string): Promise<IndexerTx[]> {
    if (afterTxid !== undefined && !/^[0-9a-f]{64}$/.test(afterTxid)) {
      throw new EsploraError("invalid_response", "transaction ID in the paging cursor is malformed");
    }
    const suffix = afterTxid ? `/txs/chain/${afterTxid}` : "/txs";
    const raw = await this.json(this.scriptPath(target) + suffix);
    if (!Array.isArray(raw)) throw new EsploraError("invalid_response", "transaction list is not an array");
    return raw as IndexerTx[];
  }

  async getTip(): Promise<ChainTip> {
    const [h, hash] = await Promise.all([this.request("/blocks/tip/height"), this.request("/blocks/tip/hash")]);
    const heightText = h.trim();
    const tipHash = hash.trim();
    // Plain decimal digits only: Number() would also accept "", "0x1f" and "1e3".
    if (!/^\d{1,9}$/.test(heightText) || !/^[0-9a-f]{64}$/.test(tipHash)) {
      throw new EsploraError("invalid_response", "chain tip is malformed");
    }
    return { height: Number(heightText), hash: tipHash };
  }

  async getFeeRates(): Promise<FeeRates> {
    const sane = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 100000;
    // mempool.space publishes ready-made recommendations; plain Esplora
    // instances publish estimates keyed by confirmation target instead.
    try {
      const r = (await this.json("/v1/fees/recommended")) as Record<string, unknown> | null;
      if (r && sane(r.fastestFee) && sane(r.hourFee) && sane(r.economyFee)) {
        return { fastest: r.fastestFee, hour: r.hourFee, economy: r.economyFee, source: this.source.name };
      }
    } catch (e) {
      if (e instanceof EsploraError && e.kind === "aborted") throw e;
    }
    const r = (await this.json("/fee-estimates")) as Record<string, unknown> | null;
    const fastest = r?.["1"] ?? r?.["2"];
    const hour = r?.["6"];
    const economy = r?.["144"];
    if (!sane(fastest) || !sane(hour) || !sane(economy)) {
      throw new EsploraError("invalid_response", "fee estimates are malformed");
    }
    return { fastest, hour, economy, source: this.source.name };
  }
}

/** Runs `fn` over `items` with at most `limit` in flight, preserving order. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  // A limit that is not a positive number (NaN from a mistyped option) falls back to one at a time.
  const width = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 1;
  const workers = Array.from({ length: Math.max(1, Math.min(width, items.length)) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
