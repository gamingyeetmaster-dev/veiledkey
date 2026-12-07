import { randomInt } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * The site under test delivers inquiries to tests/e2e/hook-server.mjs, so each
 * test can follow a request from the form, or the endpoint, to its delivery.
 */
const HOOK = "http://127.0.0.1:4314";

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

/**
 * A distinct client address per call, so the rate limiter never couples tests.
 * Tests run in several worker processes at once, so a counter would repeat
 * between them; the address is drawn at random instead. The test server has
 * no proxy in front of it, so it reads the header as sent.
 */
const from = () => ({ "x-real-ip": `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}` });

interface Delivery {
  contentType: string;
  body: Record<string, string>;
}
async function deliveriesFor(request: APIRequestContext, organisation: string): Promise<Delivery[]> {
  const all = (await (await request.get(`${HOOK}/received`)).json()) as Delivery[];
  return all.filter((d) => d.body.organisation?.includes(organisation));
}

test.describe("inquiry endpoint", () => {
  test("accepts only JSON posts", async ({ request }) => {
    expect((await request.get("/api/inquiry")).status()).toBe(405);
    const r = await request.post("/api/inquiry", { headers: { ...from(), "content-type": "text/plain" }, data: "hello" });
    expect(r.status()).toBe(415);
  });

  test("refuses cross-site posts", async ({ request }) => {
    const r = await request.post("/api/inquiry", { headers: { ...from(), origin: "https://evil.example" }, data: valid() });
    expect(r.status()).toBe(403);
  });

  test("refuses malformed and oversized bodies", async ({ request }) => {
    const bad = await request.post("/api/inquiry", {
      headers: { ...from(), "content-type": "application/json" },
      data: "{not json",
    });
    expect(bad.status()).toBe(400);
    const array = await request.post("/api/inquiry", { headers: from(), data: [1, 2, 3] });
    expect(array.status()).toBe(400);
    const big = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), message: "x".repeat(20_000) } });
    expect(big.status()).toBe(413);
  });

  test("validates every field", async ({ request }) => {
    for (const [patch, text] of [
      [{ name: "" }, /name and organisation/],
      [{ organisation: 42 }, /name and organisation/],
      [{ email: "not-an-email" }, /valid email/],
      [{ addressCount: "a few" }, /how many addresses/],
      [{ plan: "Free money" }, /interested in/],
      [{ message: "y".repeat(2001) }, /too long/],
    ] as const) {
      const r = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), ...patch } });
      expect(r.status(), JSON.stringify(patch).slice(0, 40)).toBe(400);
      expect((await r.json()).message).toMatch(text);
    }
  });

  test("refuses to forward private keys, seed phrases and xpubs, in any field", async ({ request }) => {
    const wif = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"; // published test vector
    const seed = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    // BIP-32 test vector 1, master public key.
    const xpub =
      "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8";
    // A valid 12-word phrase from the Spanish BIP-39 list (all-zero entropy).
    const spanish = "ábaco ábaco ábaco ábaco ábaco ábaco ábaco ábaco ábaco ábaco ábaco abierto";
    const organisation = "Secret Refusal Check";
    for (const patch of [
      { message: `our key is ${wif}` },
      { message: `words: ${seed}` },
      { name: wif },
      { message: `wallet ${xpub}` },
      { message: `copia de seguridad: ${spanish}` },
      { email: `${wif}@example.org` },
      { message: `${wif.slice(0, 26)}\n${wif.slice(26)}` },
    ]) {
      const r = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation, ...patch } });
      expect(r.status()).toBe(400);
      expect((await r.json()).error).toBe("secret");
    }
    expect(await deliveriesFor(request, organisation)).toHaveLength(0);
  });

  test("refuses automated submissions openly instead of answering 'sent'", async ({ request }) => {
    const organisation = "Trap Check";
    const honeypot = await request.post("/api/inquiry", {
      headers: from(),
      data: { ...valid(), organisation, website: "http://spam.example" },
    });
    expect(honeypot.status()).toBe(400);
    expect((await honeypot.json()).error).toBe("rejected");
    const instant = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation, elapsedMs: 50 } });
    expect(instant.status()).toBe(400);
    expect((await instant.json()).error).toBe("too_fast");
    expect(await deliveriesFor(request, organisation)).toHaveLength(0);
  });

  test("delivers a valid inquiry exactly once, with markup neutralised", async ({ request }) => {
    const organisation = "Delivery Check <!channel>";
    const r = await request.post("/api/inquiry", {
      headers: from(),
      data: { ...valid(), organisation, name: "Test\nPerson", message: "Line one\nLine two <https://x.example|click>" },
    });
    expect(r.status()).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.headers()["cache-control"]).toBe("no-store");

    const got = await deliveriesFor(request, "Delivery Check");
    expect(got).toHaveLength(1);
    expect(got[0].contentType).toBe("application/json");
    expect(got[0].body.organisation).toBe("Delivery Check &lt;!channel&gt;");
    expect(got[0].body.name).toBe("Test Person");
    expect(got[0].body.message).toBe("Line one\nLine two &lt;https://x.example|click&gt;");
    expect(got[0].body.email).toBe("test.person@example.org");
    expect(got[0].body).not.toHaveProperty("website");
    expect(got[0].body).not.toHaveProperty("elapsedMs");
  });

  test("reports failure when the receiving service is down or refuses the message", async ({ request }) => {
    const down = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation: "HOOK-DOWN Ltd" } });
    expect(down.status()).toBe(502);
    expect((await down.json()).error).toBe("delivery_failed");
    // Some chat services answer 200 with an error inside the body.
    const refused = await request.post("/api/inquiry", {
      headers: from(),
      data: { ...valid(), organisation: "HOOK-REFUSES Ltd" },
    });
    expect(refused.status()).toBe(502);
    // A retired webhook address that redirects to a sign-in page answers 200 in the end. That is not a delivery.
    const moved = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation: "HOOK-MOVED Ltd" } });
    expect(moved.status()).toBe(502);
    expect((await moved.json()).error).toBe("delivery_failed");
    const errors = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation: "HOOK-ERRORS Ltd" } });
    expect(errors.status()).toBe(502);
    // A failure written as a sentence, a sign-in page served without a redirect, and a failure flag far into a long answer.
    for (const organisation of ["HOOK-TEXT Ltd", "HOOK-PAGE Ltd", "HOOK-LONG Ltd"]) {
      const r = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation } });
      expect(r.status(), organisation).toBe(502);
      expect((await r.json()).error).toBe("delivery_failed");
    }
  });

  test("refuses secrets written in the layouts people keep them in", async ({ request }) => {
    const wif = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ"; // published test vector
    const hex = "0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d";
    const seed = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
    const organisation = "Layout Check";
    for (const patch of [
      { message: (hex.match(/../g) ?? []).join(" ") },
      { message: (hex.match(/../g) ?? []).map((b) => `0x${b}`).join(", ") },
      { message: (wif.match(/.{1,17}/g) ?? []).map((part, i) => `${i + 1}. ${part}`).join("\n") },
      { message: seed.map((w, i) => `word${i + 1}: ${w}`).join(" ") },
      { message: seed.map((w) => w.slice(0, 4)).join(" ") },
      { name: wif.slice(0, 26), organisation: wif.slice(26) },
    ]) {
      const r = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation, ...patch } });
      expect(r.status(), JSON.stringify(patch).slice(0, 60)).toBe(400);
      expect((await r.json()).error).toBe("secret");
    }
    expect(await deliveriesFor(request, organisation)).toHaveLength(0);
  });

  test("delivers ordinary messages that use Bitcoin vocabulary and lists of codes", async ({ request }) => {
    const organisation = "Vocabulary Check";
    for (const message of [
      "Topics: wallet, address, key, seed, public, private, exchange, custody, audit, report, risk, quantum.",
      "Rooms booked: A101 A102 A103 A104 B201 B202 B203 B204 C301 C302 C303 C304 D401 D402 D403 D404",
    ]) {
      const r = await request.post("/api/inquiry", { headers: from(), data: { ...valid(), organisation, message } });
      expect(r.status(), message).toBe(200);
    }
    expect(await deliveriesFor(request, organisation)).toHaveLength(2);
  });

  test("removes Unicode line separators that could forge a second line", async ({ request }) => {
    const r = await request.post("/api/inquiry", {
      headers: from(),
      data: { ...valid(), organisation: "Separator Check\u2028Email: attacker@example.net", name: "Test\u2029Person\u0085" },
    });
    expect(r.status()).toBe(200);
    const got = await deliveriesFor(request, "Separator Check");
    expect(got).toHaveLength(1);
    expect(got[0].body.organisation).toBe("Separator Check Email: attacker@example.net");
    expect(got[0].body.name).toBe("Test Person");
  });

  test("holds to the limit when requests arrive together", async ({ request }) => {
    const headers = from();
    const statuses = await Promise.all(
      Array.from({ length: 30 }, async () =>
        (await request.post("/api/inquiry", { headers, data: { ...valid(), organisation: "Burst Check" } })).status(),
      ),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(25);
    expect(await deliveriesFor(request, "Burst Check")).toHaveLength(5);
  });

  test("rate-limits delivered inquiries from a single client", async ({ request }) => {
    const headers = from();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push(
        (await request.post("/api/inquiry", { headers, data: { ...valid(), organisation: "Rate Limit Check" } })).status(),
      );
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect(await deliveriesFor(request, "Rate Limit Check")).toHaveLength(5);
  });
});

