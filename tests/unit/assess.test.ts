import { describe, expect, it } from "vitest";
import { assessTargets, parseBatch, TooManyTargetsError } from "../../src/engine/assess.ts";
import { EsploraClient, EsploraError, mapLimit, parseStatsBody, validateStats } from "../../src/engine/esplora.ts";
import { classify } from "../../src/engine/classify.ts";
import { buildCsvReport, buildJsonReport, formatBtc, formatPercent } from "../../src/engine/report.ts";

type RawStats = { funded_txo_count: number; funded_txo_sum: number; spent_txo_count: number; spent_txo_sum: number; tx_count: number };
const GENESIS_KEY =
  "04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f";
const GENESIS_KEY_SCRIPTHASH = "3318537dfb3135df9f3d950dbdf8a7ae68dd7c7dfef61ed17963ff80f3850474";
const GENESIS_ADDR = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const P2WPKH = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const P2TR = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0";

const zero: RawStats = { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 };
const body = (chain: Partial<RawStats> = {}, mempool: Partial<RawStats> = {}) => ({
  chain_stats: { ...zero, ...chain },
  mempool_stats: { ...zero, ...mempool },
});

type Route = (url: string) => { status?: number; json?: unknown; text?: string; headers?: Record<string, string> } | undefined;

interface Recorder {
  fetchFn: typeof fetch;
  calls: { url: string; init?: RequestInit }[];
}

