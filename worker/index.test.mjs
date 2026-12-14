// Run with: npm test (Node 20+). Mailjet and Turnstile are faked, so nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import worker, { createToken, readToken } from "./index.js";

const STEAM_SITE = "https://steamfreegamesmail.com";
const env = { SITE: "https://freegamesmail.com", STORE_SITES: { epic: "https://epicfreegamesmail.com", steam: STEAM_SITE }, FROM_EMAIL: "from@example.com", SIGNING_SECRET: "test", MJ_APIKEY_PUBLIC: "a", MJ_APIKEY_PRIVATE: "b", TURNSTILE_SECRET: "c", LIMITER: { limit: async () => ({ success: true }) } };
const EPIC = 10422731, STEAM = 10597921, GOG = 10608265;
let lists, emails, human, known, failing, file, sentToday;
test.beforeEach(() => { lists = []; emails = []; human = true; known = null; failing = ""; sentToday = 0; file = { html: '<a href="[[UNSUB_LINK_EN]]">', text: "Unsubscribe: [[UNSUB_LINK_EN]]", validUntil: null }; });
globalThis.fetch = async (url, init) => {
  if (url.includes("turnstile")) return Response.json({ success: human });
  if (failing && url.includes(failing)) return Response.json({}, { status: 500 });
  if (url === `${STEAM_SITE}/welcome-email.json`) return Response.json(file);
  if (url.endsWith("/getcontactslists")) return known ? Response.json({ Data: known }) : Response.json({}, { status: 404 });
  if (url.includes("/REST/message?")) return Response.json({ Data: Array(sentToday).fill({}) });
  const body = JSON.parse(init.body);
  if (url.endsWith("/send")) emails.push(body.Messages[0]);
  else lists.push([Number(url.match(/contactslist\/(\d+)/)[1]), body.Action, body.Email]);
  return Response.json({});
};
const post = (path, body, e = env, headers = {}) =>
  worker.fetch(new Request(`https://api.test${path}`, { method: "POST", headers, body: JSON.stringify(body) }), e);
const signup = { email: "Player@Example.com ", stores: ["epic", "gog"], turnstile: "x" };
const who = "player@example.com";
const tokenIn = (action) => emails[0].TextPart.match(new RegExp(`${action}#(\\S+)`))?.[1];

test("a new address joins only the chosen lists and gets a welcome email that can undo it", async () => {
  assert.equal((await post("/subscribe", signup)).status, 200);
  assert.deepEqual(lists, [[EPIC, "addnoforce", who], [GOG, "addnoforce", who]]);
  assert.equal(emails.length, 1);
  assert.ok(!emails[0].TextPart.includes("Steam") && !tokenIn("rejoin"));
  lists = [];
  assert.equal((await post("/unsubscribe", { token: tokenIn("unsubscribe") })).status, 200);
  assert.deepEqual(lists, [[EPIC, "unsub", who], [GOG, "unsub", who]]);
});

test("someone who unsubscribed is only added back through the rejoin link", async () => {
  known = [{ ListID: GOG, IsUnsub: true }];
  await post("/subscribe", signup);
  assert.deepEqual(lists, [[EPIC, "addnoforce", who]]);
  lists = [];
  assert.equal((await post("/rejoin", { token: tokenIn("unsubscribe") })).status, 400);
  assert.equal((await post("/rejoin", { token: tokenIn("rejoin") })).status, 200);
  assert.deepEqual(lists, [[GOG, "addforce", who]]);
});

test("an existing subscriber gets no email", async () => {
  known = [{ ListID: EPIC, IsUnsub: false }, { ListID: GOG, IsUnsub: false }];
  assert.equal((await post("/subscribe", signup)).status, 200);
  assert.equal(lists.length + emails.length, 0);
});

