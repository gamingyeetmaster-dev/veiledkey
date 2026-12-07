/**
 * The business inquiry endpoint, called directly. Delivery is replaced by a
 * recording stand-in for the webhook or the email API.
 */
import { entropyToMnemonic } from "@scure/bip39";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../src/server/inquiry.ts";
import { OTHER_WORDLISTS } from "../../src/engine/wordlists.ts";

const valid = () => ({
  name: "Test Person",
  email: "test.person@example.org",
  organisation: "Example Treasury Ltd",
  addressCount: "100 to 500",
  plan: "Portfolio report",
  message: "We would like a quote.",
  website: "",
  elapsedMs: 10_000,
});

let n = 0;
/** A distinct client per request unless one is given, so the limiter never couples tests. */
function post(data: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  return POST(
    new Request("https://veiledkey.example/api/inquiry", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": `198.51.100.${(n += 1)}`, ...headers },
      body,
    }),
  );
}

interface Sent {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
  redirect: RequestInit["redirect"];
}
let sent: Sent[];
let reply: () => Response | Promise<Response>;

beforeEach(() => {
  sent = [];
  reply = () => new Response("ok");
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    sent.push({
      url: String(url),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      headers: init?.headers as Record<string, string>,
      redirect: init?.redirect,
    });
    return reply();
  });
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("INQUIRY_WEBHOOK_URL", "https://hooks.example/inquiry");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("INQUIRY_TO", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://veiledkey.example");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what the endpoint accepts", () => {
  it("delivers a valid inquiry and only then reports success", async () => {
    const r = await post(valid());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(sent.length).toBe(1);
    expect(sent[0].url).toBe("https://hooks.example/inquiry");
    expect(sent[0].body).toMatchObject({ name: "Test Person", organisation: "Example Treasury Ltd", plan: "Portfolio report" });
    // The traps' own fields are not forwarded.
    expect(sent[0].body).not.toHaveProperty("website");
    expect(sent[0].body).not.toHaveProperty("elapsedMs");
  });

  it("accepts only JSON", async () => {
    expect((await post("hello", { "content-type": "text/plain" })).status).toBe(415);
    expect((await post(valid(), { "content-type": "application/json-patch+json" })).status).toBe(415);
    expect((await post(valid(), { "content-type": "application/json; charset=utf-8" })).status).toBe(200);
  });

  it("refuses posts from another site, and accepts its own", async () => {
    expect((await post(valid(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(valid(), { origin: "null" })).status).toBe(403);
    expect((await post(valid(), { origin: "https://veiledkey.example" })).status).toBe(200);
  });

  it("refuses malformed and oversized bodies", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post([1, 2, 3])).status).toBe(400);
    expect((await post({ ...valid(), message: "x".repeat(20_000) })).status).toBe(413);
    // 6,000 three-byte characters are 18 KB on the wire although only 6,000 characters long.
    expect((await post({ ...valid(), message: "€".repeat(6000) })).status).toBe(413);
    expect(sent.length).toBe(0);
  });

  it("validates every field", async () => {
    for (const [patch, text] of [
      [{ name: "" }, /name and organisation/],
      [{ organisation: 42 }, /name and organisation/],
      [{ email: "not-an-email" }, /valid email/],
      [{ email: "a@b.example\r\nBcc: x@y.example" }, /valid email/],
      [{ addressCount: "a few" }, /how many addresses/],
      [{ plan: "Free money" }, /interested in/],
      [{ message: "y".repeat(2001) }, /too long/],
    ] as const) {
      const r = await post({ ...valid(), ...patch });
      expect(r.status, JSON.stringify(patch).slice(0, 40)).toBe(400);
      expect((await r.json()).message).toMatch(text);
    }
    expect(sent.length).toBe(0);
  });
});

