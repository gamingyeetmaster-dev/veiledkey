/**
 * Business inquiry endpoint. Written against the standard Request and
 * Response only, so the same handler is served by Next.js
 * (src/app/api/inquiry/route.node.ts) and by the Cloudflare Worker
 * (cloudflare/worker.ts).
 *
 * Delivery is configured with environment variables, first match wins:
 *   INQUIRY_WEBHOOK_URL            POST the inquiry as JSON (Slack workflow, Zapier, Formspree, ...)
 *   RESEND_API_KEY + INQUIRY_TO    send an email through Resend
 * With neither set the endpoint answers 503, in every environment, so the
 * page can point to email instead.
 *
 * The endpoint answers "sent" only when the receiving service's answer is one
 * it recognises as a confirmation (see `confirms` below). Anything else,
 * including an answer that may well mean success but is not on that short
 * list, is reported to the visitor as not delivered. INQUIRY_WEBHOOK_EXPECT
 * names the text a service's confirmation contains when the built-in list
 * does not fit it. Nothing is stored by this application.
 *
 * The in-memory limiter below is a courtesy brake for one server instance.
 * It does not survive a restart and is not shared between instances, and it
 * tells clients apart by one request header (CLIENT_IP_HEADER, x-real-ip by
 * default, cf-connecting-ip on Cloudflare), which is only trustworthy when the
 * hosting platform sets it. Add
 * the platform's own rate limiting to this path in production.
 */
import { containsExtendedPublicKey, findSecret } from "@/engine/secrets";
import { OTHER_WORDLISTS } from "@/engine/wordlists";

