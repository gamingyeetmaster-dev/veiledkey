/**
 * The site's own visit counter (src/server/visits.ts), called directly
 * against an in-memory SQLite database.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addressesHeld,
  countEvent,
  forgetExpired,
  handleHit,
  handleStats,
  parseCheck,
  parseHit,
  readStats,
  resetVisits,
  tidy,
} from "../../src/server/visits.ts";
import { memoryDb } from "../helpers/memory-db.ts";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const NOON = Date.UTC(2026, 11, 7, 12);
const DAY = 86_400_000;

let db: ReturnType<typeof memoryDb>;

function hit(body: unknown, headers: Record<string, string | null> = {}): Request {
  const all: Record<string, string | null> = {
    "sec-fetch-site": "same-origin",
    "user-agent": CHROME,
    "x-real-ip": "203.0.113.10",
    ...headers,
  };
  const set = new Headers();
  for (const [name, value] of Object.entries(all)) if (value !== null) set.set(name, value);
  return new Request("https://veiledkey.example/api/hit", {
    method: "POST",
    headers: set,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const count = (kind: string, label: string, day = "2026-12-07") =>
  Number(
    db.rows(`SELECT n FROM counts WHERE day = '${day}' AND kind = '${kind}' AND label = '${label}'`)[0]?.n ?? 0,
  );
const total = () => Number(db.rows("SELECT COALESCE(SUM(n), 0) AS n FROM counts")[0].n);

beforeEach(() => {
  resetVisits();
  db = memoryDb();
  vi.stubEnv("CLIENT_IP_HEADER", "x-real-ip");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("counting a visit", () => {
  it("counts every page view, and each visitor once a day", async () => {
    for (const p of ["/", "/business", "/"]) {
      const r = await handleHit(hit({ p }), db, "CA", NOON);
      expect(r.status).toBe(204);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(await r.text()).toBe("");
    }
    await handleHit(hit({ p: "/" }, { "x-real-ip": "203.0.113.11" }), db, "DE", NOON);
    expect(count("page", "/")).toBe(3);
    expect(count("page", "/business")).toBe(1);
    expect(count("visitors", "")).toBe(2);
    expect(count("country", "CA")).toBe(1);
    expect(count("country", "DE")).toBe(1);
  });

  it("tells two browsers on one address apart", async () => {
    await handleHit(hit({ p: "/" }), db, null, NOON);
    await handleHit(hit({ p: "/" }, { "user-agent": `${CHROME} Edg/141.0` }), db, null, NOON);
    expect(count("visitors", "")).toBe(2);
    expect(count("country", "unknown")).toBe(2);
  });

  it("records where a visitor came from once, on their first page of the day", async () => {
    await handleHit(hit({ p: "/", r: "www.Reddit.com" }), db, "US", NOON);
    await handleHit(hit({ p: "/learn", r: "www.reddit.com" }), db, "US", NOON);
    await handleHit(hit({ p: "/" }, { "x-real-ip": "203.0.113.12" }), db, "US", NOON);
    expect(count("referrer", "reddit.com")).toBe(1);
    expect(count("referrer", "direct or unknown")).toBe(1);
  });

  it("counts a tagged link each time someone arrives through it, the same visitor included", async () => {
    await handleHit(hit({ p: "/", v: "sideproject" }), db, "US", NOON);
    // Later the same day, the same visitor follows a link from another post.
    await handleHit(hit({ p: "/", v: "x-thread" }), db, "US", NOON + 3_600_000);
    await handleHit(hit({ p: "/learn" }), db, "US", NOON + 3_601_000);
    await handleHit(hit({ p: "/", v: "X-Thread" }, { "x-real-ip": "203.0.113.12" }), db, "US", NOON);
    expect(count("source", "sideproject")).toBe(1);
    expect(count("source", "x-thread")).toBe(2);
    expect(count("visitors", "")).toBe(2);
  });

  it("does not treat the site itself as somewhere a visitor came from", () => {
    expect(parseHit('{"p":"/","r":"veiledkey.example"}', "veiledkey.example")?.referrer).toBeNull();
    expect(parseHit('{"p":"/","r":"www.veiledkey.example"}', "veiledkey.example:443")?.referrer).toBeNull();
    expect(parseHit('{"p":"/","r":"veiledkey.example."}', "veiledkey.example")?.referrer).toBeNull();
    expect(parseHit('{"p":"/","r":"news.ycombinator.com"}', "veiledkey.example")?.referrer).toBe("news.ycombinator.com");
    expect(parseHit('{"p":"/","r":"com.reddit.frontpage"}', "veiledkey.example")?.referrer).toBe("com.reddit.frontpage");
  });

  it("files any address it does not know under one label", async () => {
    await handleHit(hit({ p: "/no-such-page" }), db, null, NOON);
    await handleHit(hit({ p: "/bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" }), db, null, NOON);
    await handleHit(hit({ p: "/business/" }), db, null, NOON);
    // What the page itself sends for an address it does not know.
    await handleHit(hit({ p: "other" }), db, null, NOON);
    expect(count("page", "other")).toBe(3);
    expect(count("page", "/business")).toBe(1);
    expect(db.rows("SELECT label FROM counts").map((r) => String(r.label)).join(" ")).not.toContain("bc1q");
  });

  it("does not count the owner's own statistics page", async () => {
    await handleHit(hit({ p: "/stats" }), db, null, NOON);
    await handleHit(hit({ p: "/stats/" }), db, null, NOON);
    expect(db.rows("SELECT name FROM sqlite_master WHERE name = 'counts'").length === 0 || total() === 0).toBe(true);
  });

  it("drops a referrer or tag that is not a plain name", () => {
    expect(parseHit('{"p":"/","r":"evil.example/<script>"}', "x")?.referrer).toBeNull();
    expect(parseHit(JSON.stringify({ p: "/", r: "a".repeat(81) }), "x")?.referrer).toBeNull();
    expect(parseHit('{"p":"/","v":"Has Spaces"}', "x")?.source).toBeNull();
    expect(parseHit(JSON.stringify({ p: "/", v: "a".repeat(25) }), "x")?.source).toBeNull();
    expect(parseHit('{"p":"/","v":"show-hn"}', "x")?.source).toBe("show-hn");
    expect(parseHit('{"p":"/","v":"Twitter"}', "x")?.source).toBe("twitter");
    for (const r of ["192.168.1.5", "...", "-", "localhost", "a..b.com", "-a.example.com", "a.b-", "example.c"]) {
      expect(parseHit(JSON.stringify({ p: "/", r }), "x")?.referrer, r).toBeNull();
    }
    expect(parseHit('{"p":"/","r":"news.ycombinator.com"}', "x")?.referrer).toBe("news.ycombinator.com");
    // "other" is where names past the day's limit are counted, so it cannot be claimed as a tag.
    expect(parseHit('{"p":"/","v":"other"}', "x")?.source).toBeNull();
  });

  it("keeps at most two hundred site names a day, and counts the rest together", async () => {
    for (let i = 0; i < 205; i += 1) {
      await handleHit(hit({ p: "/", r: `made-up-${i}.example.com` }, { "x-real-ip": `198.51.${Math.floor(i / 200)}.${i % 200}` }), db, null, NOON);
    }
    expect(Number(db.rows("SELECT COUNT(*) AS n FROM counts WHERE kind = 'referrer'")[0].n)).toBe(201);
    expect(count("referrer", "other")).toBe(5);
    // A name already on the day's list is still counted under its own name.
    await handleHit(hit({ p: "/", r: "made-up-3.example.com" }, { "x-real-ip": "198.51.9.9" }), db, null, NOON);
    expect(count("referrer", "made-up-3.example.com")).toBe(2);
    expect(count("visitors", "")).toBe(206);
  });

  it("stops reading a body that arrives without a length once it is too long", async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 200) controller.close();
        else controller.enqueue(new TextEncoder().encode("x".repeat(400)));
      },
    });
    const request = new Request("https://veiledkey.example/api/hit", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", "user-agent": CHROME, "x-real-ip": "203.0.113.10" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    const r = await handleHit(request, db, "CA", NOON);
    expect(r.status).toBe(204);
    // 80,000 bytes were on offer. Reading stopped within the first few pieces.
    expect(sent).toBeLessThan(10);
    expect(db.rows("SELECT name FROM sqlite_master WHERE name = 'counts'").length === 0 || total() === 0).toBe(true);
  });

  it("ignores anything that is not a page of this site opened in a browser", async () => {
    const ignored: Request[] = [
      hit({ p: "/" }, { "sec-fetch-site": null }),
      hit({ p: "/" }, { "sec-fetch-site": "cross-site" }),
      hit({ p: "/" }, { "sec-fetch-site": "same-site" }),
      hit({ p: "/" }, { "user-agent": null }),
      hit({ p: "/" }, { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" }),
      hit({ p: "/" }, { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/141.0.0.0 Safari/537.36" }),
      hit({ p: "/" }, { "user-agent": "curl/8.7.1" }),
      hit("not json"),
      hit(""),
      hit([{ p: "/" }]),
      hit({ p: 7 }),
      hit({ p: "business" }),
      hit({ p: "/", pad: "x".repeat(700) }),
    ];
    for (const request of ignored) {
      const r = await handleHit(request, db, "CA", NOON);
      expect(r.status).toBe(204);
    }
    expect(db.rows("SELECT name FROM sqlite_master WHERE name = 'counts'").length === 0 || total() === 0).toBe(true);
  });

  it("answers the same way when nothing is set up to count", async () => {
    const r = await handleHit(hit({ p: "/" }), undefined, "CA", NOON);
    expect(r.status).toBe(204);
  });

  it("never lets a failing database reach the page", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    db.failing = true;
    const r = await handleHit(hit({ p: "/learn" }), db, "CA", NOON);
    expect(r.status).toBe(204);
    db.failing = false;
    expect(count("page", "/learn")).toBe(0);
  });

  it("starts counting once the database comes back, if it was down for the first visit", async () => {
    db.failing = true;
    expect((await handleHit(hit({ p: "/" }), db, "CA", NOON)).status).toBe(204);
    db.failing = false;
    await handleHit(hit({ p: "/" }), db, "CA", NOON + 1000);
    expect(count("page", "/")).toBe(1);
    expect(count("visitors", "")).toBe(1);
  });

  it("never marks a visitor as counted without counting them, however the attempt is cut short", async () => {
    // A visit is one group of statements, and the database keeps all of a group or none of it.
    // Here the group fails at its last statement, after the page view and the visitor were added.
    db.failOn = "INTO seen";
    expect((await handleHit(hit({ p: "/", r: "reddit.com" }), db, "CA", NOON)).status).toBe(204);
    expect(total()).toBe(0);
    expect(db.rows("SELECT id FROM seen")).toHaveLength(0);

    db.failOn = null;
    await handleHit(hit({ p: "/learn" }), db, "CA", NOON + 5000);
    expect(count("page", "/learn")).toBe(1);
    expect(count("visitors", "")).toBe(1);
    expect(count("country", "CA")).toBe(1);
    expect(db.rows("SELECT id FROM seen")).toHaveLength(1);

    // And the other way round: a group that fails as a whole leaves a visitor who was already counted as they were.
    db.failBatch = 1;
    await handleHit(hit({ p: "/" }), db, "CA", NOON + 9000);
    await handleHit(hit({ p: "/" }), db, "CA", NOON + 12_000);
    expect(count("page", "/")).toBe(1);
    expect(count("visitors", "")).toBe(1);
  });

  it("counts one visitor once when their pages arrive at the same moment", async () => {
    await Promise.all(["/", "/learn", "/business", "/"].map((p) => handleHit(hit({ p }), db, "CA", NOON)));
    expect(count("page", "/")).toBe(2);
    expect(count("visitors", "")).toBe(1);
    expect(count("country", "CA")).toBe(1);
    expect(count("referrer", "direct or unknown")).toBe(1);
  });

  it("stops counting one address that sends more than sixty a minute", async () => {
    for (let i = 0; i < 70; i += 1) await handleHit(hit({ p: "/" }), db, "CA", NOON + i);
    expect(count("page", "/")).toBe(60);
    await handleHit(hit({ p: "/" }, { "x-real-ip": "203.0.113.99" }), db, "CA", NOON);
    expect(count("page", "/")).toBe(61);
    await handleHit(hit({ p: "/" }), db, "CA", NOON + 61_000);
    expect(count("page", "/")).toBe(62);
  });

  it("and more than six hundred an hour", async () => {
    // One every five seconds stays under the limit for a minute and passes the limit for an hour.
    for (let i = 0; i < 610; i += 1) await handleHit(hit({ p: "/" }), db, "CA", NOON + i * 5000);
    expect(count("page", "/")).toBe(600);
    await handleHit(hit({ p: "/" }), db, "CA", NOON + 3_601_000);
    expect(count("page", "/")).toBe(601);
  });
});

describe("counting a finished check", () => {
  it("counts every check, and each person who ran one once a day", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    await handleHit(hit({ c: "sample" }), db, "CA", NOON + 1);
    await handleHit(hit({ c: "own" }), db, "CA", NOON + 2);
    await handleHit(hit({ c: "own" }), db, "CA", NOON + 3);
    await handleHit(hit({ c: "sample" }, { "x-real-ip": "203.0.113.77" }), db, "GB", NOON + 4);
    expect(count("check", "sample")).toBe(2);
    expect(count("check", "own")).toBe(2);
    // Two people ran a check. One of them checked addresses of their own.
    expect(count("checkers", "any")).toBe(2);
    expect(count("checkers", "own")).toBe(1);
    // A check is not a page view, and adds no visitor.
    expect(count("page", "/")).toBe(1);
    expect(count("visitors", "")).toBe(1);
  });

  it("counts the same person again the next day", async () => {
    await handleHit(hit({ c: "own" }), db, "CA", NOON);
    await handleHit(hit({ c: "own" }), db, "CA", NOON + DAY);
    expect(count("checkers", "own", "2026-12-07")).toBe(1);
    expect(count("checkers", "own", "2026-12-08")).toBe(1);
  });

  it("accepts the one word and nothing else", () => {
    expect(parseCheck('{"c":"own"}')).toBe("own");
    expect(parseCheck('{"c":"sample"}')).toBe("sample");
    for (const body of [
      '{"c":"other"}',
      '{"c":1}',
      '{"c":["own"]}',
      '{"c":"own","n":5}',
      '{"c":"own","a":"1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"}',
      '{"c":"own","p":"/"}',
      '"own"',
      "[]",
      "",
      "{",
    ]) {
      expect(parseCheck(body), body).toBeNull();
    }
  });

  it("stores nothing that rides along with a check, and does not read it as a page view", async () => {
    await tidy(db, NOON); // makes the empty tables, so they can be read below
    await handleHit(hit({ c: "own", a: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" }), db, "CA", NOON);
    await handleHit(hit({ c: "own", p: "/" }), db, "CA", NOON);
    await handleHit(hit({ c: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" }), db, "CA", NOON);
    expect(total()).toBe(0);
    expect(db.rows("SELECT * FROM seen")).toHaveLength(0);
  });

  it("keeps only a number for the person, deleted with the day", async () => {
    await handleHit(hit({ c: "own" }), db, "CA", NOON);
    const everything = JSON.stringify([db.rows("SELECT * FROM counts"), db.rows("SELECT * FROM seen")]);
    expect(everything).not.toContain("203.0.113");
    expect(everything).not.toContain("Mozilla");
    const marks = db.rows("SELECT id FROM seen").map((r) => String(r.id)).sort();
    expect(marks).toHaveLength(2);
    expect(marks[0]).toMatch(/^c[0-9a-f]{16}$/);
    expect(marks[1]).toMatch(/^o[0-9a-f]{16}$/);
    await tidy(db, NOON + DAY);
    expect(db.rows("SELECT * FROM seen")).toHaveLength(0);
    expect(count("check", "own")).toBe(1);
  });

  it("is held to the same limits and the same rules as a page view", async () => {
    await tidy(db, NOON);
    await handleHit(hit({ c: "own" }, { "sec-fetch-site": "cross-site" }), db, "CA", NOON);
    await handleHit(hit({ c: "own" }, { "user-agent": "curl/8.4.0" }), db, "CA", NOON);
    expect(total()).toBe(0);
    for (let i = 0; i < 70; i += 1) await handleHit(hit({ c: "sample" }), db, "CA", NOON + i);
    expect(count("check", "sample")).toBe(60);
  });

  it("never lets a failing database reach the page", async () => {
    db.failOn = "INTO counts";
    const r = await handleHit(hit({ c: "own" }), db, "CA", NOON);
    expect(r.status).toBe(204);
    db.failOn = null;
    // The batch failed as a whole: no total and no mark was left behind.
    expect(total()).toBe(0);
    expect(db.rows("SELECT * FROM seen")).toHaveLength(0);
  });
});

describe("what is kept about a visitor", () => {
  it("stores no address and no browser name, only a number", async () => {
    await handleHit(hit({ p: "/", r: "reddit.com" }), db, "CA", NOON);
    const everything = JSON.stringify([
      db.rows("SELECT * FROM counts"),
      db.rows("SELECT * FROM seen"),
      db.rows("SELECT * FROM salts"),
    ]);
    expect(everything).not.toContain("203.0.113");
    expect(everything).not.toContain("Mozilla");
    expect(everything).not.toContain("Chrome");
    const seen = db.rows("SELECT id FROM seen");
    expect(seen).toHaveLength(1);
    expect(String(seen[0].id)).toMatch(/^[0-9a-f]{16}$/);
  });

  it("deletes yesterday's visitor numbers and random value when a new day starts", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    const first = String(db.rows("SELECT id FROM seen")[0].id);
    const firstSalt = String(db.rows("SELECT salt FROM salts")[0].salt);

    await handleHit(hit({ p: "/" }), db, "CA", NOON + DAY);
    const seen = db.rows("SELECT day, id FROM seen");
    const salts = db.rows("SELECT day, salt FROM salts");
    expect(seen).toHaveLength(1);
    expect(seen[0].day).toBe("2026-12-08");
    // The same person gets a different number the next day, so the two visits cannot be linked.
    expect(seen[0].id).not.toBe(first);
    expect(salts).toHaveLength(1);
    expect(salts[0].salt).not.toBe(firstSalt);
    // The totals stay.
    expect(count("visitors", "", "2026-12-07")).toBe(1);
    expect(count("visitors", "", "2026-12-08")).toBe(1);
  });

  it("deletes them on the daily timer too, without waiting for a visitor", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    expect(db.rows("SELECT id FROM seen")).toHaveLength(1);
    // The timer runs a few minutes into the next day. Nobody has visited since.
    await tidy(db, Date.UTC(2026, 11, 8, 0, 7));
    expect(db.rows("SELECT id FROM seen")).toHaveLength(0);
    expect(db.rows("SELECT salt FROM salts")).toHaveLength(0);
    expect(count("visitors", "")).toBe(1);
    // Run during the same day, it deletes nothing of that day.
    await handleHit(hit({ p: "/" }), db, "CA", NOON + DAY);
    await tidy(db, NOON + DAY + 1000);
    expect(db.rows("SELECT id FROM seen")).toHaveLength(1);
    expect(db.rows("SELECT salt FROM salts")).toHaveLength(1);
  });

  it("and when the numbers are read after some quiet days", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    const body = await readStats(db, 7, NOON + 3 * DAY);
    expect(body.days[3]).toEqual({ day: "2026-12-07", visitors: 1, views: 1, checks: 0, checkers: 0 });
    expect(db.rows("SELECT id FROM seen")).toHaveLength(0);
    expect(db.rows("SELECT salt FROM salts")).toHaveLength(0);
  });

  it("drops daily totals after four hundred days", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    await tidy(db, NOON + 399 * DAY);
    expect(count("page", "/")).toBe(1);
    await tidy(db, NOON + 401 * DAY);
    expect(total()).toBe(0);
  });

  it("forgets addresses held in working memory once their time is up", async () => {
    for (const address of ["203.0.113.1", "203.0.113.2", "203.0.113.3"]) {
      await handleHit(hit({ p: "/" }, { "x-real-ip": address }), db, "CA", NOON);
    }
    // Each address is held twice: for the limit per minute and the limit per hour.
    expect(addressesHeld()).toBe(6);
    await handleHit(hit({ p: "/" }, { "x-real-ip": "203.0.113.4" }), undefined, "CA", NOON + 2 * 60_000);
    expect(addressesHeld()).toBe(3);
    await handleHit(hit({ p: "/" }, { "x-real-ip": "203.0.113.4" }), undefined, "CA", NOON + 61 * 60_000);
    expect(addressesHeld()).toBe(0);
  });

  it("forgets them the moment their time is up, not some while after", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    forgetExpired(NOON + 59_999);
    expect(addressesHeld()).toBe(2);
    forgetExpired(NOON + 60_000);
    expect(addressesHeld()).toBe(1);
    forgetExpired(NOON + 60 * 60_000 - 1);
    expect(addressesHeld()).toBe(1);
    forgetExpired(NOON + 60 * 60_000);
    expect(addressesHeld()).toBe(0);
  });

  it("uses the stored random value when another server instance already made today's", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    resetVisits(); // a second instance with empty working memory
    await handleHit(hit({ p: "/" }), db, "CA", NOON + 1000);
    expect(count("visitors", "")).toBe(1);
    expect(count("page", "/")).toBe(2);
  });
});

describe("the numbers for the owner", () => {
  const stats = (key: string | null, query = "", headers: Record<string, string> = {}) =>
    new Request(`https://veiledkey.example/api/stats${query}`, {
      headers: { "x-real-ip": "198.51.100.5", ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers },
    });

  it("gives nothing until a key of twelve characters or more is set", async () => {
    const unset = await handleStats(stats("a-long-enough-key"), db, "", NOON);
    expect(unset.status).toBe(503);
    expect((await unset.json()).error).toBe("not_configured");
    // A key that is set but too short is refused even when it is sent correctly, and the owner is told why.
    const short = await handleStats(stats("elevenchars"), db, "elevenchars", NOON);
    expect(short.status).toBe(503);
    expect((await short.json()).error).toBe("key_too_short");
    const none = await handleStats(stats("a-long-enough-key"), undefined, "a-long-enough-key", NOON);
    expect(none.status).toBe(503);
  });

  it("refuses a wrong or missing key, and says nothing about the numbers", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    for (const key of ["wrong-key-entirely", "the-right-key-but-longer", "the-right-ke"]) {
      const r = await handleStats(stats(key), db, "the-right-key", NOON);
      expect(r.status).toBe(401);
      expect(r.headers.get("cache-control")).toBe("no-store");
      const body = await r.json();
      expect(body).toEqual({ ok: false, error: "wrong_key", message: "That key is not right." });
    }
    for (const request of [stats(null), stats(""), stats(null, "", { authorization: "Basic dGhlLXJpZ2h0LWtleQ==" })]) {
      const r = await handleStats(request, db, "the-right-key", NOON);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ ok: false, error: "key_required", message: "Enter the statistics key." });
    }
  });

  it("does not count a request without a key as a wrong key, so nobody can lock the owner out with one", async () => {
    // What a page elsewhere on the web can make a browser send: the address, and no key.
    for (let i = 0; i < 40; i += 1) {
      expect((await handleStats(stats(null), db, "the-right-key", NOON + i)).status).toBe(401);
      expect((await handleStats(stats("short"), db, "the-right-key", NOON + i)).status).toBe(401);
    }
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 50)).status).toBe(200);
  });

  it("locks out an address after ten wrong keys, until ten minutes after the first of them", async () => {
    for (let i = 0; i < 10; i += 1) {
      expect((await handleStats(stats("wrong-key-entirely"), db, "the-right-key", NOON + i)).status).toBe(401);
    }
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 20)).status).toBe(429);
    const other = await handleStats(stats("the-right-key", "", { "x-real-ip": "198.51.100.6" }), db, "the-right-key", NOON + 20);
    expect(other.status).toBe(200);
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 10 * 60_000 - 1)).status).toBe(429);
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 10 * 60_000)).status).toBe(200);
  });

  it("tries only ten of any number of wrong keys sent at the same moment", async () => {
    const answers = await Promise.all(
      Array.from({ length: 60 }, (_, i) => handleStats(stats(`wrong-key-number-${i}`), db, "the-right-key", NOON)),
    );
    const statuses = answers.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(50);
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 1)).status).toBe(429);
  });

  it("holds nothing about an address that sent the right key", async () => {
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON)).status).toBe(200);
    expect(addressesHeld()).toBe(0);
    // Nine wrong keys, then any number of right ones, then one more wrong one: ten in all, and the eleventh is refused.
    for (let i = 0; i < 9; i += 1) await handleStats(stats("wrong-key-entirely"), db, "the-right-key", NOON + i);
    for (let i = 0; i < 5; i += 1) {
      expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 20 + i)).status).toBe(200);
    }
    expect((await handleStats(stats("wrong-key-entirely"), db, "the-right-key", NOON + 30)).status).toBe(401);
    expect((await handleStats(stats("the-right-key"), db, "the-right-key", NOON + 31)).status).toBe(429);
  });

  it("adds the days up, with a row for every day in the period", async () => {
    await handleHit(hit({ p: "/", r: "reddit.com" }), db, "CA", NOON - DAY);
    await handleHit(hit({ p: "/business" }), db, "CA", NOON - DAY);
    await handleHit(hit({ p: "/", v: "x-thread" }), db, "CA", NOON);
    await handleHit(hit({ p: "/" }, { "x-real-ip": "203.0.113.50" }), db, "GB", NOON);
    await countEvent(db, "request sent", NOON);
    await handleHit(hit({ c: "sample" }), db, "CA", NOON - DAY);
    await handleHit(hit({ c: "own" }), db, "CA", NOON);
    await handleHit(hit({ c: "own" }), db, "CA", NOON);
    await handleHit(hit({ c: "sample" }, { "x-real-ip": "203.0.113.50" }), db, "GB", NOON);

    const r = await handleStats(stats("the-right-key", "?days=7"), db, "the-right-key", NOON);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const body = await r.json();
    expect(body.from).toBe("2026-12-01");
    expect(body.to).toBe("2026-12-07");
    expect(body.days).toHaveLength(7);
    expect(body.days[5]).toEqual({ day: "2026-12-06", visitors: 1, views: 2, checks: 1, checkers: 1 });
    expect(body.days[6]).toEqual({ day: "2026-12-07", visitors: 2, views: 2, checks: 3, checkers: 2 });
    expect(body.days[0]).toEqual({ day: "2026-12-01", visitors: 0, views: 0, checks: 0, checkers: 0 });
    expect(body.checks).toEqual([
      { label: "own", n: 2 },
      { label: "sample", n: 2 },
    ]);
    expect(body.checkers).toEqual([
      { label: "any", n: 3 },
      { label: "own", n: 1 },
    ]);
    expect(body.pages).toEqual([
      { label: "/", n: 3 },
      { label: "/business", n: 1 },
    ]);
    expect(body.referrers).toEqual([
      { label: "direct or unknown", n: 2 },
      { label: "reddit.com", n: 1 },
    ]);
    expect(body.sources).toEqual([{ label: "x-thread", n: 1 }]);
    expect(body.countries).toEqual([
      { label: "CA", n: 2 },
      { label: "GB", n: 1 },
    ]);
    expect(body.events).toEqual([{ label: "request sent", n: 1 }]);
  });

  it("keeps the period between one day and ninety", async () => {
    expect((await readStats(db, 0, NOON)).days).toHaveLength(30);
    expect((await readStats(db, 1, NOON)).days).toHaveLength(1);
    expect((await readStats(db, 4000, NOON)).days).toHaveLength(90);
    expect((await readStats(db, Number.NaN, NOON)).days).toHaveLength(30);
  });

  it("says so when the database cannot be read", async () => {
    await handleHit(hit({ p: "/" }), db, "CA", NOON);
    db.failing = true;
    const r = await handleStats(stats("the-right-key"), db, "the-right-key", NOON);
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe("unavailable");
  });
});