describe("secrets are never forwarded, whichever field they are in", () => {
  const wif = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"; // published test vector
  const seed = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  const hex = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";
  const xprv =
    "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
  const xpub =
    "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";

  it.each([
    ["a key in the message", { message: `our key is ${wif}` }],
    ["a key in the name", { name: wif }],
    ["a key in the organisation", { organisation: `Acme ${wif}` }],
    ["a seed phrase", { message: `words: ${seed}` }],
    ["a seed phrase, comma-separated", { message: seed.split(" ").join(", ") }],
    ["a seed phrase, capitalised", { message: seed.replace(/\b[a-z]/g, (c) => c.toUpperCase()) }],
    ["a seed phrase, upper case", { message: seed.toUpperCase() }],
    ["a seed phrase, numbered", { message: seed.split(" ").map((w, i) => `${i + 1}. ${w}`).join("\n") }],
    ["a raw hex key", { message: hex }],
    ["an extended private key", { message: xprv }],
    ["an extended private key with another prefix", { message: "Zprv" + xprv.slice(4) }],
    ["an extended private key glued to a word", { message: "key" + xprv }],
    ["an extended public key", { message: `our wallet: ${xpub}` }],
    ["a key used as the email name", { email: `${wif}@example.org` }],
    ["a key in the email domain", { email: `me@${wif}.example.org` }],
    ["a key wrapped across lines", { message: `${wif.slice(0, 26)}\n${wif.slice(26)}` }],
    ["a key hidden behind zero-width characters", { message: wif.split("").join("\u200b") }],
    ["a raw hex key in groups", { message: (hex.match(/.{1,8}/g) ?? []).join(" ") }],
  ])("%s", async (_, patch) => {
    const r = await post({ ...valid(), ...patch });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("secret");
    expect(sent.length).toBe(0);
  });

  it("a seed phrase in any of the nine other BIP-39 languages", async () => {
    for (const [i, list] of OTHER_WORDLISTS.entries()) {
      const entropy = Uint8Array.from({ length: 16 }, (_, k) => (k * 37 + i * 11 + 5) & 0xff);
      const phrase = entropyToMnemonic(entropy, list as string[]);
      const r = await post({ ...valid(), message: `Para la copia: ${phrase}` });
      expect(r.status, phrase.slice(0, 20)).toBe(400);
      expect((await r.json()).error).toBe("secret");
    }
    expect(sent.length).toBe(0);
  });

  it("ordinary messages in other languages are delivered", async () => {
    const messages = [
      "ビットコインの保有アドレスについて見積もりをお願いします。約五百件のアドレスがあります。",
      "我们公司持有大约五百个比特币地址，希望了解投资组合报告的价格和交付时间。",
      "저희 회사는 약 오백 개의 비트코인 주소를 보유하고 있으며 보고서의 가격과 일정에 대해 알고 싶습니다.",
      "Nuestra empresa mantiene unas quinientas direcciones y queremos un presupuesto para el informe de cartera.",
    ];
    for (const message of messages) {
      expect((await post({ ...valid(), message })).status, message.slice(0, 12)).toBe(200);
    }
    expect(sent.length).toBe(messages.length);
  });

  it("an ordinary message is not mistaken for one", async () => {
    for (const message of [
      "Hello, please send the quote for our cold wallet review and the full report when ready. Thanks",
      "Please send me a quote for five hundred addresses by next week",
      "We hold roughly 1,200 addresses across three custodians and want the treasury assessment before our March board meeting.",
    ]) {
      expect((await post({ ...valid(), message })).status, message.slice(0, 30)).toBe(200);
    }
    expect(sent.length).toBe(3);
  });
});

describe("a tripped trap is not answered with a false success", () => {
  it("a filled hidden field is refused openly", async () => {
    const r = await post({ ...valid(), website: "http://spam.example" });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("rejected");
    expect(sent.length).toBe(0);
  });

  it("an instant or untimed submission is refused openly", async () => {
    for (const patch of [{ elapsedMs: 100 }, { elapsedMs: undefined }, { elapsedMs: "10000" }, { elapsedMs: Number.NaN }]) {
      const r = await post({ ...valid(), ...patch });
      expect(r.status).toBe(400);
      expect((await r.json()).error).toBe("too_fast");
    }
    expect(sent.length).toBe(0);
  });

  it("a wall-clock timestamp from the old form does not pass", async () => {
    const { elapsedMs: _unused, ...rest } = valid();
    void _unused;
    const r = await post({ ...rest, startedAt: Date.now() - 10_000 });
    expect(r.status).toBe(400);
  });
});