function fakeFetch(route: Route): Recorder {
  const calls: Recorder["calls"] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const r = route(url);
    if (!r) return new Response("not found", { status: 404 });
    const payload = r.text ?? JSON.stringify(r.json ?? {});
    return new Response(payload, { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const noSleep = async () => {};
const tipRoutes = (url: string) =>
  url.endsWith("/blocks/tip/height")
    ? { text: "900000" }
    : url.endsWith("/blocks/tip/hash")
      ? { text: "0".repeat(64) }
      : url.endsWith("/v1/fees/recommended")
        ? { json: { fastestFee: 10, halfHourFee: 6, hourFee: 4, economyFee: 1, minimumFee: 1 } }
        : undefined;

function client(name: string, route: Route) {
  const rec = fakeFetch((u) => tipRoutes(u) ?? route(u));
  const c = new EsploraClient({ name, baseUrl: `https://${name}/api` }, { fetchFn: rec.fetchFn, sleep: noSleep, retries: 2 });
  return { c, calls: rec.calls };
}

const fixedNow = () => new Date("2026-12-05T00:00:00.000Z");

describe("response validation", () => {
  it("accepts a well-formed response", () => {
    expect(validateStats(body({ funded_txo_count: 1, funded_txo_sum: 5 })).chain.funded_txo_sum).toBe(5n);
  });

  it("keeps cumulative totals above 2^53 exact (recorded mainnet response)", () => {
    // Recorded from mempool.space for a busy exchange address. JSON.parse alone would round these.
    const text =
      '{"address":"1Kr6QSydW9bFQG1mXiPNNu6WpJGmUa9i1g","chain_stats":{"funded_txo_count":480327,"funded_txo_sum":18182177123891865,"spent_txo_count":480322,"spent_txo_sum":18181987998763260,"tx_count":494229},"mempool_stats":{"funded_txo_count":3,"funded_txo_sum":135586322815,"spent_txo_count":4,"spent_txo_sum":135771398549,"tx_count":3}}';
    const s = validateStats(parseStatsBody(text));
    expect(s.chain.funded_txo_sum).toBe(18182177123891865n);
    expect(s.chain.spent_txo_sum).toBe(18181987998763260n);
    const f = classify(parseBatch("1Kr6QSydW9bFQG1mXiPNNu6WpJGmUa9i1g").targets[0], s, "test");
    expect(f.confirmedSats).toBe(189_125_128_605);
    expect(f.pendingSats).toBe(-185_075_734);
    expect(f.balanceSats).toBe(188_940_052_871);
    // 480,327 - 480,322 confirmed, plus 3 unconfirmed deposits, minus 4 unconfirmed spends.
    expect(f.utxoCount).toBe(4);
    expect(f.exposure).toBe("exposed_spent");
  });

  it("rejects a balance larger than the bitcoin supply", () => {
    const text = '{"chain_stats":{"funded_txo_count":1,"funded_txo_sum":2100000000000001,"spent_txo_count":0,"spent_txo_sum":0,"tx_count":1},"mempool_stats":{"funded_txo_count":0,"funded_txo_sum":0,"spent_txo_count":0,"spent_txo_sum":0,"tx_count":0}}';
    expect(() => validateStats(parseStatsBody(text))).toThrow(EsploraError);
  });
  it.each([
    ["null", null],
    ["missing mempool_stats", { chain_stats: zero }],
    ["negative count", body({ funded_txo_count: -1 })],
    ["fractional sum", body({ funded_txo_sum: 1.5 })],
    ["string field", { chain_stats: { ...zero, tx_count: "3" }, mempool_stats: zero }],
    ["unsafe integer as a number", body({ funded_txo_sum: 2 ** 60 })],
    ["spent exceeds funded", body({ funded_txo_count: 1, funded_txo_sum: 1, spent_txo_count: 2, spent_txo_sum: 5 })],
  ])("rejects %s", (_, raw) => {
    expect(() => validateStats(raw)).toThrow(EsploraError);
  });
});

describe("HTTP client behaviour", () => {
  it("never sends a referrer, cookies or cached responses, and uses the address endpoint", async () => {
    const { c, calls } = client("a.test", (u) => (u.includes("/address/") ? { json: body() } : undefined));
    const batch = parseBatch(GENESIS_ADDR);
    await c.getStats(batch.targets[0]);
    const call = calls[0];
    expect(call.url).toBe(`https://a.test/api/address/${GENESIS_ADDR}`);
    expect(call.init?.referrerPolicy).toBe("no-referrer");
    expect(call.init?.credentials).toBe("omit");
    expect(call.init?.cache).toBe("no-store");
  });

  it("looks up bare public keys by script hash", async () => {
    const { c, calls } = client("a.test", (u) => (u.includes("/scripthash/") ? { json: body() } : undefined));
    await c.getStats(parseBatch(GENESIS_KEY).targets[0]);
    expect(calls[0].url).toBe("https://a.test/api/scripthash/3318537dfb3135df9f3d950dbdf8a7ae68dd7c7dfef61ed17963ff80f3850474");
  });

  it("retries after HTTP 429 and then succeeds", async () => {
    let n = 0;
    const { c, calls } = client("a.test", () => (++n < 3 ? { status: 429, headers: { "retry-after": "1" } } : { json: body() }));
    const s = await c.getStats(parseBatch(P2WPKH).targets[0]);
    expect(s.chain.tx_count).toBe(0);
    expect(calls.length).toBe(3);
  });

  it("gives up with a rate-limit error after the retry budget", async () => {
    const { c, calls } = client("a.test", () => ({ status: 429 }));
    await expect(c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "rate_limited" });
    expect(calls.length).toBe(3);
  });

  it("retries server errors but not client errors", async () => {
    const five = client("a.test", () => ({ status: 503 }));
    await expect(five.c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "http", status: 503 });
    expect(five.calls.length).toBe(3);
    const four = client("a.test", () => ({ status: 400, text: "Invalid Bitcoin address" }));
    await expect(four.c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "http", status: 400 });
    expect(four.calls.length).toBe(1);
  });

  it("reports unreadable and malformed bodies as invalid responses", async () => {
    const html = client("a.test", () => ({ text: "<html>maintenance</html>" }));
    await expect(html.c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "invalid_response" });
    const wrong = client("a.test", () => ({ json: { chain_stats: {} } }));
    await expect(wrong.c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("reports network failures after retrying", async () => {
    let n = 0;
    const c = new EsploraClient(
      { name: "down.test", baseUrl: "https://down.test/api" },
      {
        fetchFn: (async () => {
          n++;
          throw new TypeError("fetch failed");
        }) as typeof fetch,
        sleep: noSleep,
        retries: 2,
      },
    );
    await expect(c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "network" });
    expect(n).toBe(3);
  });

  it("times out a hanging request", async () => {
    const c = new EsploraClient(
      { name: "slow.test", baseUrl: "https://slow.test/api" },
      {
        fetchFn: ((_: RequestInfo | URL, init?: RequestInit) =>
          new Promise((_, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          })) as typeof fetch,
        sleep: noSleep,
        retries: 0,
        timeoutMs: 20,
      },
    );
    await expect(c.getStats(parseBatch(P2WPKH).targets[0])).rejects.toMatchObject({ kind: "timeout" });
  });

  it("rejects a malformed chain tip", async () => {
    const rec = fakeFetch((u) => (u.endsWith("/height") ? { text: "abc" } : { text: "0".repeat(64) }));
    const c = new EsploraClient({ name: "a", baseUrl: "https://a/api" }, { fetchFn: rec.fetchFn, sleep: noSleep, retries: 0 });
    await expect(c.getTip()).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("mapLimit preserves order and respects the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return x * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBeLessThanOrEqual(3);
  });
});

describe("assessment", () => {
  it("parses a batch: unique targets, rejections and duplicates", () => {
    const b = parseBatch(`${GENESIS_ADDR}\n${P2WPKH.toUpperCase()}\n${P2WPKH}\nnot-an-address\n`);
    expect(b.targets.map((x) => x.display)).toEqual([GENESIS_ADDR, P2WPKH]);
    expect(b.rejected.map((r) => r.code)).toEqual(["bad_format"]);
    expect(b.duplicates).toBe(1);
  });

  it("links a never-spent address to a public key revealed elsewhere in the set (R7)", async () => {
    const { c } = client("a.test", (u) =>
      u.endsWith(`/scripthash/${GENESIS_KEY_SCRIPTHASH}`)
        ? { json: body({ funded_txo_count: 19, funded_txo_sum: 5_001_036_288, tx_count: 19 }) }
        : u.includes("/scripthash/")
          ? { json: body() }
          : u.includes(GENESIS_ADDR)
            ? { json: body({ funded_txo_count: 83634, funded_txo_sum: 5_773_110_488, tx_count: 67657 }) }
            : undefined,
    );
    const b = parseBatch(`${GENESIS_ADDR} ${GENESIS_KEY}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now: fixedNow });
    const addr = a.findings.find((f) => f.target.display === GENESIS_ADDR);
    expect(addr?.exposure).toBe("exposed_linked");
    expect(addr?.ruleId).toBe("R7");
    expect(addr?.exposedSats).toBe(5_773_110_488);
    expect(addr?.linked?.revealedBy).toBe(GENESIS_KEY);
    expect(addr?.linked?.relation).toBe("P2PKH, uncompressed key");
    expect(a.summary.exposedSats).toBe(5_773_110_488 + 5_001_036_288);
    expect(a.summary.exposedShare).toBe(1);
    expect(a.tip).toEqual({ height: 900000, hash: "0".repeat(64) });
    expect(a.generatedAt).toBe("2026-12-05T00:00:00.000Z");
  });

  it("without the key in the set, the same address is reported as not exposed", async () => {
    const { c } = client("a.test", () => ({ json: body({ funded_txo_count: 1, funded_txo_sum: 1000, tx_count: 1 }) }));
    const b = parseBatch(GENESIS_ADDR);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now: fixedNow });
    expect(a.findings[0].exposure).toBe("not_exposed");
    expect(a.summary.exposedShare).toBe(0);
  });

  it("summarises a mixed portfolio exactly", async () => {
    const { c } = client("a.test", (u) =>
      u.includes(P2TR)
        ? { json: body({ funded_txo_count: 1, funded_txo_sum: 300, tx_count: 1 }) }
        : u.includes(P2WPKH)
          ? { json: body({ funded_txo_count: 3, funded_txo_sum: 900, spent_txo_count: 1, spent_txo_sum: 200, tx_count: 4 }) }
          : u.includes(GENESIS_ADDR)
            ? { json: body({ funded_txo_count: 1, funded_txo_sum: 1000, tx_count: 1 }) }
            : u.endsWith("/txs")
              ? { json: [] }
              : undefined,
    );
    const b = parseBatch(`${P2TR} ${P2WPKH} ${GENESIS_ADDR}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now: fixedNow, evidencePages: 0 });
    expect(a.summary.totalSats).toBe(2000);
    expect(a.summary.exposedSats).toBe(1000);
    expect(a.summary.notExposedSats).toBe(1000);
    expect(a.summary.exposedShare).toBe(0.5);
    expect(a.summary.byClass.exposed_script).toEqual({ count: 1, sats: 300 });
    expect(a.summary.byClass.exposed_spent).toEqual({ count: 1, sats: 700 });
    expect(a.summary.byClass.not_exposed).toEqual({ count: 1, sats: 1000 });
    expect(a.remediation.lines.length).toBe(2);
    expect(a.remediation.rates?.economy).toBe(1);
  });

  it("explains missing evidence instead of inventing it", async () => {
    const { c } = client("a.test", (u) =>
      u.endsWith("/txs")
        ? { json: [] }
        : { json: body({ funded_txo_count: 2, funded_txo_sum: 900, spent_txo_count: 1, spent_txo_sum: 200, tx_count: 3 }) },
    );
    const b = parseBatch(P2WPKH);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now: fixedNow, evidencePages: 2 });
    expect(a.findings[0].exposure).toBe("exposed_spent");
    expect(a.findings[0].evidence).toBeUndefined();
    expect(a.findings[0].evidenceNote).toMatch(/rests on the indexer's count/);
  });

  it("fails over to the second indexer and says so", async () => {
    const primary = client("a.test", () => ({ status: 503 }));
    const secondary = client("b.test", () => ({ json: body({ funded_txo_count: 1, funded_txo_sum: 1000, tx_count: 1 }) }));
    const b = parseBatch(P2TR);
    const a = await assessTargets(b.targets, b.rejected, { primary: primary.c, secondary: secondary.c, now: fixedNow });
    expect(a.findings[0].source).toBe("b.test");
    expect(a.findings[0].crossCheck?.status).toBe("unavailable");
    expect(a.failed).toEqual([]);
  });

  it("lists an address as not assessed when every indexer fails, and excludes it from totals", async () => {
    const primary = client("a.test", (u) => (u.includes(P2TR) ? { status: 500 } : { json: body({ funded_txo_count: 1, funded_txo_sum: 700, tx_count: 1 }) }));
    const secondary = client("b.test", () => ({ status: 500 }));
    const b = parseBatch(`${P2TR} ${GENESIS_ADDR}`);
    const a = await assessTargets(b.targets, b.rejected, { primary: primary.c, secondary: secondary.c, now: fixedNow });
    expect(a.failed.map((f) => f.target.display)).toEqual([P2TR]);
    expect(a.summary.assessed).toBe(1);
    expect(a.summary.failed).toBe(1);
    expect(a.summary.totalSats).toBe(700);
  });

  it("cross-checks confirmed totals between indexers", async () => {
    const s = body({ funded_txo_count: 1, funded_txo_sum: 1000, tx_count: 1 });
    const primary = client("a.test", () => ({ json: s }));
    const same = client("b.test", () => ({ json: s }));
    const different = client("b.test", () => ({ json: body({ funded_txo_count: 2, funded_txo_sum: 1500, tx_count: 2 }) }));
    const b = parseBatch(P2TR);
    const ok = await assessTargets(b.targets, b.rejected, { primary: primary.c, secondary: same.c, crossCheck: true, now: fixedNow });
    expect(ok.findings[0].crossCheck).toEqual({ source: "b.test", status: "match" });
    const bad = await assessTargets(b.targets, b.rejected, { primary: primary.c, secondary: different.c, crossCheck: true, now: fixedNow });
    expect(bad.findings[0].crossCheck?.status).toBe("mismatch");
  });

  it("enforces the address limit before any network request", async () => {
    const { c, calls } = client("a.test", () => ({ json: body() }));
    const b = parseBatch(`${P2TR} ${GENESIS_ADDR} ${P2WPKH}`);
    await expect(assessTargets(b.targets, b.rejected, { primary: c, maxTargets: 2 })).rejects.toBeInstanceOf(TooManyTargetsError);
    expect(calls.length).toBe(0);
  });

  it("parses nothing and sends nothing when the text contains a private key", async () => {
    const wif = "5JuW2AMDYu4xVwRG9DZW18VbzQrGcd5RCgb99sS6ehJsNQXu5b9";
    const b = parseBatch(`${wif}\n${P2TR}\nxpubnotreal`);
    expect(b.secret?.code).toBe("secret_private_key");
    expect(b.targets).toEqual([]);
    expect(JSON.stringify(b)).not.toContain(wif);
  });

  it("never sends an unrecognised entry to the network or repeats it in the result", async () => {
    const { c, calls } = client("a.test", () => ({ json: body() }));
    const odd = "definitely-not-an-address-0123456789";
    const b = parseBatch(`${odd}\n${P2TR}\nxpubnotreal`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now: fixedNow });
    expect(a.rejected.length).toBe(2);
    expect(a.rejected[0].input).toBe(`[${odd.length}-character entry not shown]`);
    expect(calls.every((x) => !x.url.includes(odd) && !x.url.includes("xpubnotreal"))).toBe(true);
    expect(JSON.stringify(a)).not.toContain(odd);
    expect(JSON.stringify(a)).not.toContain("xpubnotreal");
  });
});