test("bad input, bots and rate limits do nothing", async () => {
  for (const bad of [{ ...signup, email: "nope" }, { ...signup, stores: [] }, { ...signup, stores: ["other"] }, { ...signup, turnstile: undefined }, null])
    assert.equal((await post("/subscribe", bad)).status, 400);
  human = false;
  assert.equal((await post("/subscribe", signup)).status, 400);
  human = true;
  assert.equal((await post("/subscribe", signup, { ...env, LIMITER: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal(lists.length + emails.length, 0);
});

test("changed, expired and foreign links are refused", async () => {
  const token = await createToken(env, "rejoin", "a@example.com", ["epic"], Date.now() + 1000);
  const other = await createToken(env, "rejoin", "b@example.com", ["epic"]);
  assert.ok(await readToken(env, "rejoin", token));
  assert.equal(await readToken(env, "rejoin", `${other.split(".")[0]}.${token.split(".")[1]}`), null);
  assert.equal(await readToken(env, "rejoin", await createToken(env, "rejoin", "a@example.com", ["epic"], Date.now() - 1)), null);
  assert.equal(await readToken({ ...env, SIGNING_SECRET: "other" }, "rejoin", token), null);
  assert.equal((await post("/rejoin", { token: "junk" })).status, 400);
});

test("a failed signup is reported; a failed welcome email alone isn't", async () => {
  failing = "managecontact";
  assert.equal((await post("/subscribe", signup)).status, 502);
  failing = "/send";
  assert.equal((await post("/subscribe", signup)).status, 200);
  known = [{ ListID: GOG, IsUnsub: true }];
  assert.equal((await post("/subscribe", signup)).status, 502);
});

const fromSteam = () => post("/subscribe", { ...signup, stores: ["steam"] }, env, { Origin: STEAM_SITE });

test("a newsletter site's form joins its list and sends that site's welcome email", async () => {
  const res = await fromSteam();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), STEAM_SITE);
  assert.deepEqual(lists, [[STEAM, "addnoforce", who]]);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].Subject, "You're subscribed to Steam Free Games Mail");
  assert.equal(emails[0].From.Email, "hello@steamfreegamesmail.com");
  assert.ok(emails[0].HTMLPart.includes("/unsubscribe#") && !JSON.stringify(emails[0]).includes("[["));
  lists = [];
  assert.equal((await post("/unsubscribe", { token: tokenIn("unsubscribe") })).status, 200);
  assert.deepEqual(lists, [[STEAM, "unsub", who]]);
});

test("a newsletter site's signup still works when its welcome email can't be sent", async () => {
  for (const broken of [{ ...file, validUntil: Date.now() - 1 }, { ...file, html: "no link" }, {}]) {
    file = broken;
    assert.equal((await fromSteam()).status, 200);
  }
  failing = "welcome-email.json";
  assert.equal((await fromSteam()).status, 200);
  assert.equal(lists.length, 4);
  assert.equal(emails.length, 0); // their scheduled run sends it instead
});

test("on a newsletter site, someone who left gets only the rejoin link, and a subscriber nothing", async () => {
  known = [{ ListID: STEAM, IsUnsub: true }];
  await fromSteam();
  assert.equal(lists.length, 0);
  assert.equal(emails.length, 1);
  assert.ok(tokenIn("rejoin") && !tokenIn("unsubscribe"));
  emails = [];
  known = [{ ListID: STEAM, IsUnsub: false }];
  await fromSteam();
  assert.equal(lists.length + emails.length, 0);
});

test("only the listed sites may call from a browser", async () => {
  const origin = async (site) => {
    const preflight = new Request("https://api.test/subscribe", { method: "OPTIONS", headers: { Origin: site } });
    return (await worker.fetch(preflight, env)).headers.get("Access-Control-Allow-Origin");
  };
  assert.equal(await origin(STEAM_SITE), STEAM_SITE);
  for (const other of ["https://evil.example", "https://steamfreegamesmail.com.evil.example", "https://freegamesmail.com"])
    assert.equal(await origin(other), "https://freegamesmail.com");
});

const request = (body = { email: " Player@Example.com" }, origin = STEAM_SITE, e = env) => post("/request", body, e, { Origin: origin });

test("the backup form adds nobody until the emailed link is used, and only to that site's list", async () => {
  assert.equal((await request()).status, 200);
  assert.equal(lists.length, 0);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].To[0].Email, who);
  assert.equal(emails[0].From.Email, "hello@steamfreegamesmail.com");
  const token = tokenIn("confirm");
  assert.ok(emails[0].TextPart.includes(`${STEAM_SITE}/confirm#${token}`) && emails[0].HTMLPart.includes(token));
  for (const other of ["/rejoin", "/unsubscribe"]) assert.equal((await post(other, { token })).status, 400);
  assert.equal((await post("/confirm", { token })).status, 200);
  assert.deepEqual(lists, [[STEAM, "addforce", who]]);
});

test("the backup form sends nothing to subscribers, bots, or someone who got enough of these", async () => {
  known = [{ ListID: STEAM, IsUnsub: false }];
  assert.equal((await request()).status, 200);
  known = null;
  assert.equal((await request({ email: who, website: "http://spam" })).status, 200);
  sentToday = 3;
  assert.equal((await request()).status, 200);
  sentToday = 0;
  assert.equal((await request({ email: "nope" })).status, 400);
  assert.equal((await request(null)).status, 400);
  assert.equal((await request(undefined, "https://evil.example")).status, 403);
  assert.equal((await request(undefined, STEAM_SITE, { ...env, LIMITER: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal(emails.length + lists.length, 0);
});

test("the backup form works for someone who left or is only on another list, and reports failures", async () => {
  for (const before of [[{ ListID: STEAM, IsUnsub: true }], [{ ListID: EPIC, IsUnsub: false }]]) {
    known = before;
    await request();
  }
  assert.equal(emails.length, 2);
  failing = "/send";
  assert.equal((await request()).status, 502);
});