describe("delivery", () => {
  it("reports a failed webhook as a failure", async () => {
    reply = () => new Response("nope", { status: 500 });
    const r = await post(valid());
    expect(r.status).toBe(502);
    expect((await r.json()).ok).toBe(false);
  });

  it("reports a webhook that answers 200 with an error in the body as a failure", async () => {
    reply = () => new Response(JSON.stringify({ ok: false, error: "channel_not_found" }));
    expect((await post(valid())).status).toBe(502);
    reply = () => new Response(JSON.stringify({ error: "invalid_payload" }));
    expect((await post(valid())).status).toBe(502);
    reply = () => new Response(JSON.stringify({ ok: true }));
    expect((await post(valid())).status).toBe(200);
  });

  it("says so when no delivery channel is configured", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    const r = await post(valid());
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe("not_configured");
    expect(sent.length).toBe(0);
  });

  it("a recipient that is not an email address is not a delivery channel", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    for (const to of ["re_a_key_pasted_into_the_wrong_setting", "inbox", "inbox@", "@example.org", "two words@example.org", " "]) {
      vi.stubEnv("INQUIRY_TO", to);
      const r = await post(valid());
      expect(r.status, to).toBe(503);
      expect((await r.json()).error, to).toBe("not_configured");
    }
    expect(sent.length).toBe(0);
    for (const to of ["inbox@example.org", " inbox@example.org ", "Inquiries <inbox@example.org>"]) {
      vi.stubEnv("INQUIRY_TO", to);
      expect((await post(valid())).status, to).toBe(200);
    }
    expect(sent.map((s) => s.body.to)).toEqual([["inbox@example.org"], ["inbox@example.org"], ["Inquiries <inbox@example.org>"]]);
  });

  it("an empty INQUIRY_FROM means the default sender, not an empty one", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("INQUIRY_TO", "inbox@example.org");
    vi.stubEnv("INQUIRY_FROM", "");
    expect((await post(valid())).status).toBe(200);
    expect(sent[0].body.from).toBe("Inquiries <onboarding@resend.dev>");
    vi.stubEnv("INQUIRY_FROM", "Veiledkey <inquiries@veiledkey.example>");
    expect((await post(valid())).status).toBe(200);
    expect(sent[1].body.from).toBe("Veiledkey <inquiries@veiledkey.example>");
  });

  it("never answers 'sent' without a delivery channel, in any environment", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    for (const env of ["development", "test", "production"]) {
      vi.stubEnv("NODE_ENV", env);
      const r = await post(valid());
      expect(r.status, env).toBe(503);
      expect((await r.json()).ok).toBe(false);
    }
    // An email key without a recipient is not a channel either.
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    expect((await post(valid())).status).toBe(503);
    expect(sent.length).toBe(0);
  });

  it("does not follow a redirect, which would otherwise look like a delivery", async () => {
    // fetch is told to hand back a redirect as it is ("manual" works on every
    // host the site runs on; Cloudflare's runtime has no "error" mode)...
    expect((await post(valid())).status).toBe(200);
    expect(sent[0].redirect).toBe("manual");
    // ...and the 3xx answer that comes back is reported as a failure.
    for (const status of [301, 302, 303, 307, 308]) {
      reply = () => new Response(null, { status, headers: { location: "https://example.org/login" } });
      const moved = await post(valid());
      expect(moved.status, String(status)).toBe(502);
      expect((await moved.json()).error).toBe("delivery_failed");
    }
    // So is a fetch that fails outright.
    reply = () => {
      throw new TypeError("fetch failed");
    };
    const r = await post(valid());
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe("delivery_failed");
    // A response that says it was redirected is a failure too, whatever its status.
    reply = () => Object.defineProperty(new Response("<html>Sign in</html>"), "redirected", { value: true });
    expect((await post(valid())).status).toBe(502);
  });

  it("uses the same rule for the email service", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("INQUIRY_TO", "inbox@example.org");
    expect((await post(valid())).status).toBe(200);
    expect(sent[0].redirect).toBe("manual");
    reply = () => new Response(null, { status: 307, headers: { location: "https://example.org/" } });
    expect((await post(valid())).status).toBe(502);
  });

  it("reads the other ways a service reports failure inside a 200", async () => {
    for (const failure of [
      { status: "error", message: "workflow disabled" },
      { status: "failed" },
      { errors: [{ message: "invalid channel" }] },
      { success: false },
      { error: { code: 404, message: "not found" } },
    ]) {
      reply = () => new Response(JSON.stringify(failure));
      expect((await post(valid())).status, JSON.stringify(failure)).toBe(502);
    }
    for (const success of [{ status: "ok" }, { status: "success", errors: [] }, { ok: true, error: null }, { id: "abc" }]) {
      reply = () => new Response(JSON.stringify(success));
      expect((await post(valid())).status, JSON.stringify(success)).toBe(200);
    }
  });

  it("removes every kind of line break and invisible character from single-line fields", async () => {
    const r = await post({
      ...valid(),
      name: "Ann\u2028Example\u2029Jr\u0085III\u200b\ufeff",
      organisation: "Acme\u2028Email: attacker@example.net\u000bLtd\u000c",
      message: "first\u2028second\u2029third\u0085fourth\u200b\u202e",
    });
    expect(r.status).toBe(200);
    const b = sent[0].body as Record<string, string>;
    expect(b.name).toBe("Ann Example Jr III");
    expect(b.organisation).toBe("Acme Email: attacker@example.netLtd");
    expect(b.message).toBe("first\nsecond\nthird\nfourth");
    for (const v of [b.name, b.organisation]) expect(v).not.toMatch(/[\n\r\u0085\u2028\u2029\p{Cc}\p{Cf}]/u);
    expect(b.message).not.toMatch(/[\r\u0085\u2028\u2029\p{Cf}]/u);
  });

  it("strips line breaks, control and text-direction characters, and neutralises chat markup", async () => {
    const r = await post({
      ...valid(),
      name: "Ann‮ Example\u0007",
      organisation: "Acme\r\nBcc: someone@example.net\r\nemail: attacker@example.net",
      message: "<!channel> <https://phish.example|Open the signed quote>‮ &co\r\nsecond line",
    });
    expect(r.status).toBe(200);
    const b = sent[0].body as Record<string, string>;
    expect(b.name).toBe("Ann Example");
    expect(b.organisation).toBe("Acme Bcc: someone@example.net email: attacker@example.net");
    expect(b.organisation).not.toMatch(/[\r\n]/);
    expect(b.message).toBe("&lt;!channel&gt; &lt;https://phish.example|Open the signed quote&gt; &amp;co\nsecond line");
    expect(JSON.stringify(b)).not.toMatch(/\\u202e/i);
  });

  it("builds the email so that no field can forge a header or another field", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("INQUIRY_TO", "inbox@example.org");
    const r = await post({
      ...valid(),
      organisation: "Acme\r\nBcc: someone@example.net",
      message: "Email: attacker@example.net\nName: Somebody Else",
    });
    expect(r.status).toBe(200);
    expect(sent[0].url).toBe("https://api.resend.com/emails");
    expect(sent[0].headers.authorization).toBe("Bearer re_test_key");
    const mail = sent[0].body as { subject: string; text: string; to: string[]; reply_to: string };
    expect(mail.to).toEqual(["inbox@example.org"]);
    expect(mail.reply_to).toBe("test.person@example.org");
    expect(mail.subject).not.toMatch(/[\r\n]/);
    const lines = mail.text.split("\n");
    expect(lines[1]).toBe("Email: test.person@example.org");
    expect(lines[2]).toBe("Organisation: Acme Bcc: someone@example.net");
    // Whatever the sender typed sits below the rule, clearly marked as theirs.
    const rule = lines.indexOf("----------------------------------------");
    expect(rule).toBeGreaterThan(5);
    expect(lines.indexOf("Email: attacker@example.net")).toBeGreaterThan(rule);
  });
});

