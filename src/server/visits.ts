/**
 * Visit counting, kept on this site.
 *
 * A page tells the site's own endpoint (/api/hit) that it was opened: which
 * page, and on the first page of a visit the name of the site the visitor came
 * from and the tag of the link they followed, if it had one. The endpoint adds
 * one to a counter. That is all that is stored:
 *
 *   counts   one row per day, kind and label, holding a number
 *   seen     today's visitors, as numbers made from a hash
 *   salts    today's random value, which those numbers are made with
 *
 * A visitor is counted once a day. To do that without a cookie, the endpoint
 * hashes the visitor's network address and browser name together with a
 * random value that is replaced every day, and keeps the result until the day
 * ends. Yesterday's random value and yesterday's numbers are deleted by a
 * timer shortly after midnight UTC (cloudflare/service.jsonc), and also by the
 * next day's first visit and by any read of the statistics. Once they are
 * gone, nothing links one day's visit to another and nothing stored can be
 * traced to an address. Until then, someone who can read the database could
 * test a guessed address and browser name against the numbers; the privacy
 * page says so, and says that the database provider keeps restore points.
 *
 * When a check finishes, the page also says so: one more message to the same
 * endpoint, holding the single word "own" or "sample" (whether the visitor's
 * own addresses were checked or the built-in sample). The endpoint adds one to
 * the day's checks of that kind and, once a day per visitor, one to the day's
 * count of people who ran a check, and one more to the count of people who ran
 * one on addresses of their own. To do that it stores the visitor's number for
 * the day a second time, marked "c", and a third time, marked "o", for an
 * "own" check; both go when the day's other numbers do. The message never
 * holds an address, how many there were, or anything that was found, and the
 * counter is sent nothing while a check is still running
 * (tests/e2e/visits.spec.ts holds the test).
 *
 * The numbers are a rough picture, not an audit. A program that sets out to
 * look like a browser can add to them. What it can add is bounded: a limit on
 * requests per address, and a limit on how many different site names and tags
 * are kept per day.
 *
 * The store is a Cloudflare D1 database (cloudflare/service.jsonc). The two
 * interfaces below are the part of its API this file uses.
 */
import { COUNTED_PAGES, pageLabel } from "../config/pages";
import { clientKey, readLimited } from "./inquiry";

