# Veiledkey

Checks whether the public keys behind Bitcoin addresses are already visible on-chain and, where a spend revealed one, shows the transaction that did it. Deterministic rules, no score, no private keys, no custody.

The analysis runs in the visitor's browser. Addresses go only to mempool.space and blockstream.info; the site's own server never sees them.

## Layout

| Path | What it is |
|---|---|
| `src/engine/` | The exposure engine. Plain TypeScript, no framework, runs in the browser and under Node. Rules are in `rules.ts`, sources in `citations.ts`. |
| `src/app/` | Pages: home (checker), `/business`, `/methodology`, `/learn`, `/privacy`, `/terms`, the owner's `/stats` page, and the Next.js entry to the request form's endpoint, `/api/inquiry`. |
| `src/server/inquiry.ts` | The request form's endpoint: checks, rate limit, secret refusal, delivery. Standard Request and Response only, so every host runs the same code. |
| `src/server/visits.ts` | The site's own visit counter and the numbers behind `/stats`. Cloudflare build only. See "Visit counts" under Deploying. |
| `cloudflare/worker.ts`, `wrangler.jsonc`, `cloudflare/service.jsonc` | The Cloudflare deployment: static pages on Cloudflare Pages, plus a private Worker that holds the form's secrets, delivers inquiries and keeps the visit counts. |
| `src/components/` | The checker, results view, request form, the page-side visit counter and the statistics view. |
| `src/lib/pdf.ts` | PDF report builder (browser and Node). |
| `src/config/site.ts` | Product name, prices, limits. Change them here. |
| `src/config/security-headers.ts` | The security headers, one list for every host. |
| `scripts/assess.ts` | Command-line runner for paid assessments. |
| `scripts/build-cloudflare.ts` | Static build for Cloudflare, and the settings the published site is built with. |
| `scripts/check-cloudflare.ts` | Runs after publishing: says whether the request form has somewhere to deliver. |
| `tests/` | Unit, live integration and browser tests, with fixtures. |

## Commands

Requires Node 22.18 or newer.

```bash
npm install
npm run dev          # local development
npm run build        # production build for a Next.js server
npm run start        # serve that build
npm run build:cloudflare    # static build for Cloudflare, into ./out
npm run deploy:cloudflare   # build it and publish it (see Deploying)
```

```bash
npm test             # unit tests: address parsing, secret detection, rules, evidence, totals, the inquiry endpoint
npm run test:live    # tests against the live block explorers
npm run test:e2e     # builds two test copies of the site, then runs the browser tests
npm run test:e2e:cloudflare   # the same browser tests against the Cloudflare build, served by Cloudflare's local runtime
npm run typecheck
npm run lint
```

The browser tests mock the two explorers so they are deterministic. `LIVE=1 npx playwright test tests/e2e/live.spec.ts` runs one smoke test against the real ones. First-time setup needs `npx playwright install chromium`.

`npm run test:e2e` builds into `.next-e2e` (inquiry form connected to a local stand-in receiver, `tests/e2e/hook-server.mjs`) and `.next-e2e-bare` (no delivery channel), so the ordinary build in `.next` is left alone. Playwright starts both copies and the receiver itself. Run `npm run build` afterwards if you want `next-env.d.ts` to point back at `.next`.

`npm run test:e2e:cloudflare` builds a test copy of the static site into `out-test` and never touches `out`, which only ever holds the site to publish. Its two local servers start in a folder outside the project, with every setting given on the command line, so they find neither `wrangler.jsonc` nor a local `.env` or `.dev.vars` file, run the form's handler themselves, and cannot send test inquiries to a real inbox. Both Cloudflare builds pass through `.next`, so run `npm run build` again before `npm run start`.

`tests/unit/review.test.ts` and `tests/unit/verification.test.ts` (with `tests/e2e/verification.spec.ts`) hold one regression test for each finding from the pre-launch reviews. Keep them passing.

## Running a paid assessment

Put the client's addresses in a text file, one per line (any mix of lines, commas and spaces works). Never accept private keys, seed phrases or xpubs; the engine refuses them.

```bash
npm run assess -- addresses.txt --out client-name
```

This writes `client-name.json`, `client-name.csv` and `client-name.pdf`. Options:

| Option | Default | Meaning |
|---|---|---|
| `--out name` | `assessment` | File name stem for the three reports. |
| `--pages n` | `40` | How far back to search for each revealing transaction, 25 transactions per page. 40 pages is the latest 1,000 transactions of each address, which is what the site promises for a portfolio report. |
| `--concurrency n` | `2` | Addresses looked up at once. Keep it low on the public explorers. |
| `--no-cross-check` | off | Skip the comparison with the second explorer. |

