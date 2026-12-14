// Runs the signup service on localhost for trying the form (npm run signup:dev).
// Mailjet and the bot check are faked: no email is sent and no list changes. The welcome
// email is printed here instead. Sign up as returning@example.com to see what someone who
// unsubscribed from Steam before gets.
import http from "node:http";
import { webcrypto } from "node:crypto";

globalThis.crypto ??= webcrypto; // Node 18
const { default: worker } = await import("./index.js");

const PORT = 8787;
const env = {
  SITE: "http://localhost:8766", // where npm run site:dev serves the pages
  STORE_SITES: { epic: "http://localhost:8771", steam: "http://localhost:8772", gog: "http://localhost:8773" },
  FROM_EMAIL: "test@example.com",
  SIGNING_SECRET: "local-only",
  MJ_APIKEY_PUBLIC: "fake",
  MJ_APIKEY_PRIVATE: "fake",
  TURNSTILE_SECRET: "fake",
  LIMITER: { limit: async () => ({ success: true }) },
};

// Every request the worker makes ends here, so nothing can reach Mailjet. Only the newsletter
// sites' welcome emails are really fetched, from localhost.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url.endsWith("/welcome-email.json")) return realFetch(url, init);
  if (url.endsWith("/getcontactslists"))
    return Response.json({ Data: url.includes("returning") ? [{ ListID: 10597921, IsUnsub: true }] : [] });
  if (url.includes("/REST/message?")) return Response.json({ Data: [] });
  const body = JSON.parse(init.body);
  if (url.endsWith("/send")) {
    const [message] = body.Messages;
    console.log(`\n--- Email to ${message.To[0].Email} (not sent): ${message.Subject}\n${message.TextPart}\n---`);
  } else if (url.endsWith("/managecontact")) {
    console.log(`List ${url.match(/contactslist\/(\d+)/)[1]}: ${body.Action} ${body.Email}`);
  }
  return Response.json({ success: true });
};

http
  .createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const response = await worker.fetch(new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers, body: body || undefined }), env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  })
  .listen(PORT, () => console.log(`Test signup service on http://localhost:${PORT}. No email is sent.`));
