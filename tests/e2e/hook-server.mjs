/**
 * A stand-in for the service that receives business inquiries (a chat webhook,
 * Zapier and so on). The browser tests point the site's inquiry endpoint at it
 * so a submission can be followed from the form to its delivery.
 *
 *   POST /hook       records the JSON body and answers the way the body asks:
 *                    organisation containing "HOOK-DOWN"     -> HTTP 500
 *                    organisation containing "HOOK-REFUSES"  -> HTTP 200 {"ok":false,"error":"channel_not_found"}
 *                    organisation containing "HOOK-MOVED"    -> HTTP 302 to /login, a page that answers 200
 *                    organisation containing "HOOK-ERRORS"   -> HTTP 200 {"status":"error","errors":[...]}
 *                    organisation containing "HOOK-TEXT"     -> HTTP 200, a plain-text failure sentence
 *                    organisation containing "HOOK-PAGE"     -> HTTP 200, a sign-in page, with no redirect
 *                    organisation containing "HOOK-LONG"     -> HTTP 200, a failure after 5,000 characters of JSON
 *                    anything else                            -> HTTP 200 {"ok":true}
 *   GET  /received   everything recorded so far
 *   GET  /health     200 once listening
 */
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 4314);
const received = [];

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
  if (req.method === "GET" && req.url === "/received") return send(res, 200, received);
  // Where a retired webhook address typically sends its callers.
  if (req.url === "/login") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<html><body>Sign in to continue</body></html>");
  }
  if (req.method === "POST" && req.url === "/hook") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(res, 400, { ok: false, error: "invalid_json" });
      }
      received.push({ contentType: req.headers["content-type"] ?? "", body });
      const organisation = typeof body.organisation === "string" ? body.organisation : "";
      if (organisation.includes("HOOK-DOWN")) return send(res, 500, { ok: false });
      if (organisation.includes("HOOK-REFUSES")) return send(res, 200, { ok: false, error: "channel_not_found" });
      if (organisation.includes("HOOK-MOVED")) {
        res.writeHead(302, { location: "/login" });
        return res.end();
      }
      if (organisation.includes("HOOK-TEXT")) {
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end("Webhook message delivery failed with error: endpoint returned HTTP error 400");
      }
      if (organisation.includes("HOOK-PAGE")) {
        res.writeHead(200, { "content-type": "text/html" });
        return res.end("<html><body>Sign in to continue</body></html>");
      }
      if (organisation.includes("HOOK-LONG")) return send(res, 200, { padding: "x".repeat(5000), ok: false });
      if (organisation.includes("HOOK-ERRORS")) {
        return send(res, 200, { status: "error", errors: [{ message: "workflow is switched off" }] });
      }
      return send(res, 200, { ok: true });
    });
    return;
  }
  send(res, 404, { ok: false });
}).listen(port, "127.0.0.1");
