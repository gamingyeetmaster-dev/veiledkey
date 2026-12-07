import type { Metadata } from "next";
import Link from "next/link";
import { site } from "@/config/site";
import { pageMeta } from "@/lib/meta";

export const metadata: Metadata = pageMeta(
  "/privacy",
  "Privacy",
  "What Veiledkey does and does not see. The addresses you check go from your browser to public block explorers, never to our servers. The site sets no cookies and loads no third-party trackers.",
);

export default function Privacy() {
  const host = site.hostingProvider || "our hosting provider";
  return (
    <article className="mx-auto max-w-3xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="display text-4xl sm:text-5xl">Privacy</h1>
      <p className="mt-3 text-[0.9375rem] text-muted">Last updated {site.policyUpdated}.</p>

      <h2 className="heading mt-12 text-2xl">The addresses you check</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          The assessment runs in your browser. The addresses you paste are not sent to this site&rsquo;s servers, are
          not placed in the page URL, and are not saved in cookies or browser storage. Closing or reloading the page
          discards them.
        </p>
        <p>
          To read public chain data, your browser contacts two block explorers directly: mempool.space and, for
          failover and cross-checking, blockstream.info. Their own privacy policies apply. Each one receives:
        </p>
        <ul className="grid list-disc gap-1.5 pl-5">
          <li>the addresses you look up, together with your IP address, as it would if you searched on its own site;</li>
          <li>the name of this site, which your browser attaches to the request, so it can tell the lookup came from here;</li>
          <li>the timing of your requests, so addresses you check together can be linked to each other.</li>
        </ul>
        <p>
          If that matters to you, use a VPN or Tor, check addresses one at a time, and untick the cross-check option.
          With it unticked, blockstream.info is contacted only if mempool.space cannot be reached.
        </p>
        <p>
          The site sends a Content-Security-Policy header that tells your browser to block background requests from
          these pages to any host other than this site, mempool.space and blockstream.info. It does not cover links you
          choose to follow. You can read the header, and watch the requests the page makes, in your browser&rsquo;s
          developer tools.
        </p>
        <p>
          One kind of request is outside that policy and is not made by the page. If a request to this site fails,
          your browser may send {host} a short error report: the address of the page or file, the error, and your
          IP address. This is a feature of the hosting platform&rsquo;s network. The report goes to the hosting
          provider only, and it never contains the addresses you check or anything typed into the form.
        </p>
      </div>

      <h2 className="heading mt-12 text-2xl">Private keys and seed phrases</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          The site never asks for them and has no use for them. Before any request is made, the page looks through what
          you pasted for private keys, extended private keys and seed phrases. If it recognises one, it clears the field
          and sends nothing. A hex string typed by hand that is the length of a private key is left in place with a
          warning, because a public key passes through that length as it is typed; nothing is checked while it is
          there. Anything it cannot read as a valid address or public key is not sent anywhere and is not repeated
          in the results or reports: a placeholder stands in its place, with its position in your list. The one
          exception is text whose address checksum verifies but which this tool cannot use, such as a testnet
          address. It is shown so you can see why it was skipped.
        </p>
        <p>
          This check is a safety net and can miss things. English seed phrases are recognised from the standard word list
          in the layouts people usually keep them in: on one line, one word per line, numbered or labelled, or
          shortened to four letters a word. Phrases in other languages are recognised when pasted on their own with
          their words apart. A secret in a
          form the page does not know would not be recognised, although it would still not be sent, because only valid
          addresses and public keys are looked up. Never paste a private key or seed phrase into any website.
        </p>
      </div>

      <h2 className="heading mt-12 text-2xl">Reports</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>PDF, JSON and CSV reports are generated in your browser and saved straight to your device. We never receive a copy.</p>
      </div>

      <h2 className="heading mt-12 text-2xl">The business inquiry form</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          If you send an inquiry, we receive what you type: name, work email, organisation, an address-count range and
          your message. It is used to reply to you and to deliver the work if you go ahead. It is not sold, shared for
          marketing, or added to a mailing list.
        </p>
        <p>
          The form is checked on our server and passed straight to{" "}
          {site.inquiryProcessor ? `${site.inquiryProcessor}, the service` : "the messaging or email service"} we use to
          receive inquiries; this site keeps no copy of its own. To limit abuse, the server keeps the sender&rsquo;s
          IP address in working memory only, never in a file or database. An entry stops counting once it is ten
          minutes old. It is deleted when the server instance holding it next handles a form submission, or when
          the hosting platform discards that instance, which it does on its own schedule. A message that appears to
          contain a private key, a seed phrase or an extended public key is refused and not forwarded.
        </p>
        <p>
          To have an inquiry deleted,{" "}
          {site.contactEmail ? (
            <>
              write to <a className="link" href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
            </>
          ) : (
            <>
              reply to any message you received from us, or send a new request through the{" "}
              <Link className="link" href="/business#request">inquiry form</Link>
            </>
          )}
          .
        </p>
      </div>

      <h2 className="heading mt-12 text-2xl">Cookies, visit counts and logs</h2>
      <div className="prose-block mt-4 text-ink-soft">
        <p>
          The site sets no cookies and carries no advertising, third-party trackers or analytics scripts. It is served
          by {host}, which keeps standard request logs (such as IP address, time, the page requested and browser details) for
          the pages you load and for the counting messages described below.
          Those requests never contain the addresses you check.
        </p>
        {site.visitCounter && (
          <>
            <p>
              The site counts its own visits, so we can see how many people use it. When a page opens, it tells this
              site which page it is and, on the first page of a visit, the name of the website you arrived from if
              your browser gives one, and a short tag if the link you followed carried one. From that the site
              keeps totals per day: views of each page, visitors, visitors by country and by the website they
              came from, and arrivals by tag. The country is worked out from your IP address by {host}; only the
              country is added to a total. The site also keeps a daily total of request forms delivered.
            </p>
            <p>
              The site also counts how many checks are run. When a check finishes, the page sends this site one
              word: &ldquo;sample&rdquo; if everything you checked came from the built-in sample, or
              &ldquo;own&rdquo; if it did not. From that the site keeps four more totals per day: sample checks
              finished, other checks finished, people who ran a check, and people who ran one on addresses other
              than the sample. The message does not say which addresses you checked, how many there were, or what
              was found.
            </p>
            <p>
              To count you once a day without a cookie, the server combines your IP address and browser name with a
              random value and stores only the resulting number, not the address. When you run a check, the same
              number is stored again with a mark that says a check was run, and once more if the check was not the
              sample, so that a person who runs several checks in a day is counted as one person. The random
              value and the numbers are deleted shortly after the day ends (days run on UTC time). Until then,
              someone with access to the database could test a guessed address against a number, and see whether
              that number ran a check. Afterwards a number cannot be traced back to you, and one day&rsquo;s visit
              cannot be linked to another. The daily totals are kept for 400 days. Restore points of the database
              are kept by {host} for up to 30 days, so during that time a deleted value could be brought back by
              someone with access to our account.
            </p>
            <p>
              Your IP address is never written to storage by the counter. To limit abuse, the server holds it in
              working memory and discards it the next time it handles a request after an hour has passed (ten
              minutes, for a wrong key entered on the owner&rsquo;s statistics page), or when the server process
              ends, whichever comes first.
            </p>
            <p>
              The page reports itself once, when it opens, and reports a check once, when it finishes. While a
              check is running the page sends the counter nothing, and leaving the page stops the check. The only
              other requests the page makes to this site are for the site&rsquo;s own pages and files, for example
              when you point at a link. Neither message ever includes anything typed into the checker or the form.
              You can see both requests, to{" "}
              <span className="font-mono text-[0.9375em]">/api/hit</span>, in your browser&rsquo;s developer tools.
            </p>
          </>
        )}
      </div>

      {site.contactEmail && (
        <>
          <h2 className="heading mt-12 text-2xl">Contact</h2>
          <p className="prose-block mt-4 text-ink-soft">
            Questions or deletion requests: <a className="link" href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>.
          </p>
        </>
      )}
    </article>
  );
}