/** What INQUIRY_TO has to be: a plain address, or "Name <address>". */
const RECIPIENT_RE = /^(?:[^<>@]*<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/;

const WINDOW_MS = 10 * 60 * 1000;
/** Delivered inquiries allowed per client in one window. */
const MAX_DELIVERED = 5;
/** Requests of any kind allowed per client in one window. */
const MAX_ATTEMPTS = 40;
const MAX_CLIENTS = 5000;
const MAX_BODY_BYTES = 16 * 1024;
/** A person needs at least this long to fill the form in. */
const MIN_FILL_MS = 2500;

const attempts = new Map<string, number[]>();
const delivered = new Map<string, number[]>();

/** How much of a delivery service's answer is read. A longer answer is not a confirmation. */
const MAX_ANSWER_BYTES = 64 * 1024;

/**
 * A mailbox name, then host names made of letters, digits and hyphens, then a
 * top-level domain of letters (or its "xn--" form). Letters of any alphabet
 * are allowed, so internationalised addresses pass.
 */
const EMAIL_RE =
  /^[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+(?:\p{L}{2,63}|xn--[A-Za-z0-9-]{1,59})$/u;
const SIZES = new Set(["Under 100", "100 to 500", "500 to 5,000", "More than 5,000", "Not sure yet"]);
const PLANS = new Set(["Portfolio report", "Treasury assessment", "Something else"]);

/**
 * Characters that must not reach an email or a chat message as typed:
 * control characters (category Cc), invisible formatting characters that can
 * reorder or hide text (Cf), and the Unicode line and paragraph separators
 * (Zl, Zp), which some programs treat as line breaks.
 */
const LINE_BREAKS_RE = /\r\n?|[\n\u0085\p{Zl}\p{Zp}]/gu;
const INVISIBLE_RE = /[\p{Cc}\p{Cf}]/gu;

function bad(status: number, error: string, message: string) {
  return Response.json({ ok: false, error, message }, { status, headers: { "cache-control": "no-store" } });
}

/** A single-line field: no control characters and no line breaks of any kind, so it cannot forge another line. */
function line(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(LINE_BREAKS_RE, " ")
    .replace(/[\t\p{Zs}]/gu, " ")
    .replace(INVISIBLE_RE, "")
    .replace(/ {2,}/g, " ")
    .trim();
  return s.length > max ? null : s;
}

/** A multi-line field: every kind of line break becomes "\n", everything else is treated as in `line`. */
function block(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/\u0000/g, "")
    .replace(LINE_BREAKS_RE, "\u0000")
    .replace(/[\t\p{Zs}]/gu, " ")
    .replace(/[\u0001-\u001f\u007f-\u009f]|\p{Cf}/gu, "")
    .replace(/\u0000/g, "\n")
    .trim();
  return s.length > max ? null : s;
}

/** Chat tools treat <...> as markup (mentions, masked links). Angle brackets and ampersands are sent as entities. */
function forChat(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function recent(map: Map<string, number[]>, key: string, now: number): number[] {
  const list = (map.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length > 0) map.set(key, list);
  else map.delete(key);
  return list;
}

/** Removes one entry made by `record`, for a delivery that did not go through. */
function release(map: Map<string, number[]>, key: string, at: number): void {
  const list = map.get(key);
  if (!list) return;
  const i = list.lastIndexOf(at);
  if (i >= 0) list.splice(i, 1);
  if (list.length === 0) map.delete(key);
}

/** Drops every client's entries that are older than the window, so an address is not kept past it. */
function sweep(now: number): void {
  for (const map of [attempts, delivered]) {
    for (const [key, list] of map) {
      const live = list.filter((t) => now - t < WINDOW_MS);
      if (live.length > 0) map.set(key, live);
      else map.delete(key);
    }
  }
}
// Also on a timer where the host allows one, so entries are cleared even when
// no further request arrives. Cloudflare's runtime refuses timers outside a
// request; there the sweep at the start of every request does the work, and
// the platform discards the whole table when it retires the idle instance.
try {
  const sweeper = setInterval(() => sweep(Date.now()), 30_000);
  sweeper.unref?.();
} catch {
  // No background timers on this host.
}

function record(map: Map<string, number[]>, key: string, now: number): void {
  const list = recent(map, key, now);
  list.push(now);
  map.set(key, list);
  // When the table is full, the clients seen longest ago are dropped, not everyone. Their limit
  // starts again, which is one more reason this limiter is only a courtesy brake.
  while (map.size > MAX_CLIENTS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * The client address, read from one header only. A visitor can send any
 * header they like, so the only one worth reading is the one the hosting
 * platform sets itself and overwrites: x-real-ip on Vercel, cf-connecting-ip
 * behind Cloudflare. CLIENT_IP_HEADER names it; "none" puts every request in
 * one shared bucket, which is the honest setting for a server reached without
 * such a proxy in front.
 */
export function clientKey(request: Request): string {
  const header = (process.env.CLIENT_IP_HEADER || "x-real-ip").trim().toLowerCase();
  // A setting that is not a single header name falls back to the shared bucket instead of failing every request.
  if (header === "none" || !/^[a-z0-9-]+$/.test(header)) return "unknown";
  const first = request.headers.get(header)?.split(",")[0].trim();
  return first ? network(first.slice(0, 64)) : "unknown";
}

/**
 * One subscriber usually holds a whole IPv6 /64, so IPv6 addresses are
 * counted by their first four groups. IPv4 addresses, and anything that does
 * not read as IPv6, are used as they are.
 */
function network(address: string): string {
  const a = address.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!a.includes(":")) return a;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (mapped) return mapped[1];
  const [head, tail] = a.split("::", 2);
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = a.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** Reads a body, stopping as soon as it exceeds the limit. Returns null when it is too large. */
export async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number): Promise<string | null> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Plain acknowledgements, compared with the whole answer: "ok", "1", "Accepted" and the like. */
const ACK_RE =
  /^(?:ok|okay|1|true|yes|accepted|success|successful|succeeded|received|queued|sent|created|delivered|submitted|done|thanks|thank you)[.!]?$/i;
/** A message field that confirms, such as n8n's "Workflow was started". */
const ACK_MESSAGE_RE = /^(?:workflow (?:was|got) started|message (?:sent|received|accepted|queued)|webhook received)[.!]?$/i;
const FAILURE_WORD_RE =
  /error|fail|reject|denied|invalid|unauthori[sz]ed|forbidden|not.?found|time.?out|timed.?out|unavailable|expired|disabled|paused|missing/i;

const YES_KEYS = new Set(["ok", "success", "successful", "succeeded", "delivered", "accepted", "sent", "queued", "received"]);
const STATE_KEYS = new Set(["status", "state", "result", "outcome"]);
const ID_KEYS = new Set(["id", "message_id", "messageid", "request_id", "requestid", "event_id", "eventid"]);
const CODE_KEYS = new Set(["statuscode", "status_code", "httpstatus", "http_status", "code"]);
const ERROR_KEYS = new Set([
  "error", "errors", "err", "fault", "exception", "failed", "failure",
  "errormessage", "error_message", "errmsg", "errortype", "error_type", "errorcode", "error_code", "errcode",
]);

function isAck(v: unknown): boolean {
  return v === true || v === 1 || (typeof v === "string" && ACK_RE.test(v.trim()));
}
function isNo(v: unknown): boolean {
  return v === false || v === 0 || (typeof v === "string" && /^(?:false|0|no|n|fail|failed|failure|error)$/i.test(v.trim()));
}
function isSet(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v).length > 0;
  return true;
}
function httpCode(v: unknown): number {
  return typeof v === "number" ? v : typeof v === "string" && /^\d{3}$/.test(v.trim()) ? Number(v) : NaN;
}

/** True when the top level of a JSON answer carries a success flag, a success status, a message id or a confirming message. */
function jsonAcknowledges(value: object): boolean {
  for (const [key, v] of Object.entries(value)) {
    const k = key.toLowerCase();
    if (YES_KEYS.has(k) && isAck(v)) return true;
    if (STATE_KEYS.has(k) && (isAck(v) || (httpCode(v) >= 200 && httpCode(v) <= 299))) return true;
    if (ID_KEYS.has(k) && (typeof v === "number" || (typeof v === "string" && v.trim() !== ""))) return true;
    if ((k === "message" || k === "msg") && typeof v === "string" && (ACK_RE.test(v.trim()) || ACK_MESSAGE_RE.test(v.trim()))) return true;
    // Google Chat answers with the message it created; WeCom and DingTalk with an error code of zero.
    if (k === "name" && typeof v === "string" && /^spaces\/[^/]+\/messages\//.test(v)) return true;
    if (k === "errcode" && v === 0) return true;
  }
  return false;
}

/** A success flag written as a negative anywhere in the raw answer, which also catches a key that appears twice. */
const NEGATIVE_FLAG_RE =
  /"(?:ok|success|successful|succeeded|delivered|accepted|sent|queued|received)"\s*:\s*(?:false|0\b|"(?:false|0|no|n|fail|failed|failure|error)")/i;

/** True when a JSON answer carries a failure flag at any depth. Key names are compared without regard to case. */
function jsonReportsFailure(root: unknown): boolean {
  const queue: unknown[] = [root];
  for (let i = 0; i < queue.length; i++) {
    const value = queue[i];
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      queue.push(...value);
      continue;
    }
    for (const [key, v] of Object.entries(value)) {
      const k = key.toLowerCase();
      const word = typeof v === "string" ? v.trim() : "";
      if (YES_KEYS.has(k) && isNo(v)) return true;
      if (STATE_KEYS.has(k) && (v === false || v === 0 || FAILURE_WORD_RE.test(word) || httpCode(v) >= 400)) return true;
      if (CODE_KEYS.has(k) && (httpCode(v) >= 400 || FAILURE_WORD_RE.test(word))) return true;
      // An error field that itself says "ok" (as beside an error code of zero) is not a failure.
      if (ERROR_KEYS.has(k) && isSet(v) && !ACK_RE.test(word)) return true;
      if (v !== null && typeof v === "object") queue.push(v);
    }
  }
  return false;
}

/**
 * Decides whether a delivery service's answer is a confirmation. The HTTP
 * status has already been checked; many services answer 200 and put a
 * failure in the body, or answer 200 with a sign-in page, so a 200 alone is
 * not taken as one.
 *
 * Only these count:
 * - an empty body;
 * - a plain acknowledgement that is the whole answer: "ok", "1", "Accepted",
 *   "success" and the like (`ACK_RE`), as text or as a JSON string, `true` or 1;
 * - a JSON object whose top level carries a success flag ("ok": true), a
 *   success status ("status": "success"), a message id ("id": "...") or a
 *   confirming message (`jsonAcknowledges`), and which carries no failure
 *   flag at any depth.
 *
 * Everything else is not a confirmation: an answer that could not be read or
 * is larger than 64 KB, a web page, JSON that does not parse, JSON without a
 * success signal, and any other text, whatever it says.
 *
 * When `expect` is set (INQUIRY_WEBHOOK_EXPECT), none of that applies: the
 * answer is a confirmation only if it contains that text.
 */
function confirms(body: string | null, expect: string | undefined): boolean {
  if (body === null) return false;
  if (expect) return body.includes(expect);
  const text = body.trim();
  if (text === "" || ACK_RE.test(text)) return true;
  if (!/^[[{"]/.test(text)) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (typeof parsed === "string") return ACK_RE.test(parsed.trim());
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  return jsonAcknowledges(parsed) && !jsonReportsFailure(parsed) && !NEGATIVE_FLAG_RE.test(text);
}

/**
 * What became of a delivery attempt. "refused": the service did not take the
 * message (an error status, a redirect). "unconfirmed": it answered 2xx but
 * not with something `confirms` recognises, so the message may or may not
 * have arrived.
 */
type Outcome = "confirmed" | "unconfirmed" | "refused";

async function outcomeOf(r: Response, expect: string | undefined): Promise<Outcome> {
  if (!r.ok || r.redirected) return "refused";
  let body: string | null;
  try {
    body = await readLimited(r.body, MAX_ANSWER_BYTES);
  } catch {
    return "unconfirmed";
  }
  return confirms(body, expect) ? "confirmed" : "unconfirmed";
}

export async function POST(request: Request) {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return bad(415, "unsupported_media_type", "Send JSON.");

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return bad(413, "too_large", "The request is too large.");

  // A browser always names the page a POST came from. It must be this site.
  const origin = request.headers.get("origin");
  if (origin) {
    const allowed = new Set<string>();
    const host = request.headers.get("host");
    if (host) allowed.add(host);
    try {
      // The address the request was sent to, for a runtime that does not pass on a Host header.
      allowed.add(new URL(request.url).host);
    } catch {
      // A request without a usable address adds nothing.
    }
    try {
      if (process.env.NEXT_PUBLIC_SITE_URL) allowed.add(new URL(process.env.NEXT_PUBLIC_SITE_URL).host);
    } catch {
      // A malformed site URL adds nothing to the allowed set.
    }
    let from: string | null = null;
    try {
      from = new URL(origin).host;
    } catch {
      from = null;
    }
    if (!from || !allowed.has(from)) return bad(403, "forbidden", "Cross-site requests are not accepted.");
  }

  const now = Date.now();
  sweep(now);
  const who = clientKey(request);
  if (recent(attempts, who, now).length >= MAX_ATTEMPTS || recent(delivered, who, now).length >= MAX_DELIVERED) {
    return bad(429, "rate_limited", "Too many requests. Try again in a few minutes.");
  }
  record(attempts, who, now);

  let raw: string | null;
  try {
    raw = await readLimited(request.body, MAX_BODY_BYTES);
  } catch {
    return bad(400, "invalid", "The request could not be read.");
  }
  if (raw === null) return bad(413, "too_large", "The request is too large.");

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    body = parsed as Record<string, unknown>;
  } catch {
    return bad(400, "invalid", "The request could not be read.");
  }

  // Automated submissions fill the hidden field or arrive at once. They are
  // refused openly: answering "sent" to a person who tripped a trap by
  // accident would lose their request without telling them.
  if (typeof body.website === "string" && body.website !== "") {
    return bad(400, "rejected", "The request could not be accepted from this form.");
  }
  const elapsed = typeof body.elapsedMs === "number" && Number.isFinite(body.elapsedMs) ? body.elapsedMs : -1;
  if (elapsed < MIN_FILL_MS) {
    return bad(400, "too_fast", "That was sent very quickly. Wait a few seconds and send it again.");
  }

  const name = line(body.name, 120);
  const email = line(body.email, 200);
  const organisation = line(body.organisation, 160);
  const addressCount = line(body.addressCount, 40);
  const plan = line(body.plan, 40);
  const message = block(body.message ?? "", 2000);

  if (!name || !organisation) return bad(400, "invalid", "Enter your name and organisation.");
  if (!email || !EMAIL_RE.test(email)) return bad(400, "invalid", "Enter a valid email address.");
  if (!addressCount || !SIZES.has(addressCount)) return bad(400, "invalid", "Choose how many addresses you have.");
  if (!plan || !PLANS.has(plan)) return bad(400, "invalid", "Choose what you are interested in.");
  if (message === null) return bad(400, "invalid", "The message is too long.");

  // Keys, seed phrases and xpubs must never travel through this form, in any field.
  // Each field is read on its own and then together, with and without the
  // email address, so a secret split across neighbouring fields is found too.
  // Seed phrases are recognised in every BIP-39 language here, not only English.
  const texts = [
    name,
    email,
    organisation,
    message,
    `${name}\n${organisation}\n${message}`,
    `${name}\n${email}\n${organisation}\n${message}`,
  ];
  if (texts.some((t) => findSecret(t, { wordlists: OTHER_WORDLISTS }) !== null)) {
    return bad(
      400,
      "secret",
      "That looks like it contains a private key, a seed phrase or a long hex string that could be one. It was not forwarded. Remove it and send again. If it is something else, such as a transaction ID, leave it out for now and mention it in words.",
    );
  }
  if (texts.some(containsExtendedPublicKey)) {
    return bad(
      400,
      "secret",
      "That looks like it contains an extended public key (xpub). It was not forwarded. Remove it and send again; we will agree a channel for addresses first.",
    );
  }

  const receivedAt = new Date(now).toISOString();
  const webhook = process.env.INQUIRY_WEBHOOK_URL;
  const resendKey = process.env.RESEND_API_KEY;
  const to = (process.env.INQUIRY_TO ?? "").trim();

  // With nowhere to deliver, say so. The endpoint never answers "ok" on its own.
  // A recipient that is not an email address (a key pasted into the wrong
  // setting, for one) is nowhere to deliver either, and is never sent anywhere.
  if (!webhook && !(resendKey && RECIPIENT_RE.test(to))) {
    return bad(503, "not_configured", "The request form is not connected yet.");
  }

  // The slot is taken before delivery starts, with no pause between the check
  // and the record, so requests arriving together cannot all pass the limit.
  if (recent(delivered, who, now).length >= MAX_DELIVERED) {
    return bad(429, "rate_limited", "Too many requests. Try again in a few minutes.");
  }
  record(delivered, who, now);

  let outcome: Outcome;
  try {
    if (webhook) {
      const r = await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          name: forChat(name),
          email: forChat(email),
          organisation: forChat(organisation),
          addressCount,
          plan,
          message: forChat(message),
          receivedAt,
        }),
        // A redirect means the address no longer accepts posts (a login page,
        // a moved endpoint). Following it would turn the POST into a GET and
        // could look like success, so it is not followed: the 3xx answer comes
        // back as it is and counts as a failure. ("manual" rather than "error"
        // because Cloudflare's runtime only offers "error" behind a compatibility flag.)
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      outcome = await outcomeOf(r, process.env.INQUIRY_WEBHOOK_EXPECT || undefined);
    } else {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${resendKey}` },
        body: JSON.stringify({
          // "||", not "??": an empty INQUIRY_FROM, as .env.example ships it, means "not set".
          from: process.env.INQUIRY_FROM || "Inquiries <onboarding@resend.dev>",
          to: [to],
          reply_to: email,
          subject: `Assessment inquiry: ${organisation} (${plan})`,
          // Single-line fields first, one per line; the free-text message last, after a rule it cannot imitate above.
          text: [
            `Name: ${name}`,
            `Email: ${email}`,
            `Organisation: ${organisation}`,
            `Addresses: ${addressCount}`,
            `Interested in: ${plan}`,
            `Received: ${receivedAt}`,
            "",
            "Message (as typed by the sender, below this line):",
            "----------------------------------------",
            message,
          ].join("\n"),
        }),
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      outcome = await outcomeOf(r, undefined);
    }
  } catch {
    outcome = "refused";
  }
  if (outcome !== "confirmed") {
    // A delivery the service refused does not count against the sender. One it
    // answered without confirming may have arrived, so that one still counts.
    if (outcome === "refused") release(delivered, who, now);
    return bad(502, "delivery_failed", "The request could not be delivered. Try again in a moment.");
  }

  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