export interface Statement {
  bind(...values: unknown[]): Statement;
  run(): Promise<{ meta: { changes: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}

/** The pages counted by name. Any other address is counted as "other". */
export const PAGES = COUNTED_PAGES;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, kind, label)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS seen (day TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (day, id)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS salts (day TEXT NOT NULL PRIMARY KEY, salt TEXT NOT NULL) WITHOUT ROWID",
];

/** Programs that load pages without a person reading them. */
const AUTOMATED =
  /bot|crawl|spider|slurp|preview|scan|monitor|headless|lighthouse|pingdom|curl|wget|python|httpclient|go-http|java\/|node|axios|okhttp|postman/i;

/** A host name with a top-level domain that starts with a letter: not an IP address, not dots and hyphens alone. */
const HOST_NAME = /^(?=.{4,80}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,22}[a-z0-9]$/;
const TAG = /^[a-z0-9-]{1,24}$/;
/** The label that names and tags past the day's limit are counted under, so it cannot be used as a tag. */
const OVERFLOW = "other";

const MAX_BODY = 600;
const DAY_MS = 86_400_000;
/** Page views accepted from one address. A person reading the site stays far below both. */
const MAX_PER_MINUTE = 60;
const MAX_PER_HOUR = 600;
const MAX_TRACKED = 5000;
/** Different site names and tags kept per day. Past this they are counted together as "other". */
const MAX_REFERRERS_PER_DAY = 200;
const MAX_TAGS_PER_DAY = 100;
/** Daily totals older than this are deleted. */
const KEEP_DAYS = 400;
const MAX_STATS_DAYS = 90;
const MAX_RANKED = 50;
export const MIN_KEY_LENGTH = 12;
const MAX_WRONG_KEYS = 10;
const WRONG_KEY_WINDOW_MS = 10 * 60_000;

/** A count per address inside a window of time. Entries past their window are dropped as requests arrive. */
interface Limiter {
  windowMs: number;
  entries: Map<string, { from: number; n: number }>;
}
const limiter = (windowMs: number): Limiter => ({ windowMs, entries: new Map() });

// Working memory of one server instance. Nothing here is written anywhere.
let ready = false;
let salt: { day: string; value: string } | null = null;
const perMinute = limiter(60_000);
const perHour = limiter(60 * 60_000);
const wrongKeys = limiter(WRONG_KEY_WINDOW_MS);

/** For tests: forget everything held in working memory. */
export function resetVisits(): void {
  ready = false;
  salt = null;
  for (const l of [perMinute, perHour, wrongKeys]) l.entries.clear();
}

/** For tests: how many addresses are held in working memory. */
export function addressesHeld(): number {
  return perMinute.entries.size + perHour.entries.size + wrongKeys.entries.size;
}

/**
 * Every limiter forgets the addresses whose window has passed. The Worker
 * calls this at the start of every request it handles, whichever endpoint the
 * request is for (cloudflare/worker.ts), and so do the handlers and the daily
 * timer here. The privacy page's sentence about working memory rests on it.
 * Each limiter holds at most MAX_TRACKED addresses, so this stays cheap.
 */
export function forgetExpired(now = Date.now()): void {
  for (const l of [perMinute, perHour, wrongKeys]) {
    for (const [key, entry] of l.entries) {
      if (now - entry.from >= l.windowMs) l.entries.delete(key);
    }
  }
}

/** Adds one for this address and returns its count in the current window. */
function count(l: Limiter, key: string, now: number): number {
  const entry = l.entries.get(key);
  if (!entry || now - entry.from >= l.windowMs) {
    if (l.entries.size >= MAX_TRACKED) l.entries.clear();
    l.entries.set(key, { from: now, n: 1 });
    return 1;
  }
  entry.n += 1;
  return entry.n;
}

/** Takes back one `count`. An address whose count returns to nothing is no longer held. */
function uncount(l: Limiter, key: string): void {
  const entry = l.entries.get(key);
  if (!entry) return;
  entry.n -= 1;
  if (entry.n <= 0) l.entries.delete(key);
}

const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Makes the tables if they are missing. Each request does this for itself
 * until one has succeeded: a promise shared between requests can be left
 * unsettled on Cloudflare when the request that started it ends first.
 */
async function prepared(db: Database): Promise<void> {
  if (ready) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready = true;
}

/** Deletes every earlier day's random value and visitor numbers, and daily totals past their keeping time. */
const tidying = (db: Database, now: number) => [
  db.prepare("DELETE FROM salts WHERE day < ?").bind(dayOf(now)),
  db.prepare("DELETE FROM seen WHERE day < ?").bind(dayOf(now)),
  db.prepare("DELETE FROM counts WHERE day < ?").bind(dayOf(now - KEEP_DAYS * DAY_MS)),
];

/** Run by the daily timer, so the deletion does not wait for a visitor. */
export async function tidy(db: Database, now = Date.now()): Promise<void> {
  if (salt && salt.day < dayOf(now)) salt = null;
  forgetExpired(now);
  await prepared(db);
  await db.batch(tidying(db, now));
}

/** Today's random value. Starting a new day deletes the days before. */
async function saltFor(db: Database, now: number): Promise<string> {
  const day = dayOf(now);
  if (salt?.day === day) return salt.value;
  salt = null;
  const fresh = hex(crypto.getRandomValues(new Uint8Array(16)));
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)").bind(day, fresh),
    ...tidying(db, now),
  ]);
  const { results } = await db.prepare("SELECT salt FROM salts WHERE day = ?").bind(day).all<{ salt: string }>();
  const value = results[0]?.salt ?? fresh;
  salt = { day, value };
  return value;
}

const bump = (db: Database, day: string, kind: string, label: string) =>
  db
    .prepare(
      "INSERT INTO counts (day, kind, label, n) VALUES (?, ?, ?, 1) ON CONFLICT (day, kind, label) DO UPDATE SET n = n + 1",
    )
    .bind(day, kind, label);

/** True in SQL when this visitor has not been counted today. */
const NOT_SEEN = "NOT EXISTS (SELECT 1 FROM seen WHERE day = ? AND id = ?)";

/** Adds one, but only for a visitor not yet counted today. The check and the count are one statement. */
const bumpIfNew = (db: Database, day: string, kind: string, label: string, id: string) =>
  db
    .prepare(
      `INSERT INTO counts (day, kind, label, n)
       SELECT ?, ?, ?, 1 WHERE ${NOT_SEEN}
       ON CONFLICT (day, kind, label) DO UPDATE SET n = n + 1`,
    )
    .bind(day, kind, label, day, id);