async function fillForm(page: Page, organisation: string) {
  await page.goto("/business");
  await page.getByLabel("Your name").fill("Test Person");
  await page.getByLabel("Work email").fill("test.person@example.org");
  await page.getByLabel("Organisation").fill(organisation);
  await page.getByLabel("Roughly how many addresses").selectOption("100 to 500");
  await page.getByLabel("Anything we should know").fill("Sent from the browser test.");
  await page.waitForTimeout(2700); // the endpoint refuses submissions made within 2.5 seconds
}

test.describe("inquiry form", () => {
  // The form posts without a client address header, so these share one rate-limit entry.
  test.describe.configure({ mode: "serial" });

  test("sends a request and confirms it only once it was delivered", async ({ page, request }) => {
    await fillForm(page, "Form Delivery Check");
    await page.getByRole("button", { name: "Request an assessment" }).click();
    await expect(page.getByText("Request sent.")).toBeVisible();
    const got = await deliveriesFor(request, "Form Delivery Check");
    expect(got).toHaveLength(1);
    expect(got[0].body.plan).toBe("Portfolio report");
    expect(got[0].body.addressCount).toBe("100 to 500");
    expect(got[0].body.message).toBe("Sent from the browser test.");
  });

  test("says so when delivery fails, and keeps what was typed", async ({ page }) => {
    await fillForm(page, "HOOK-DOWN Form Check");
    await page.getByRole("button", { name: "Request an assessment" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("The request could not be delivered.");
    await expect(page.getByText("Request sent.")).toHaveCount(0);
    await expect(page.getByLabel("Organisation")).toHaveValue("HOOK-DOWN Form Check");
  });

  test("refuses a message that contains a seed phrase and explains why", async ({ page, request }) => {
    await fillForm(page, "Form Secret Check");
    await page
      .getByLabel("Anything we should know")
      .fill("legal winner thank year wave sausage worth useful legal winner thank yellow");
    await page.getByRole("button", { name: "Request an assessment" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("It was not forwarded.");
    expect(await deliveriesFor(request, "Form Secret Check")).toHaveLength(0);
  });

  test("needs its required fields before it sends anything", async ({ page }) => {
    const posts: string[] = [];
    page.on("request", (r) => r.method() === "POST" && posts.push(r.url()));
    await page.goto("/business");
    await page.getByRole("button", { name: "Request an assessment" }).click();
    expect(await page.getByLabel("Your name").evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
    expect(posts).toHaveLength(0);
  });
});
