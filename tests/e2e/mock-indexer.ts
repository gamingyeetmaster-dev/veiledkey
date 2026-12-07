/**
 * Deterministic stand-in for mempool.space and blockstream.info.
 * Statistics are synthetic; the revealing transactions are real mainnet
 * spends recorded in tests/fixtures/reveals.json.
 */
import { readFileSync } from "node:fs";
import type { Page, Request } from "@playwright/test";

interface Reveal {
  kind: string;
  address: string;
  tx: unknown;
}
const reveals = (
  JSON.parse(readFileSync(new URL("../fixtures/reveals.json", import.meta.url), "utf8")) as { reveals: Reveal[] }
).reveals;

export const revealFor = (kind: string): Reveal => {
  const r = reveals.find((x) => x.kind === kind);
  if (!r) throw new Error(`no recorded reveal of kind ${kind}`);
  return r;
};

export const P2WPKH = revealFor("p2wpkh");
export const P2SH_MULTISIG = revealFor("p2sh-multisig");
export const NEVER_SPENT = "1LdRcdxfbSnmCYYNdeYpUnztiYzVfBEQeC";
export const TAPROOT = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0";
export const TIP_HEIGHT = 978852;
const TIP_HASH = "00000000000000000000eb8da7cda67b9671c1bb189a51f1346521ebb86d255c";

interface Stats {
  funded: number;
  fundedSum: number;
  spent: number;
  spentSum: number;
}
interface Script {
  stats: Stats;
  txs?: unknown[];
}

/** Four addresses: 8.25 BTC in total, 3.25 BTC of it behind exposed keys. */
export const PORTFOLIO: Record<string, Script> = {
  [P2WPKH.address]: { stats: { funded: 4, fundedSum: 250_000_000, spent: 3, spentSum: 150_000_000 }, txs: [P2WPKH.tx] },
  [NEVER_SPENT]: { stats: { funded: 2, fundedSum: 500_000_000, spent: 0, spentSum: 0 } },
  [TAPROOT]: { stats: { funded: 1, fundedSum: 25_000_000, spent: 0, spentSum: 0 } },
  [P2SH_MULTISIG.address]: {
    stats: { funded: 3, fundedSum: 300_000_000, spent: 1, spentSum: 100_000_000 },
    txs: [P2SH_MULTISIG.tx],
  },
};
export const PORTFOLIO_INPUT = Object.keys(PORTFOLIO).join("\n");

type Mode = "ok" | "rate-limited" | "error";

export interface IndexerLog {
  requests: Request[];
  hosts: () => string[];
}

const CORS = { "access-control-allow-origin": "*" };

export async function mockIndexers(
  page: Page,
  scripts: Record<string, Script> = PORTFOLIO,
  modes: { mempool?: Mode; blockstream?: Mode } = {},
): Promise<IndexerLog> {
  const requests: Request[] = [];

  const handler = (host: "mempool" | "blockstream") => async (route: import("@playwright/test").Route) => {
    const request = route.request();
    requests.push(request);
    const mode = modes[host] ?? "ok";
    if (mode === "rate-limited") return route.fulfill({ status: 429, headers: CORS, body: "Too Many Requests" });
    if (mode === "error") return route.fulfill({ status: 503, headers: CORS, body: "unavailable" });

    const path = new URL(request.url()).pathname.replace(/^\/api/, "");
    const text = (body: string) => route.fulfill({ status: 200, headers: CORS, contentType: "text/plain", body });
    const json = (body: unknown) =>
      route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify(body) });

    if (path === "/blocks/tip/height") return text(String(TIP_HEIGHT));
    if (path === "/blocks/tip/hash") return text(TIP_HASH);
    if (path === "/v1/fees/recommended") {
      if (host === "blockstream") return route.fulfill({ status: 404, headers: CORS, body: "not found" });
      return json({ fastestFee: 4, halfHourFee: 3, hourFee: 2, economyFee: 1, minimumFee: 1 });
    }
    if (path === "/fee-estimates") return json({ "1": 4, "6": 2, "144": 1 });

    const m = path.match(/^\/(address|scripthash)\/([^/]+)(\/txs(?:\/chain\/[0-9a-f]+)?)?$/);
    if (!m) return route.fulfill({ status: 404, headers: CORS, body: "not found" });
    const key = decodeURIComponent(m[2]);
    const script = scripts[key];
    if (m[3]) return json(m[3] === "/txs" ? (script?.txs ?? []) : []);
    const s = script?.stats ?? { funded: 0, fundedSum: 0, spent: 0, spentSum: 0 };
    return json({
      [m[1]]: key,
      chain_stats: {
        funded_txo_count: s.funded,
        funded_txo_sum: s.fundedSum,
        spent_txo_count: s.spent,
        spent_txo_sum: s.spentSum,
        tx_count: s.funded + s.spent,
      },
      mempool_stats: { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 },
    });
  };

  await page.route("https://mempool.space/**", handler("mempool"));
  await page.route("https://blockstream.info/**", handler("blockstream"));

  return { requests, hosts: () => [...new Set(requests.map((r) => new URL(r.url()).host))] };
}

export async function runAssessment(page: Page, input: string) {
  await page.goto("/");
  await page.getByLabel("Bitcoin addresses to check").fill(input);
  await page.locator("form button[type=submit]").click();
  await page.getByTestId("results").waitFor();
}