/**
 * Adds one for a label a visitor's browser supplies. Once a day has `most`
 * different labels of this kind, a new one is counted under "other", so
 * made-up names cannot fill the table. Given a visitor's number, it counts
 * only if that visitor has not been counted today.
 */
const bumpNamed = (db: Database, day: string, kind: string, label: string, most: number, newVisitor?: string) =>
  db
    .prepare(
      `INSERT INTO counts (day, kind, label, n)
       SELECT ?, ?,
         CASE WHEN EXISTS (SELECT 1 FROM counts WHERE day = ? AND kind = ? AND label = ?)
                OR (SELECT COUNT(*) FROM counts WHERE day = ? AND kind = ?) < ?
              THEN ? ELSE '${OVERFLOW}' END,
         1
       WHERE ${newVisitor ? NOT_SEEN : "true"}
       ON CONFLICT (day, kind, label) DO UPDATE SET n = n + 1`,
    )
    .bind(day, kind, day, kind, label, day, kind, most, label, ...(newVisitor ? [day, newVisitor] : []));

export interface Hit {
  path: string;
  referrer: string | null;
  source: string | null;
}

/** What a finished check says about itself: whose addresses they were, and nothing else. */
export type Check = "own" | "sample";

function parseBody(text: string): Record<string, unknown> | null {
  if (text.length === 0 || text.length > MAX_BODY) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

/**
 * Reads the report of a finished check: exactly {"c":"own"} or {"c":"sample"}.
 * A message with anything else in it is dropped whole, so nothing about the
 * addresses can ride along with it.
 */
export function parseCheck(text: string): Check | null {
  const body = parseBody(text);
  if (!body) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "c") return null;
  return body.c === "own" || body.c === "sample" ? body.c : null;
}

const bareHost = (host: string) =>
  host
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.$/, "")
    .replace(/^www\./, "");

/** Reads what a page sent. Anything that is not exactly the expected shape is dropped. */
export function parseHit(text: string, ownHost: string): Hit | null {
  const body = parseBody(text);
  if (!body) return null;
  // A message about a check is never also read as a page view.
  if ("c" in body) return null;
  const { p, r, v } = body;
  if (typeof p !== "string") return null;
  const path = p === "other" ? "other" : p.startsWith("/") ? pageLabel(p) : null;
  if (!path) return null;

  let referrer: string | null = null;
  if (typeof r === "string" && r.length <= 90) {
    const host = bareHost(r);
    if (HOST_NAME.test(host) && host !== bareHost(ownHost)) referrer = host;
  }
  const tag = typeof v === "string" ? v.toLowerCase() : "";
  return { path, referrer, source: TAG.test(tag) && tag !== OVERFLOW ? tag : null };
}