describe("rate limiting", () => {
  it("stops a client after five delivered inquiries in the window", async () => {
    const headers = { "x-real-ip": "203.0.113.50" };
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await post(valid(), headers)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect(sent.length).toBe(5);
  });

  it("holds to the limit when many requests arrive at the same moment", async () => {
    // Delivery takes a while, so every request is past the first check before any has finished.
    reply = () => new Promise((resolve) => setTimeout(() => resolve(new Response("ok")), 20));
    const headers = { "x-real-ip": "203.0.113.60" };
    const statuses = await Promise.all(Array.from({ length: 30 }, async () => (await post(valid(), headers)).status));
    expect(statuses.filter((x) => x === 200)).toHaveLength(5);
    expect(statuses.filter((x) => x === 429)).toHaveLength(25);
    expect(sent.length).toBe(5);
  });

  it("a delivery that failed does not count against the sender", async () => {
    const headers = { "x-real-ip": "203.0.113.61" };
    reply = () => new Response("down", { status: 500 });
    for (let i = 0; i < 6; i++) expect((await post(valid(), headers)).status).toBe(502);
    reply = () => new Response("ok");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await post(valid(), headers)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("forgets a client once its entries are older than the window", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const headers = { "x-real-ip": "203.0.113.62" };
      vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
      for (let i = 0; i < 5; i++) expect((await post(valid(), headers)).status).toBe(200);
      expect((await post(valid(), headers)).status).toBe(429);
      vi.setSystemTime(new Date("2026-12-05T10:11:00Z"));
      expect((await post(valid(), headers)).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a mistyped form does not use up a person's allowance, but hammering is still stopped", async () => {
    const headers = { "x-real-ip": "203.0.113.51" };
    for (let i = 0; i < 6; i++) expect((await post({ ...valid(), email: "x" }, headers)).status).toBe(400);
    expect((await post(valid(), headers)).status).toBe(200);
    const more: number[] = [];
    for (let i = 0; i < 40; i++) more.push((await post({ ...valid(), email: "x" }, headers)).status);
    expect(more.at(-1)).toBe(429);
  });

  it("uses the platform's client address ahead of a forwarded header the client can set", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await post(valid(), { "x-real-ip": "203.0.113.52", "x-forwarded-for": `10.0.0.${i}, 203.0.113.52` })).status);
    }
    expect(statuses.slice(5)).toEqual([429, 429]);
  });
});