The runner stops without contacting any explorer if the file contains a private key, an extended private key or a seed phrase (in any of the ten BIP-39 languages; the browser checker carries the English list only). A 64-character hex string is skipped with a message, because it could be a private key.

The CSV has its header on the first line and one row per input: assessed addresses, addresses that could not be read (`not_assessed`) and entries that were refused (`rejected`). A refused entry is never repeated back: reports give its length and its position in the file. The only text echoed in a rejection is an address that passed its checksum but belongs to another network.

Before delivering a report, read its first page. If any row was not confirmed by the second explorer, the summary says so in amber, the findings table marks the row in its "Second explorer" column, and the JSON carries the counts under `crossCheck`. Re-run until every row matches, or tell the client which rows rest on one source.

For more than a few hundred addresses the public explorers will rate-limit. Run against your own Esplora or electrs instance, or arrange access with the explorer, before promising a delivery date.

## Configuration

See `.env.example`. The free checker needs no configuration. The business request form needs either `INQUIRY_WEBHOOK_URL` or `RESEND_API_KEY` plus `INQUIRY_TO`. Without one, the business page shows the contact email instead of the form, or says requests are not open; it never pretends a request was sent.

Whether the form is shown is decided when the site is built, so rebuild after changing these variables. The Cloudflare build is the exception: its delivery settings are secrets added on Cloudflare, which a build cannot see, so it is built with `INQUIRY_FORM=on`. The form is then always shown, and until the secrets exist the endpoint answers "not connected" and the page says "The request form is not connected yet. Nothing was sent."

A production build on Vercel (or any build with `REQUIRE_PRODUCTION_CONFIG=1`) stops if `NEXT_PUBLIC_SITE_URL` is not an https address or if there is no way to be contacted. That is deliberate: a public site with localhost in its canonical links, or with no contact route, is a mistake.

The inquiry endpoint's own rate limiter lives in memory, per server instance. On a serverless host that is a courtesy brake only. Where the host offers rate limiting, add it to `/api/inquiry` (on Vercel, a firewall rule; a Cloudflare rate-limiting rule needs a domain whose DNS is on Cloudflare). The limiter tells visitors apart by one request header, `x-real-ip` unless `CLIENT_IP_HEADER` names another. That header must be one the hosting platform sets itself (`x-real-ip` on Vercel, `cf-connecting-ip` behind Cloudflare); set `CLIENT_IP_HEADER=none` where there is no such proxy, and all visitors share one allowance. IPv6 addresses are counted by their /64. The table holds 5,000 clients; when it is full the ones seen longest ago are forgotten.

The form shows "Request sent" only when the receiving service answers with a 2xx status and its answer is one of a short list of recognised confirmations: an empty body; a bare acknowledgement such as "ok", "1" or "Accepted"; or a JSON object whose top level carries a success flag (`"ok": true`), a success status (`"status": "success"`), a message id (`"id": "..."`) or a confirming message, and which carries no failure flag at any depth. Everything else is treated as not confirmed, whatever it says: a web page, any other text, JSON without one of those signals, an answer over 64 KB. The visitor is then told the request could not be delivered (and is shown the contact email, if one is set), even though the message may have arrived. Slack, Discord, Teams, Zapier, Make, n8n, Formspree and Resend answer in recognised ways; IFTTT and Pipedream, for example, do not. For those, set `INQUIRY_WEBHOOK_EXPECT` to a piece of text the service's confirmation always contains; then only an answer containing it counts. After connecting or changing the service, send one test inquiry and check both that it arrived and that the page said so. What this cannot catch is a service that answers with a recognised confirmation and then loses the message.

The secret detector (`src/engine/secrets.ts`) is a safety net with known limits. It recognises keys and seed phrases whole, split across lines or groups, numbered, labelled, abbreviated, run together and glued to labels. It does not recognise a secret that has been encoded or disguised: base64, reversed, look-alike letters from another alphabet, a key with characters missing, a key that is split and also has a typo or a label glued to it, short pieces with other text between them, a phrase split across form fields, a phrase in a language other than English written without spaces, a Monero phrase. Chinese phrases are recognised in free text only when they stand apart (unbroken or in equal groups, exactly a phrase long) and pass the checksum, because ordinary Chinese is written with the same characters. In the checker such text is still never sent or shown, because only checksum-valid addresses and public keys are. In the inquiry form it would be forwarded like any other message text. The form refuses a 64-character hex string (a transaction ID included) because it cannot be told from a private key.

## Deploying

### Cloudflare (where the site runs)

The site is live at https://veiledkey.pages.dev, on Cloudflare's free plan. It is published as two things:

| | What it is | Settings file |
|---|---|---|
| The site | The Cloudflare Pages project `veiledkey`. Every page is a static file, served without running any code. A small Worker runs for `/api/*` only and passes those requests on to the service. | `wrangler.jsonc` |
| The service | The Worker `veiledkey`. It holds the delivery secrets, the visit counts and the statistics key, and runs the handlers: the request form (`src/server/inquiry.ts`, the same one the Next.js server uses) and the visit counter (`src/server/visits.ts`). It has no public address; only the site can call it, through its `INQUIRY` binding. | `cloudflare/service.jsonc` |

Both run the same file, `cloudflare/worker.ts`. One command publishes both, service first:

```bash
npm run deploy:cloudflare
```

That builds the static site into `./out`, adds the three files Cloudflare reads from that folder (`_headers` with the security headers, `_routes.json`, `_worker.js`), publishes the service and then the site, and reports whether the request form's settings exist on Cloudflare. The public address and the company names shown on the privacy page are set at the top of `scripts/build-cloudflare.ts`, and nowhere else: the build ignores the shell's variables and any local `.env` file, so a setting meant for a local server cannot reach the public site.

**The request form's settings.** The form delivers through Resend. The two secrets live on the inquiry service and were set on 6 December 2026. To change one (it takes effect at once, with no redeploy):

```bash
npx wrangler secret put RESEND_API_KEY --name veiledkey
```

```bash
npx wrangler secret put INQUIRY_TO --name veiledkey
```

`INQUIRY_TO` is the inbox inquiries go to. It has to be an email address; with anything else in it (a key pasted into the wrong prompt, say) the endpoint answers "not connected" and sends nothing. Without `INQUIRY_FROM`, mail is sent from Resend's shared test sender, which only delivers to the Resend account's own address; to deliver anywhere else, verify a domain in Resend and set `INQUIRY_FROM` (for example `Veiledkey <inquiries@your-domain>`) the same way. After changing any of them, submit the form once and check the message arrives.