/** Today's number for a visitor: a hash of the day's random value, their address and their browser's name. */
async function visitorId(db: Database, visitor: { who: string; agent: string }, now: number): Promise<string> {
  const todaysSalt = await saltFor(db, now);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${todaysSalt}\n${visitor.who}\n${visitor.agent}`),
  );
  return hex(new Uint8Array(digest).slice(0, 8));
}

/**
 * Adds one finished check, and one person who ran a check if this visitor has
 * not run one today. People who checked addresses of their own are also
 * counted separately from people who only ran the sample.
 *
 * The visitor's number is kept a second time with a letter in front ("c" for
 * any check, "o" for a check of their own addresses), which is how the same
 * table can tell "has visited today" from "has run a check today". It is
 * deleted with the rest of the day's numbers.
 */
export async function recordCheck(
  db: Database,
  check: Check,
  visitor: { who: string; agent: string },
  now = Date.now(),
): Promise<void> {
  await prepared(db);
  const day = dayOf(now);
  const id = await visitorId(db, visitor, now);
  const seen = (mark: string) => db.prepare("INSERT OR IGNORE INTO seen (day, id) VALUES (?, ?)").bind(day, mark);
  await db.batch([
    bump(db, day, "check", check),
    bumpIfNew(db, day, "checkers", "any", `c${id}`),
    seen(`c${id}`),
    ...(check === "own" ? [bumpIfNew(db, day, "checkers", "own", `o${id}`), seen(`o${id}`)] : []),
  ]);
}

/**
 * Adds one page view; one arrival for the link's tag, if it had one; and one
 * visitor, with their country and where they came from, if this visitor has
 * not been seen today.
 */
export async function recordVisit(
  db: Database,
  hit: Hit,
  visitor: { who: string; agent: string; country: string | null },
  now = Date.now(),
): Promise<void> {
  await prepared(db);
  const day = dayOf(now);
  const id = await visitorId(db, visitor, now);

  const country = visitor.country && /^[A-Z][A-Z0-9]$/.test(visitor.country) ? visitor.country : "unknown";
  // The database runs a group of statements as one transaction: all of it
  // happens or none of it does. The three in the middle count once per visitor
  // per day. Each does nothing if the visitor is already in `seen`, and the
  // visitor is added to `seen` after them, so a visitor is never marked as
  // counted without having been counted.
  await db.batch([
    bump(db, day, "page", hit.path),
    ...(hit.source ? [bumpNamed(db, day, "source", hit.source, MAX_TAGS_PER_DAY)] : []),
    bumpIfNew(db, day, "visitors", "", id),
    bumpIfNew(db, day, "country", country, id),
    bumpNamed(db, day, "referrer", hit.referrer ?? "direct or unknown", MAX_REFERRERS_PER_DAY, id),
    db.prepare("INSERT OR IGNORE INTO seen (day, id) VALUES (?, ?)").bind(day, id),
  ]);
}

/** Adds one to a named event for today, for example a request form that was delivered. */
export async function countEvent(db: Database, name: string, now = Date.now()): Promise<void> {
  await prepared(db);
  await bump(db, dayOf(now), "event", name).run();
}

const NO_CONTENT = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });

/**
 * POST /api/hit. Always answers 204 with nothing in it, whether or not the
 * visit was counted, so a page never shows an error because of counting.
 */
export async function handleHit(
  request: Request,
  db: Database | undefined,
  country: string | null,
  now = Date.now(),
): Promise<Response> {
  forgetExpired(now);
  if (!db) return NO_CONTENT();
  // Browsers say where a request came from in a header that a page cannot set. Only this site's own pages count.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return NO_CONTENT();
  const agent = (request.headers.get("user-agent") ?? "").slice(0, 300);
  if (!agent || AUTOMATED.test(agent)) return NO_CONTENT();
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY) return NO_CONTENT();

  const who = clientKey(request);
  const lastMinute = count(perMinute, who, now);
  const lastHour = count(perHour, who, now);
  if (lastMinute > MAX_PER_MINUTE || lastHour > MAX_PER_HOUR) return NO_CONTENT();

  let hit: Hit | null = null;
  let check: Check | null = null;
  try {
    // Read with a limit of its own: a body can arrive without saying how long it is.
    const text = await readLimited(request.body, MAX_BODY);
    if (text !== null) {
      check = parseCheck(text);
      if (!check) hit = parseHit(text, new URL(request.url).host);
    }
  } catch {
    hit = null;
    check = null;
  }
  try {
    if (check) await recordCheck(db, check, { who, agent }, now);
    else if (hit) await recordVisit(db, hit, { who, agent, country }, now);
  } catch {
    // The store being unavailable or over its daily allowance must not affect the page.
  }
  return NO_CONTENT();
}

export interface Stats {
  ok: true;
  /** Days are counted in UTC. */
  from: string;
  to: string;
  /** `checks` is every finished check; `checkers` is people who ran at least one, counted once a day. */
  days: { day: string; visitors: number; views: number; checks: number; checkers: number }[];
  pages: { label: string; n: number }[];
  referrers: { label: string; n: number }[];
  sources: { label: string; n: number }[];
  countries: { label: string; n: number }[];
  events: { label: string; n: number }[];
  /** Finished checks, by whose addresses they were: "own" or "sample". */
  checks: { label: string; n: number }[];
  /** People who ran a check, once a day: "any" check, and "own" for those who checked their own addresses. */
  checkers: { label: string; n: number }[];
}

/** The counters for the last `span` days, today included, added up for the stats page. */
export async function readStats(db: Database, span: number, now = Date.now()): Promise<Stats> {
  await prepared(db);
  // Reading the numbers also clears earlier days' visitor numbers, if the timer has not yet.
  await db.batch(tidying(db, now)).catch(() => undefined);

  const length = Math.min(MAX_STATS_DAYS, Math.max(1, Math.floor(span) || 30));
  const dayList = Array.from({ length }, (_, i) => dayOf(now - (length - 1 - i) * DAY_MS));
  const from = dayList[0];
  const to = dayList[dayList.length - 1];

  // The database adds up, so the work here does not grow with what is stored.
  const ranked = async (kind: string) => {
    const { results } = await db
      .prepare(
        `SELECT label, SUM(n) AS total FROM counts WHERE day >= ? AND day <= ? AND kind = ?
         GROUP BY label ORDER BY total DESC, label ASC LIMIT ${MAX_RANKED}`,
      )
      .bind(from, to, kind)
      .all<{ label: string; total: number }>();
    return results.map((row) => ({ label: String(row.label), n: Number(row.total) || 0 }));
  };
  const [daily, pages, referrers, sources, countries, events, checks, checkers] = await Promise.all([
    db
      .prepare(
        `SELECT day, kind, SUM(n) AS total FROM counts
         WHERE day >= ? AND day <= ?
           AND (kind IN ('page', 'visitors', 'check') OR (kind = 'checkers' AND label = 'any'))
         GROUP BY day, kind`,
      )
      .bind(from, to)
      .all<{ day: string; kind: string; total: number }>(),
    ranked("page"),
    ranked("referrer"),
    ranked("source"),
    ranked("country"),
    ranked("event"),
    ranked("check"),
    ranked("checkers"),
  ]);

  const perDay = new Map(dayList.map((day) => [day, { day, visitors: 0, views: 0, checks: 0, checkers: 0 }]));
  for (const row of daily.results) {
    const entry = perDay.get(row.day);
    if (!entry) continue;
    const total = Number(row.total) || 0;
    if (row.kind === "page") entry.views = total;
    if (row.kind === "visitors") entry.visitors = total;
    if (row.kind === "check") entry.checks = total;
    if (row.kind === "checkers") entry.checkers = total;
  }
  return { ok: true, from, to, days: [...perDay.values()], pages, referrers, sources, countries, events, checks, checkers };
}

function refuse(status: number, error: string, message: string): Response {
  return Response.json({ ok: false, error, message }, { status, headers: { "cache-control": "no-store" } });
}

async function sameText(a: string, b: string): Promise<boolean> {
  // Both are hashed first, so the comparison takes the same time whatever was sent.
  const encoder = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
  return difference === 0;
}

/**
 * GET /api/stats?days=30, for the owner. The key is the STATS_KEY secret,
 * sent as "Authorization: Bearer <key>". Without a key set on the server the
 * endpoint says so and gives nothing.
 *
 * Ten wrong keys from one address inside ten minutes close the endpoint to
 * that address until those ten minutes are up. Only a key that could have
 * been right counts as a wrong one: a request with no key, which any page on
 * the web can make a browser send, does not, so nobody can lock the owner out
 * that way.
 */
export async function handleStats(
  request: Request,
  db: Database | undefined,
  key: string,
  now = Date.now(),
): Promise<Response> {
  forgetExpired(now);
  if (!db || !key) return refuse(503, "not_configured", "Visit statistics are not set up on this site yet.");
  if (key.length < MIN_KEY_LENGTH) {
    return refuse(
      503,
      "key_too_short",
      `The statistics key set on the server is shorter than ${MIN_KEY_LENGTH} characters. Set a longer one.`,
    );
  }
  const who = clientKey(request);
  const failures = wrongKeys.entries.get(who);
  if (failures && now - failures.from < WRONG_KEY_WINDOW_MS && failures.n >= MAX_WRONG_KEYS) {
    return refuse(429, "rate_limited", "Too many wrong keys. Try again in a few minutes.");
  }
  const sent = /^Bearer ([\x21-\x7e]{1,200})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!sent) return refuse(401, "key_required", "Enter the statistics key.");
  if (sent.length < MIN_KEY_LENGTH) return refuse(401, "wrong_key", "That key is not right.");
  // Counted as a wrong key before it is compared, and taken back if it turns
  // out right. Counting afterwards would let any number of keys sent at the
  // same moment all be compared before the first of them had been counted.
  count(wrongKeys, who, now);
  if (!(await sameText(sent, key))) return refuse(401, "wrong_key", "That key is not right.");
  uncount(wrongKeys, who);
  try {
    const span = Number(new URL(request.url).searchParams.get("days") ?? 30);
    return Response.json(await readStats(db, span, now), { headers: { "cache-control": "no-store" } });
  } catch {
    return refuse(503, "unavailable", "The numbers could not be read just now. Try again in a moment.");
  }
}