describe("findings of the fourth independent check", () => {
  const WIF = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"; // published test vector
  const HEX_KEY = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";
  const SEED = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
  const XPRV =
    "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
  const XPUB =
    "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";
  const BIP38 = "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg";

  it.each([
    ["Teams' failure sentence", "Webhook message delivery failed with error: Microsoft Teams endpoint returned HTTP error 400"],
    ["Slack's invalid_payload", "invalid_payload"],
    ["Slack's channel_not_found", "channel_not_found"],
    ["Slack's no_service", "no_service"],
    ["an unknown sentence", "The quick brown fox"],
    ["a sign-in page", "<!doctype html><html><body>Sign in to continue</body></html>"],
    ["a success flag as the string false", JSON.stringify({ success: "false" })],
    ["ok as the string false", JSON.stringify({ ok: "false" })],
    ["ok as zero", JSON.stringify({ ok: 0 })],
    ["a capitalised key", JSON.stringify({ OK: false })],
    ["a numeric error status", JSON.stringify({ status: 500 })],
    ["a statusCode", JSON.stringify({ statusCode: 500, message: "Internal error" })],
    ["a result of error", JSON.stringify({ result: "error" })],
    ["a nested failure", JSON.stringify({ data: { success: false } })],
    ["a bare refusal message", JSON.stringify({ message: "Unauthorized" })],
    ["errors as an object", JSON.stringify({ errors: { email: "is invalid" } })],
    ["an array of errors", JSON.stringify([{ error: "bad request" }])],
    ["an error after 5,000 characters of padding", JSON.stringify({ padding: "x".repeat(5000), ok: false })],
    ["JSON that does not parse", '{"ok": tru'],
    ["a bare false", "false"],
    ["a bare null", "null"],
  ])("a 200 answer carrying %s is a failed delivery", async (_, text) => {
    reply = () => new Response(text);
    const r = await post(valid());
    expect(r.status).toBe(502);
    expect(((await r.json()) as { error: string }).error).toBe("delivery_failed");
  });

  it("an answer that cannot be read, or is too large to judge, is a failed delivery", async () => {
    reply = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error("connection reset"));
          },
        }),
      );
    expect((await post(valid())).status).toBe(502);
    reply = () => new Response(JSON.stringify({ ok: true, padding: "x".repeat(70_000) }));
    expect((await post(valid())).status).toBe(502);
    reply = () => new Response("<p>ok</p>", { headers: { "content-type": "text/html" } });
    expect((await post(valid())).status).toBe(502);
    // A bare acknowledgement counts whatever content type the server puts on it (PHP's default is text/html).
    reply = () => new Response("ok", { headers: { "content-type": "text/html; charset=utf-8" } });
    expect((await post(valid())).status).toBe(200);
  });

  it.each([
    ["Slack's ok", "ok"],
    ["Teams' 1", "1"],
    ["Make's Accepted", "Accepted"],
    ["an empty body", ""],
    ["a workflow's ok flag", JSON.stringify({ ok: true })],
    ["Zapier's status", JSON.stringify({ status: "success", id: "0191", request_id: "0191" })],
    ["n8n's message", JSON.stringify({ message: "Workflow was started" })],
    ["a form service's answer", JSON.stringify({ ok: true, next: "/thanks" })],
    ["an ok flag with an empty error field", JSON.stringify({ ok: true, error: "" })],
  ])("%s is a delivery", async (_, text) => {
    reply = () => new Response(text);
    expect((await post(valid())).status).toBe(200);
  });

  it("a 204 with no body is a delivery", async () => {
    reply = () => new Response(null, { status: 204 });
    expect((await post(valid())).status).toBe(200);
  });

  it("with INQUIRY_WEBHOOK_EXPECT set, only an answer containing that text is a delivery", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_EXPECT", "Success!");
    reply = () => new Response("<p><b>Success!</b></p>", { headers: { "content-type": "text/html" } });
    expect((await post(valid())).status).toBe(200);
    reply = () => new Response(JSON.stringify({ ok: true }));
    expect((await post(valid())).status).toBe(502);
    reply = () => new Response("");
    expect((await post(valid())).status).toBe(502);
  });

  it("the email service's answer is read the same way", async () => {
    vi.stubEnv("INQUIRY_WEBHOOK_URL", "");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("INQUIRY_TO", "inbox@example.org");
    reply = () => new Response(JSON.stringify({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
    expect((await post(valid())).status).toBe(200);
    reply = () => new Response(JSON.stringify({ statusCode: 422, name: "validation_error", message: "Invalid `to` field." }));
    expect((await post(valid())).status).toBe(502);
  });

  it.each([
    ["hex as byte pairs", { message: (HEX_KEY.match(/../g) ?? []).join(" ") }],
    ["hex with colons", { message: `key ${(HEX_KEY.match(/../g) ?? []).join(":")}` }],
    ["hex as a C array", { message: `{ ${(HEX_KEY.match(/../g) ?? []).map((b) => `0x${b}`).join(", ")} }` }],
    ["hex in groups of three", { message: (HEX_KEY.match(/.{1,3}/g) ?? []).join(" ") }],
    ["hex as 0x words", { message: (HEX_KEY.match(/.{8}/g) ?? []).map((b) => `0x${b}`).join(" ") }],
    ["a WIF on numbered lines", { message: (WIF.match(/.{1,17}/g) ?? []).map((part, i) => `${i + 1}. ${part}`).join("\n") }],
    ["a seed with word1: labels", { message: SEED.map((w, i) => `word${i + 1}: ${w}`).join(" ") }],
    ["a seed with No. labels", { message: SEED.map((w, i) => `No. ${i + 1} ${w}`).join("\n") }],
    ["a seed shortened to four letters", { message: `backup ${SEED.map((w) => w.slice(0, 4)).join(" ")} end` }],
    ["a seed with a tick after each word", { message: SEED.map((w) => `${w} (ok)`).join(" ") }],
    ["an extended private key in groups of four", { message: (XPRV.match(/.{1,4}/g) ?? []).join(" ") }],
    ["a BIP-38 key on two lines", { message: `${BIP38.slice(0, 30)}\n${BIP38.slice(30)}` }],
    ["an extended public key on two lines", { message: `${XPUB.slice(0, 60)}\n${XPUB.slice(60)}` }],
    ["a WIF split between name and organisation", { name: WIF.slice(0, 26), organisation: WIF.slice(26) }],
    ["a WIF split between organisation and message", { organisation: WIF.slice(0, 20), message: WIF.slice(20) }],
    ["a seed phrase as the organisation", { organisation: SEED.join(" ") }],
  ])("%s is refused and not forwarded", async (_, patch) => {
    const r = await post({ ...valid(), ...patch });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("secret");
    expect(sent).toHaveLength(0);
  });

  it("messages made of Bitcoin vocabulary, codes and short hashes are delivered", async () => {
    for (const message of [
      "Topics: wallet, address, key, seed, public, private, exchange, custody, audit, report, risk, quantum.",
      "Agenda: scope, price, timeline, access, report format, review call, sign off, invoice, next steps, contact, renewal, notice.",
      "Rooms booked: A101 A102 A103 A104 B201 B202 B203 B204 C301 C302 C303 C304 D401 D402 D403 D404",
      "Commits to review: 3f2a91c 9b01d4e 77ac0f3 e41b9d2 0c5f8a7 b92e4d1 5a7c3f0 d18e6b4 4f90a2c",
      "我 们 公 司 想 了 解 一 下 贵 方 的 评 估 服 务 以 及 报 价 和 交 付 时 间 请 尽 快 回 复 谢 谢",
    ]) {
      expect((await post({ ...valid(), message })).status, message).toBe(200);
    }
  });

  it("a transaction ID is held back, and the answer says what to do instead", async () => {
    const r = await post({ ...valid(), message: `See 4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b for the payment.` });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { message: string }).message).toMatch(/such as a transaction ID, leave it out/);
    expect(sent).toHaveLength(0);
  });

  it("checks the shape of an email address", async () => {
    for (const email of ["a@b", "a b@example.org", "x@exa_mple.org", "user@example.c0m", "user@-example.org", "user@example..org", "a@b@example.org", "<x>@example.org"]) {
      expect((await post({ ...valid(), email })).status, email).toBe(400);
    }
    for (const email of [
      "first.last+tag@sub.example.co.uk",
      "o'neil@example.io",
      "x@xn--bcher-kva.example",
      "user@müller.de",
      "josé@example.es",
      "user@example.xn--p1ai",
    ]) {
      expect((await post({ ...valid(), email })).status, email).toBe(200);
    }
  });

  it("turns every kind of space in a single-line field into one ordinary space", async () => {
    await post({ ...valid(), name: "Test   Person　Jr", organisation: "Example Treasury" });
    expect(sent[0].body).toMatchObject({ name: "Test Person Jr", organisation: "Example Treasury" });
  });

  describe("telling clients apart", () => {
    // These share the catch-all bucket, so each runs in its own stretch of time.
    afterEach(() => vi.useRealTimers());
    const at = (iso: string) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(iso));
    };
    const bare = (headers: Record<string, string>) =>
      POST(
        new Request("https://veiledkey.example/api/inquiry", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(valid()),
        }),
      );

    it("a forwarded-for header the sender can set does not open a new allowance", async () => {
      at("2031-01-01T00:00:00Z");
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) statuses.push((await bare({ "x-forwarded-for": `10.0.${i}.1` })).status);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
    });

    it("reads the header named in CLIENT_IP_HEADER and no other", async () => {
      at("2032-01-01T00:00:00Z");
      vi.stubEnv("CLIENT_IP_HEADER", "CF-Connecting-IP");
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) {
        statuses.push((await bare({ "cf-connecting-ip": "203.0.113.70", "x-real-ip": `10.1.${i}.1` })).status);
      }
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
      expect((await bare({ "cf-connecting-ip": "203.0.113.71" })).status).toBe(200);
    });

    it("with CLIENT_IP_HEADER set to none, everyone shares one allowance", async () => {
      at("2033-01-01T00:00:00Z");
      vi.stubEnv("CLIENT_IP_HEADER", "none");
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push((await bare({ "x-real-ip": `10.2.${i}.1` })).status);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    });
  });
});