**Visit counts.** The site counts its own visits; no outside analytics service is involved, and the privacy page describes exactly what is kept. It also counts checks: when a check finishes, the page sends `/api/hit` the one word `own` or `sample` (`reportCheck` in the same file), and the service keeps daily totals of checks finished of each kind, of people who ran one, and of people who ran one on addresses other than the sample (to count a person once a day it stores that visitor's number for the day again, marked as having run a check). Which word is sent is decided from what the engine checked (`src/lib/check-kind.ts`). Nothing about the addresses, their number or the result is sent, the counter is sent nothing while a check is running, and leaving the page stops the check; `tests/e2e/visits.spec.ts` and `tests/unit/visits.test.ts` hold these. When a page opens it sends its name to `/api/hit` (`src/components/VisitCounter.tsx`), plus, on the first page of a visit, the name of the site the visitor came from and the tag of a link that ended in `?via=some-tag`. The service adds one to a daily counter in a Cloudflare D1 database (`veiledkey-visits`, bound as `VISITS`). A visitor is counted once a day through a hash made with a random value. The value and the hashes are deleted shortly after the day ends: by a daily timer on the service (`triggers` in `cloudflare/service.jsonc`), by the next day's first visit, and whenever the numbers are read. Cloudflare keeps restore points of a D1 database (7 days on the free plan, 30 on a paid one), which the privacy page states. No address, browser name or cookie is stored. The counter is sent nothing while a check runs, and a browser driven by a program is not counted. A request form that is delivered adds one to a daily "request sent" count.

The numbers are a rough picture. A program that pretends to be a browser can add to them; what it can add is limited per address (60 page views a minute, 600 an hour), and at most 200 different site names and 100 different tags are kept per day, the rest being counted as "other".

To see the numbers, open `/stats` on the site and enter the statistics key. Set the key once: twelve characters or more, plain letters, digits and symbols, no spaces (it takes effect at once):

```bash
npx wrangler secret put STATS_KEY --name veiledkey
```

Until a key is set the page says the statistics are not set up. Ten wrong keys from one address inside ten minutes close the page to that address until those ten minutes are up. To tell posts apart, give each link its own tag, for example `https://veiledkey.pages.dev/?via=x-thread`; the tag (letters, digits and hyphens, up to 24) is counted each time someone arrives through the link and then removed from the visitor's address bar. Days are counted in UTC. Daily totals older than 400 days are deleted.

Limits of the free plan: about 100,000 database row writes a day, which is tens of thousands of page views, and 100,000 function calls a day, of which every page view now uses at least one (the call to `/api/hit`) alongside the request form. Past either limit, counting pauses until the next day (UTC); the pages themselves are plain files and keep loading. To switch counting off, set `NEXT_PUBLIC_VISIT_COUNTER` to an empty value in `scripts/build-cloudflare.ts` and redeploy.

After any deployment, run the browser tests against the live site. They send no inquiry to anyone, no statistics key, and no page view, so they add nothing to the visit counts:

```bash
DEPLOYED_URL=https://veiledkey.pages.dev LIVE=1 npx playwright test --config playwright.deployed.config.ts
```

**Why two pieces.** A site on Cloudflare Pages gets a short free address and can later take a custom domain with a single DNS record. Secrets cannot be copied from one Cloudflare project to another, and the form's secrets were first entered on the Worker, so the Worker stayed as the service and the site calls it. To fold the two into one, set the secrets on the Pages project (`npx wrangler pages secret put NAME --project-name veiledkey`), move `d1_databases` from `cloudflare/service.jsonc` to `wrangler.jsonc`, remove `services` there, redeploy, and delete the Worker: without the binding the site runs the handlers itself. Two things change in that arrangement. Set `CLIENT_IP_HEADER` to `cf-connecting-ip`, which Cloudflare sets itself and a visitor cannot; left unset, every visitor looks like the same one. And the daily timer goes with the Worker, because a Pages project cannot have one: the day before's visitor numbers are then deleted by the next day's first visit or the next read of the statistics, not at a fixed time, so change "shortly after the day ends" on the privacy page to say so. Do not copy the service's value (`x-veiledkey-client-ip`): that header is only trustworthy on the service, where the site is the sole caller and always overwrites it.

**Moving to a domain of its own.** In the Cloudflare dashboard open Workers & Pages, `veiledkey`, Custom domains, "Set up a custom domain" and enter the name. Then, at the domain's DNS provider, add a CNAME record pointing that name to `veiledkey.pages.dev` (in that order; the record alone gives an error page). Change `NEXT_PUBLIC_SITE_URL` in `scripts/build-cloudflare.ts` and redeploy. If the domain has DNSSEC switched on, do not move its nameservers to do this; the one CNAME record at its current DNS provider is enough.

The Pages project was created with `wrangler pages project create --force`; without that flag this version of wrangler creates a Worker instead. Later commands need no flag.

How this differs from the Next.js server build:

- The form is always shown, because its delivery settings are added after the build. The build cannot check that there is a way to be contacted; the report at the end of `npm run deploy:cloudflare` does.
- The Cloudflare runtime cannot run a background timer, so the rate limiter clears old entries when the form is next used rather than on a schedule. Cloudflare runs many copies of the service and discards them on its own schedule; each keeps its own count, so the limiter is a courtesy brake only. A Cloudflare rate-limiting rule is not available on a `pages.dev` address.
- The service tells visitors apart by a header the site sets from Cloudflare's own record of the visitor's address (`x-veiledkey-client-ip`). The site always overwrites it and nothing else can reach the service, so a visitor cannot choose its value.
- Outbound requests use `redirect: "manual"` on every host, because Cloudflare offers `"error"` only behind a compatibility flag. A redirect answer still counts as a failed delivery.
- Pages are files, so two addresses answer differently: `/404` and `/_not-found` return the not-found page with status 200. Next's `.txt` navigation files are public (they hold nothing the pages do not).
- Cloudflare's own error pages (for a blocked request, say) do not carry the site's security headers.
- Cloudflare redirects plain http to https itself. The Worker refuses a form sent over plain http in any case.
- Cloudflare adds `Report-To` and `NEL` headers, which ask browsers to report failed requests to Cloudflare. The privacy page says so.
- Nothing stores request logs for the endpoint (`observability` is off in `cloudflare/service.jsonc`). Do not turn logging on without changing the privacy page first: stored logs would include visitors' IP addresses.

### Any Next.js host

`npm run build` and `npm run start` still produce and serve the ordinary Next.js server build. Set `NEXT_PUBLIC_SITE_URL` to the final address before building, since it is baked into canonical links and the sitemap. Set `NEXT_PUBLIC_HOSTING_PROVIDER` and `NEXT_PUBLIC_INQUIRY_PROCESSOR` so the privacy page names the companies that actually handle requests and inquiries.

Update `policyUpdated` in `src/config/site.ts` whenever the privacy page or terms change.

## Changing the rules

Every rule has an ID, a condition, a rationale and citations in `src/engine/rules.ts`. If a rule changes, bump `METHODOLOGY_VERSION` in `src/engine/types.ts`, update `/methodology`, and add test cases. Reports carry the methodology version so old reports stay interpretable.

## What this is not

A technical assessment of on-chain data. It is not an audit, an attestation of reserves, a security guarantee or financial advice. The limits are listed in `LIMITATIONS` in `src/engine/rules.ts` and shown with every result.