describe("reports", () => {
  it("formats bitcoin amounts without floating-point error", () => {
    expect(formatBtc(0)).toBe("0.00000000");
    expect(formatBtc(1)).toBe("0.00000001");
    expect(formatBtc(5_773_110_488)).toBe("57.73110488");
    expect(formatBtc(2_099_999_997_690_000)).toBe("20,999,999.97690000");
  });

  it("formats shares without overstating precision", () => {
    expect(formatPercent(null)).toBe("n/a");
    expect(formatPercent(0)).toBe("0.0%");
    expect(formatPercent(0.0004)).toBe("<0.1%");
    expect(formatPercent(0.9996)).toBe(">99.9%");
    expect(formatPercent(1)).toBe("100.0%");
    expect(formatPercent(0.5)).toBe("50.0%");
  });

  it("produces JSON with rules, citations and limitations, and CSV safe for spreadsheets", async () => {
    const { c } = client("a.test", () => ({ json: body({ funded_txo_count: 1, funded_txo_sum: 1000, tx_count: 1 }) }));
    const b = parseBatch(`${P2TR} =HYPERLINK("http://x")`);
    const a = await assessTargets(b.targets, b.rejected, { primary: c, now: fixedNow });
    const json = buildJsonReport(a);
    expect(json.rules.map((r) => r.id)).toEqual(["R2"]);
    expect(json.rules[0].citations.every((x) => x && x.url.startsWith("https://"))).toBe(true);
    expect(json.presentDayExploitability.citations.every((x) => x && x.url.startsWith("https://"))).toBe(true);
    expect(json.limitations.length).toBeGreaterThan(3);
    expect(json.findings[0].exposure).toBe("exposed_script");
    const csv = buildCsvReport(a);
    const lines = csv.trim().split("\r\n");
    // Header on the first line, then one row per finding and one per rejected entry.
    expect(lines[0].startsWith("input,status,script_type,exposure,rule,")).toBe(true);
    expect(lines[0].split(",").length).toBe(22);
    expect(lines[1].startsWith(P2TR + ",assessed,P2TR (Taproot),Key exposed by script type,R2,0.00001000,0.00001000,1,0,")).toBe(true);
    expect(lines[1].endsWith(",no,1.0.1,900000,2026-12-05T00:00:00.000Z")).toBe(true);
    // The rejected entry is accounted for, but its text is not reproduced and no cell can start a formula.
    expect(lines[2].startsWith("[11-character entry not shown],rejected,")).toBe(true);
    expect(lines.length).toBe(4);
    expect(csv).not.toContain("HYPERLINK");
    expect(lines.every((l) => !/(^|,)[=+@-]/.test(l))).toBe(true);
  });
});