describe("findings of the fifth independent check", () => {
  const WIF = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"; // published test vector
  const HEX_KEY = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";
  const XPRV =
    "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
  const XPUB =
    "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";
  const BIP38 = "6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg";
  const halves = (secret: string) => [secret.slice(0, Math.ceil(secret.length / 2)), secret.slice(Math.ceil(secret.length / 2))];

  it.each([
    JSON.stringify({ errorMessage: "Task timed out after 3.00 seconds", errorType: "Sandbox.Timedout" }),
    JSON.stringify({ errcode: 93000, errmsg: "invalid webhook url" }),
    JSON.stringify({ failed: true }),
    JSON.stringify({ status: false }),
    JSON.stringify({ result: false }),
    JSON.stringify({ sent: false }),
    JSON.stringify({ status: "not_found" }),
    JSON.stringify({ status: "error: invalid token" }),
    JSON.stringify({ code: "invalid_auth" }),
    JSON.stringify({ message: "Service Unavailable" }),
    JSON.stringify(["error"]),
    JSON.stringify([false]),
    JSON.stringify([{ ok: true }]),
    JSON.stringify({ a: { b: { c: { d: { e: { f: { ok: false } } } } } } }),
    JSON.stringify({ ok: true, a: { b: { c: { d: { e: { f: { g: { ok: false } } } } } } } }),
    JSON.stringify({ ok: true, failed: true }),
    JSON.stringify({ status: "success", data: { errorMessage: "quota exceeded" } }),
    JSON.stringify({ name: "Test Person", message: "We would like a quote." }),
    JSON.stringify({}),
    "ok: false",
    "success=false",
    "ok=0",
    "0 messages sent",
    "Sent to dead letter queue",
    "Service Unavailable. Thanks for your patience",
    "This webhook is paused. Thank you.",
    "Congratulations! You've fired the inquiry event",
    "null",
    "0",
  ])("an answer of %s is not taken as a confirmation", async (text) => {
    reply = () => new Response(text);
    const r = await post(valid());
    expect(r.status).toBe(502);
    expect(((await r.json()) as { error: string }).error).toBe("delivery_failed");
  });

  it.each([
    ["ok"],
    ["OK."],
    ["1"],
    ["Accepted"],
    ["Submitted"],
    [""],
    ['"ok"'],
    ["true"],
    [JSON.stringify({ ok: true })],
    [JSON.stringify({ success: "true" })],
    [JSON.stringify({ status: "success", attempt: "0191", id: "0191", request_id: "0191" })],
    [JSON.stringify({ status: 200 })],
    [JSON.stringify({ message: "Workflow was started" })],
    [JSON.stringify({ ok: true, next: "/thanks" })],
    [JSON.stringify({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" })],
    // What the visitor wrote, sent back inside a confirmed answer, does not turn it into a failure.
    [JSON.stringify({ success: true, data: { message: "We do not hold customer funds. No errors so far." } })],
    [JSON.stringify({ status: "ok", message: "No errors" })],
    // A chat service's "message created" object.
    [JSON.stringify({ id: "1234", type: 0, content: "", pinned: false, tts: false, mention_everyone: false, flags: 0, attachments: [] })],
  ])("an answer of %s is a confirmation", async (text) => {
    reply = () => new Response(text);
    expect((await post(valid())).status).toBe(200);
  });

  it("asks the webhook for a JSON answer", async () => {
    await post(valid());
    expect(sent[0].headers).toMatchObject({ accept: "application/json", "content-type": "application/json" });
  });

  it("a service that takes the message but answers in a way that is not recognised still counts toward the limit", async () => {
    reply = () => new Response("Congratulations! You've fired the inquiry event");
    const headers = { "x-real-ip": "203.0.113.90" };
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await post(valid(), headers)).status);
    expect(sent).toHaveLength(5);
    expect(statuses.slice(0, 5)).toEqual([502, 502, 502, 502, 502]);
    expect(statuses.slice(5).every((s) => s === 429)).toBe(true);
  });

  it("a service that refuses the message does not use up the sender's allowance", async () => {
    const headers = { "x-real-ip": "203.0.113.91" };
    reply = () => new Response("bad gateway", { status: 502 });
    for (let i = 0; i < 8; i++) expect((await post(valid(), headers)).status).toBe(502);
    reply = () => new Response("ok");
    expect((await post(valid(), headers)).status).toBe(200);
  });

  it.each([
    ["an unspaced Chinese phrase after a Chinese label", { message: "助记词：辈收瑞紫函弹风瓦塔系框容" }],
    ["an unspaced Chinese phrase after an English label", { message: "seed: 辈收瑞紫函弹风瓦塔系框容" }],
    ["a Chinese phrase in groups of four", { message: "辈收瑞紫 函弹风瓦 塔系框容" }],
    ["an extended private key one character per line", { message: XPRV.split("").join("\n") }],
    ["an extended private key with a dot between characters", { message: XPRV.split("").join(".") }],
    ["an extended public key one character per line", { message: XPUB.split("").join("\n") }],
    ["an extended public key with accents between characters", { message: XPUB.split("").join("́") }],
    ["an extended public key with variation selectors between characters", { message: XPUB.split("").join("️") }],
    ["an English phrase run together in lower case", { message: "legalwinnerthankyearwavesausageworthusefullegalwinnerthankyellow" }],
    ["a WIF on lines numbered without punctuation", { message: halves(WIF).map((h, i) => `${i + 1} ${h}`).join("\n") }],
    ["a WIF on lines numbered 1: 2:", { message: halves(WIF).map((h, i) => `${i + 1}:${h}`).join("\n") }],
    ["a hex key as cat -n prints it", { message: halves(HEX_KEY).map((h, i) => `     ${i + 1}\t${h}`).join("\n") }],
    ["a BIP-38 key on numbered lines", { message: halves(BIP38).map((h, i) => `${i + 1} ${h}`).join("\n") }],
    ["an extended public key on numbered lines", { message: halves(XPUB).map((h, i) => `${i + 1} ${h}`).join("\n") }],
  ])("%s is refused and not forwarded", async (_, patch) => {
    const r = await post({ ...valid(), ...patch });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("secret");
    expect(sent).toHaveLength(0);
  });

  it.each([
    ["a WIF in two parts with words between them", { message: `part one: ${halves(WIF)[0]}\npart two: ${halves(WIF)[1]}` }],
    ["a WIF labelled first half and second half", { message: `${halves(WIF)[0]} (first half)\n${halves(WIF)[1]} (second half)` }],
    ["a WIF on lines labelled a) and b)", { message: `a) ${halves(WIF)[0]}\nb) ${halves(WIF)[1]}` }],
    ["a WIF split between the name and the message", { name: halves(WIF)[0], message: halves(WIF)[1] }],
    ["a WIF split between the email address and the organisation", { email: `${halves(WIF)[0]}@example.org`, organisation: halves(WIF)[1] }],
    ["a hex key in two labelled parts", { message: `Part 1 of 2: ${halves(HEX_KEY)[0]}\nPart 2 of 2: ${halves(HEX_KEY)[1]}` }],
    ["a BIP-38 key in two labelled parts", { message: `part one: ${halves(BIP38)[0]}\npart two: ${halves(BIP38)[1]}` }],
    ["an extended public key split between the name and the message", { name: halves(XPUB)[0], message: halves(XPUB)[1] }],
    ["an extended private key in two labelled parts", { message: `first: ${halves(XPRV)[0]} second: ${halves(XPRV)[1]}` }],
  ])("%s is refused and not forwarded", async (_, patch) => {
    const r = await post({ ...valid(), ...patch });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("secret");
    expect(sent).toHaveLength(0);
  });

  it("a very long real word is not mistaken for a private key", async () => {
    const organisation = "Kommunalkreditversicherungsvermittlungsgesellschaft mbH";
    expect(organisation.split(" ")[0]).toHaveLength(51);
    expect((await post({ ...valid(), organisation })).status).toBe(200);
  });

  it("ordinary Chinese writing with spaces between characters is delivered", async () => {
    for (const message of [
      "我 是 王 小 明 来 自 北 京 市 朝 阳 区",
      "我 们 想 了 解 评 估 服 务 的 价 格",
      "安全可靠，方便快捷，欢迎咨询。请问报价是多少？我们有两百个地址需要评估。",
    ]) {
      expect((await post({ ...valid(), message })).status, message).toBe(200);
    }
  });

  it("a NUL character in the message is removed, not turned into a line break", async () => {
    await post({ ...valid(), message: "one\u0000two\nthree" });
    expect(sent[0].body.message).toBe("onetwo\nthree");
  });

  describe("telling clients apart", () => {
    afterEach(() => vi.useRealTimers());
    const bare = (headers: Record<string, string>) =>
      POST(
        new Request("https://veiledkey.example/api/inquiry", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(valid()),
        }),
      );

    it("a CLIENT_IP_HEADER that is not one header name falls back to the shared allowance instead of failing", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2034-01-01T00:00:00Z"));
      vi.stubEnv("CLIENT_IP_HEADER", "x-real-ip, x-forwarded-for");
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) statuses.push((await bare({ "x-real-ip": `10.3.${i}.1` })).status);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    });

    it("counts IPv6 addresses by their /64, so one subscriber has one allowance", async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) statuses.push((await bare({ "x-real-ip": `2001:db8:12:34:${i + 1}::${i + 9}` })).status);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
      // The same network written with its zeros spelled out, in brackets and in capitals.
      expect((await bare({ "x-real-ip": "[2001:0DB8:0012:0034:ffff:ffff:ffff:ffff]" })).status).toBe(429);
      // A neighbouring /64 is someone else.
      expect((await bare({ "x-real-ip": "2001:db8:12:35::1" })).status).toBe(200);
      // An IPv4 address written the IPv6 way is the same client as its plain form.
      for (let i = 0; i < 5; i++) expect((await bare({ "x-real-ip": "::ffff:203.0.113.95" })).status).toBe(200);
      expect((await bare({ "x-real-ip": "203.0.113.95" })).status).toBe(429);
    });
  });
});
