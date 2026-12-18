// Run with: npm test (Node 20+). Mailjet and Turnstile are faked, so nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import worker, { createToken, readToken } from "./index.js";

const STEAM_SITE = "https://steamfreegamesmail.com";
const env = { SITE: "https://freegamesmail.com", STORE_SITES: { epic: "https://epicfreegamesmail.com", steam: STEAM_SITE }, FROM_EMAIL: "from@example.com", SIGNING_SECRET: "test", MJ_APIKEY_PUBLIC: "a", MJ_APIKEY_PRIVATE: "b", TURNSTILE_SECRET: "c", LIMITER: { limit: async () => ({ success: true }) } };
const EPIC = 10422731, STEAM = 10597921, GOG = 10608265;
let lists, emails, human, known, failing, sentToday;
test.beforeEach(() => { lists = []; emails = []; human = true; known = null; failing = ""; sentToday = 0; });
globalThis.fetch = async (url, init) => {
  if (url.includes("turnstile")) return Response.json({ success: human });
  if (failing && url.includes(failing)) return Response.json({}, { status: 500 });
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

test("signing up adds nobody until the emailed link is used, then only to the chosen lists", async () => {
  assert.equal((await post("/subscribe", signup)).status, 200);
  assert.equal(lists.length, 0);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].From.Email, "from@example.com");
  assert.ok(emails[0].TextPart.includes("Epic Free") && emails[0].TextPart.includes("GOG Free") && !emails[0].TextPart.includes("Steam"));
  const token = tokenIn("confirm");
  assert.ok(emails[0].HTMLPart.includes(`https://freegamesmail.com/confirm#${token}`));
  const res = await post("/confirm", { token });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).stores, ["epic", "gog"]);
  assert.deepEqual(lists, [[EPIC, "addforce", who], [GOG, "addforce", who]]);
});

test("only lists the address isn't on, or has left, are offered", async () => {
  known = [{ ListID: EPIC, IsUnsub: false }, { ListID: GOG, IsUnsub: true }];
  await post("/subscribe", signup);
  await post("/confirm", { token: tokenIn("confirm") });
  assert.deepEqual(lists, [[GOG, "addforce", who]]);
});

test("the links in old welcome emails still work", async () => {
  assert.equal((await post("/unsubscribe", { token: await createToken(env, "unsubscribe", who, ["epic"]) })).status, 200);
  assert.equal((await post("/rejoin", { token: await createToken(env, "rejoin", who, ["gog"]) })).status, 200);
  assert.deepEqual(lists, [[EPIC, "unsub", who], [GOG, "addforce", who]]);
});

test("an existing subscriber, or someone who got enough of these, gets no email", async () => {
  known = [{ ListID: EPIC, IsUnsub: false }, { ListID: GOG, IsUnsub: false }];
  assert.equal((await post("/subscribe", signup)).status, 200);
  known = null;
  sentToday = 3;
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

test("a confirmation email or list change that fails is reported", async () => {
  failing = "/send";
  assert.equal((await post("/subscribe", signup)).status, 502);
  failing = "managecontact";
  assert.equal((await post("/confirm", { token: await createToken(env, "confirm", who, ["epic"]) })).status, 502);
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
