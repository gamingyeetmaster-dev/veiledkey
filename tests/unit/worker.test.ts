import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { FORWARDED_CLIENT, FORWARDED_COUNTRY } from "../../cloudflare/worker.ts";
import { addressesHeld, resetVisits } from "../../src/server/visits.ts";
import { memoryDb } from "../helpers/memory-db.ts";

/** The Cloudflare Worker in front of the inquiry endpoint (cloudflare/worker.ts). */
const assets = { fetch: vi.fn(async () => new Response("page", { status: 200 })) };
const env = { ASSETS: assets, CLIENT_IP_HEADER: "cf-connecting-ip" };

beforeEach(() => {
  assets.fetch.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("the Worker must not deliver anything in these tests");
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the Cloudflare Worker", () => {
  it("hands every path but the endpoint to the static files", async () => {
    const r = await worker.fetch(new Request("https://veiledkey.example/api/other"), env);
    expect(await r.text()).toBe("page");
    expect(assets.fetch).toHaveBeenCalledTimes(1);
  });

  it("answers anything but POST with 405 and the security headers", async () => {
    const r = await worker.fetch(new Request("https://veiledkey.example/api/inquiry"), env);
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("POST");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses the form over plain http on a public address, before reading it", async () => {
    const request = new Request("http://veiledkey.example/api/inquiry", { method: "POST", body: "{}" });
    const r = await worker.fetch(request, env);
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("https_required");
    expect(r.headers.get("strict-transport-security")).toContain("max-age");
    expect(request.bodyUsed).toBe(false);
  });

  it("still serves the form over http on this machine, where the tests run", async () => {
    vi.stubEnv("CLIENT_IP_HEADER", "");
    for (const host of ["localhost:4312", "127.0.0.1:4312", "[::1]:4312"]) {
      const r = await worker.fetch(
        new Request(`http://${host}/api/inquiry`, { method: "POST", body: "not json" }),
        env,
      );
      expect((await r.json()).error, host).not.toBe("https_required");
    }
  });

  it("without static files (the inquiry service), other paths are simply not found", async () => {
    const r = await worker.fetch(new Request("https://veiledkey.example/"), { CLIENT_IP_HEADER: FORWARDED_CLIENT });
    expect(r.status).toBe(404);
    expect(r.headers.get("x-frame-options")).toBe("DENY");
  });

  describe("with an inquiry service bound (the published site)", () => {
    const seen: Request[] = [];
    const service = {
      fetch: vi.fn(async (request: Request) => {
        seen.push(request);
        return Response.json({ ok: true });
      }),
    };
    const siteEnv = { ASSETS: assets, INQUIRY: service };
    const form = (headers: Record<string, string> = {}) =>
      new Request("https://veiledkey.example/api/inquiry", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://veiledkey.example", ...headers },
        body: JSON.stringify({ name: "Test Person" }),
      });

    beforeEach(() => {
      seen.length = 0;
      service.fetch.mockClear();
    });

    it("passes the form on unchanged, with the visitor's address as Cloudflare reported it", async () => {
      const r = await worker.fetch(form({ "cf-connecting-ip": "203.0.113.7" }), siteEnv);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true });
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(seen).toHaveLength(1);
      expect(seen[0].url).toBe("https://veiledkey.example/api/inquiry");
      expect(seen[0].method).toBe("POST");
      expect(seen[0].headers.get("origin")).toBe("https://veiledkey.example");
      expect(seen[0].headers.get(FORWARDED_CLIENT)).toBe("203.0.113.7");
      expect(await seen[0].json()).toEqual({ name: "Test Person" });
    });

    it("never lets a visitor choose the address that is passed on", async () => {
      await worker.fetch(form({ [FORWARDED_CLIENT]: "198.51.100.99", "cf-connecting-ip": "203.0.113.7" }), siteEnv);
      expect(seen[0].headers.get(FORWARDED_CLIENT)).toBe("203.0.113.7");
      await worker.fetch(form({ [FORWARDED_CLIENT]: "198.51.100.99" }), siteEnv);
      expect(seen[1].headers.get(FORWARDED_CLIENT)).toBeNull();
    });

    it("does not pass on anything but a POST to the form's address", async () => {
      expect((await worker.fetch(new Request("https://veiledkey.example/api/inquiry"), siteEnv)).status).toBe(405);
      await worker.fetch(new Request("https://veiledkey.example/api/other", { method: "POST", body: "{}" }), siteEnv);
      await worker.fetch(new Request("http://veiledkey.example/api/inquiry", { method: "POST", body: "{}" }), siteEnv);
      expect(service.fetch).not.toHaveBeenCalled();
    });

    it("says the request was not delivered when the service cannot be reached", async () => {
      service.fetch.mockRejectedValueOnce(new Error("service unavailable"));
      const r = await worker.fetch(form(), siteEnv);
      expect(r.status).toBe(502);
      expect((await r.json()).error).toBe("delivery_failed");
    });

    it("the service reads the passed-on address when it limits how often one visitor can send", async () => {
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://veiledkey.example");
      for (const name of ["INQUIRY_WEBHOOK_URL", "RESEND_API_KEY", "INQUIRY_TO", "CLIENT_IP_HEADER"]) vi.stubEnv(name, "");
      const serviceEnv = { CLIENT_IP_HEADER: FORWARDED_CLIENT };
      const statuses: number[] = [];
      // Forty attempts in ten minutes are allowed per visitor (MAX_ATTEMPTS in src/server/inquiry.ts).
      for (let i = 0; i < 45; i += 1) {
        const r = await worker.fetch(form({ [FORWARDED_CLIENT]: "203.0.113.200" }), serviceEnv);
        statuses.push(r.status);
      }
      // The same visitor is eventually told to slow down; another visitor is not affected.
      expect(statuses).toContain(429);
      const other = await worker.fetch(form({ [FORWARDED_CLIENT]: "203.0.113.201" }), serviceEnv);
      expect(other.status).not.toBe(429);
    });
  });

  describe("visit counting and the owner's numbers", () => {
    const CHROME =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
    const opened = (headers: Record<string, string> = {}, cf?: { country: string }) => {
      const request = new Request("https://veiledkey.example/api/hit", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "user-agent": CHROME, ...headers },
        body: JSON.stringify({ p: "/" }),
      });
      if (cf) Object.defineProperty(request, "cf", { value: cf });
      return request;
    };
    const countries = (db: ReturnType<typeof memoryDb>) =>
      db.rows("SELECT label, n FROM counts WHERE kind = 'country' ORDER BY label");

    beforeEach(() => resetVisits());

    it("each endpoint answers only its own method", async () => {
      const get = await worker.fetch(new Request("https://veiledkey.example/api/hit"), env);
      expect(get.status).toBe(405);
      expect(get.headers.get("allow")).toBe("POST");
      const post = await worker.fetch(new Request("https://veiledkey.example/api/stats", { method: "POST" }), env);
      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET");
    });

    it("the site passes a page view and a request for the numbers on to the service", async () => {
      const seen: Request[] = [];
      const service = {
        fetch: vi.fn(async (request: Request) => {
          seen.push(request);
          return new Response(null, { status: 204 });
        }),
      };
      const siteEnv = { ASSETS: assets, INQUIRY: service };
      const r = await worker.fetch(
        opened({ "cf-connecting-ip": "203.0.113.7", [FORWARDED_COUNTRY]: "ZZ", [FORWARDED_CLIENT]: "198.51.100.1" }, { country: "CA" }),
        siteEnv,
      );
      expect(r.status).toBe(204);
      expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
      // What the visitor sent in those two headers is replaced, never passed on.
      expect(seen[0].headers.get(FORWARDED_CLIENT)).toBe("203.0.113.7");
      expect(seen[0].headers.get(FORWARDED_COUNTRY)).toBe("CA");
      expect(await seen[0].json()).toEqual({ p: "/" });

      await worker.fetch(opened({ [FORWARDED_COUNTRY]: "ZZ" }), siteEnv);
      expect(seen[1].headers.get(FORWARDED_COUNTRY)).toBeNull();

      await worker.fetch(
        new Request("https://veiledkey.example/api/stats?days=7", { headers: { authorization: "Bearer a-key" } }),
        siteEnv,
      );
      expect(seen[2].url).toBe("https://veiledkey.example/api/stats?days=7");
      expect(seen[2].headers.get("authorization")).toBe("Bearer a-key");
    });

    it("a page view the service cannot take is dropped without an error", async () => {
      const service = { fetch: vi.fn(async () => Promise.reject(new Error("service unavailable"))) };
      const r = await worker.fetch(opened(), { ASSETS: assets, INQUIRY: service });
      expect(r.status).toBe(204);
    });

    it("a request for the numbers the service cannot take says the numbers could not be read", async () => {
      const service = { fetch: vi.fn(async () => Promise.reject(new Error("service unavailable"))) };
      const r = await worker.fetch(
        new Request("https://veiledkey.example/api/stats", { headers: { authorization: "Bearer the-right-key" } }),
        { ASSETS: assets, INQUIRY: service },
      );
      expect(r.status).toBe(502);
      const body = await r.json();
      expect(body.error).toBe("unavailable");
      expect(body.message).toContain("numbers could not be read");
    });

    it("the daily timer deletes earlier days' visitor numbers, and does nothing where there is no database", async () => {
      const db = memoryDb();
      const serviceEnv = { CLIENT_IP_HEADER: FORWARDED_CLIENT, VISITS: db };
      await worker.fetch(opened({ [FORWARDED_CLIENT]: "203.0.113.7", [FORWARDED_COUNTRY]: "CA" }), serviceEnv);
      // As if that visit had been yesterday.
      await db.prepare("UPDATE seen SET day = '2020-01-01'").run();
      await db.prepare("UPDATE salts SET day = '2020-01-01'").run();
      const waited: Promise<unknown>[] = [];
      await worker.scheduled({}, serviceEnv, { waitUntil: (work) => void waited.push(work) });
      await Promise.all(waited);
      expect(waited).toHaveLength(1);
      expect(db.rows("SELECT id FROM seen")).toHaveLength(0);
      expect(db.rows("SELECT salt FROM salts")).toHaveLength(0);
      expect(countries(db)).toEqual([{ label: "CA", n: 1 }]);

      await expect(worker.scheduled({}, env)).resolves.toBeUndefined();
      // A failure is written to the Worker's log and goes no further.
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      db.failing = true;
      await expect(worker.scheduled({}, serviceEnv)).resolves.toBeUndefined();
      expect(logged).toHaveBeenCalledTimes(1);
      logged.mockRestore();
    });

    it("drops an address held for the counter's limits at the next request of any kind, once its time is up", async () => {
      const db = memoryDb();
      const serviceEnv = { CLIENT_IP_HEADER: FORWARDED_CLIENT, VISITS: db };
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
        await worker.fetch(opened({ [FORWARDED_CLIENT]: "203.0.113.7", [FORWARDED_COUNTRY]: "CA" }), serviceEnv);
        // Held twice: for the limit per minute and the limit per hour.
        expect(addressesHeld()).toBe(2);
        vi.setSystemTime(new Date("2026-12-07T12:59:59Z"));
        await worker.fetch(new Request("https://veiledkey.example/api/inquiry"), serviceEnv);
        expect(addressesHeld()).toBe(1);
        // An hour on, a request that is not a page view and not even for an address the service has.
        vi.setSystemTime(new Date("2026-12-07T13:00:00Z"));
        expect((await worker.fetch(new Request("https://veiledkey.example/api/nothing"), serviceEnv)).status).toBe(404);
        expect(addressesHeld()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("the service counts the visit, with the country the site passed on", async () => {
      const db = memoryDb();
      const serviceEnv = { CLIENT_IP_HEADER: FORWARDED_CLIENT, VISITS: db };
      await worker.fetch(opened({ [FORWARDED_CLIENT]: "203.0.113.7", [FORWARDED_COUNTRY]: "CA" }), serviceEnv);
      await worker.fetch(opened({ [FORWARDED_CLIENT]: "203.0.113.8", [FORWARDED_COUNTRY]: "DE" }), serviceEnv);
      expect(countries(db)).toEqual([
        { label: "CA", n: 1 },
        { label: "DE", n: 1 },
      ]);
    });

    it("run by the site itself, the country comes from the platform, not from a header", async () => {
      const db = memoryDb();
      const single = { ASSETS: assets, CLIENT_IP_HEADER: "cf-connecting-ip", VISITS: db };
      await worker.fetch(opened({ "cf-connecting-ip": "203.0.113.7", [FORWARDED_COUNTRY]: "ZZ" }, { country: "CA" }), single);
      expect(countries(db)).toEqual([{ label: "CA", n: 1 }]);
    });

    it("without a database nothing is counted and the page is still answered", async () => {
      const r = await worker.fetch(opened(), env);
      expect(r.status).toBe(204);
      expect(r.headers.get("cache-control")).toBe("no-store");
    });

    it("gives the numbers only to the key, and never over plain http", async () => {
      const db = memoryDb();
      const serviceEnv = { CLIENT_IP_HEADER: FORWARDED_CLIENT, VISITS: db, STATS_KEY: "the-right-key" };
      await worker.fetch(opened({ [FORWARDED_CLIENT]: "203.0.113.7", [FORWARDED_COUNTRY]: "CA" }), serviceEnv);
      const ask = (key: string, address = "https://veiledkey.example/api/stats") =>
        worker.fetch(new Request(address, { headers: { authorization: `Bearer ${key}` } }), serviceEnv);

      expect((await ask("not-the-key")).status).toBe(401);
      const good = await ask("the-right-key");
      expect(good.status).toBe(200);
      expect(good.headers.get("cache-control")).toBe("no-store");
      expect(good.headers.get("x-frame-options")).toBe("DENY");
      expect((await good.json()).pages).toEqual([{ label: "/", n: 1 }]);

      const plain = await ask("the-right-key", "http://veiledkey.example/api/stats");
      expect(plain.status).toBe(400);
      expect((await plain.json()).error).toBe("https_required");

      const unset = await worker.fetch(
        new Request("https://veiledkey.example/api/stats", { headers: { authorization: "Bearer the-right-key" } }),
        { CLIENT_IP_HEADER: FORWARDED_CLIENT, VISITS: db },
      );
      expect(unset.status).toBe(503);
    });

    it("counts a delivered request form, and not a refused one", async () => {
      const db = memoryDb();
      vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://veiledkey.example");
      vi.stubEnv("INQUIRY_WEBHOOK_URL", "https://hooks.example/inquiry");
      for (const name of ["RESEND_API_KEY", "INQUIRY_TO", "INQUIRY_WEBHOOK_EXPECT"]) vi.stubEnv(name, "");
      const serviceEnv = { CLIENT_IP_HEADER: FORWARDED_CLIENT, VISITS: db };
      const send = (extra: Record<string, unknown>, from: string) =>
        worker.fetch(
          new Request("https://veiledkey.example/api/inquiry", {
            method: "POST",
            headers: { "content-type": "application/json", origin: "https://veiledkey.example", [FORWARDED_CLIENT]: from },
            body: JSON.stringify({
              name: "Test Person",
              email: "test.person@example.org",
              organisation: "Example Treasury Ltd",
              addressCount: "100 to 500",
              plan: "Portfolio report",
              message: "We would like a quote.",
              website: "",
              elapsedMs: 10_000,
              ...extra,
            }),
          }),
          serviceEnv,
        );
      const events = () => db.rows("SELECT label, n FROM counts WHERE kind = 'event'");

      expect((await send({ website: "filled by a bot" }, "203.0.113.31")).status).toBe(400);
      expect(db.rows("SELECT name FROM sqlite_master WHERE name = 'counts'")).toHaveLength(0);
      expect((await send({}, "203.0.113.32")).status).toBe(200);
      expect(events()).toEqual([{ label: "request sent", n: 1 }]);
      // Nothing from the form is kept with the count.
      expect(JSON.stringify(db.rows("SELECT * FROM counts"))).not.toContain("Test Person");
    });
  });

  it("a recipient that is not an email address counts as not connected", async () => {
    const request = () =>
      new Request("https://veiledkey.example/api/inquiry", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://veiledkey.example" },
        body: JSON.stringify({
          name: "Test Person",
          email: "test.person@example.org",
          organisation: "Example Treasury Ltd",
          addressCount: "100 to 500",
          plan: "Portfolio report",
          message: "",
          website: "",
          elapsedMs: 10_000,
        }),
      });
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://veiledkey.example");
    // The Worker copies its settings into process.env; stubbing them first lets afterEach put the old values back.
    for (const name of ["INQUIRY_WEBHOOK_URL", "RESEND_API_KEY", "INQUIRY_TO", "CLIENT_IP_HEADER"]) vi.stubEnv(name, "");
    const r = await worker.fetch(request(), {
      ...env,
      INQUIRY_WEBHOOK_URL: "",
      RESEND_API_KEY: "re_test_key",
      INQUIRY_TO: "re_a_key_pasted_into_the_wrong_setting",
    });
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe("not_configured");
    expect(fetch).not.toHaveBeenCalled();
  });
});
