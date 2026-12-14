// Run with: npm test (Node 20+). Mailjet and Turnstile are faked, so nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import worker, { createToken, readToken } from "./index.js";

const STEAM_SITE = "https://steamfreegamesmail.com";
const env = { SITE: "https://freegamesmail.com", STORE_SITES: `https://epicfreegamesmail.com ${STEAM_SITE}`, FROM_EMAIL: "from@example.com", SIGNING_SECRET: "test", MJ_APIKEY_PUBLIC: "a", MJ_APIKEY_PRIVATE: "b", TURNSTILE_SECRET: "c", LIMITER: { limit: async () => ({ success: true }) } };
const EPIC = 10422731, STEAM = 10597921, GOG = 10608265;
let lists, emails, human, known, failing;
test.beforeEach(() => { lists = []; emails = []; human = true; known = null; failing = ""; });
globalThis.fetch = async (url, init) => {
  if (url.includes("turnstile")) return Response.json({ success: human });
  if (failing && url.includes(failing)) return Response.json({}, { status: 500 });
  if (url.endsWith("/getcontactslists")) return known ? Response.json({ Data: known }) : Response.json({}, { status: 404 });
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

test("a newsletter site's form joins its list, and leaves the welcome email to that site", async () => {
  const fromSteam = { ...signup, stores: ["steam"] };
  const res = await post("/subscribe", fromSteam, env, { Origin: STEAM_SITE });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), STEAM_SITE);
  assert.deepEqual(lists, [[STEAM, "addnoforce", who]]);
  assert.equal(emails.length, 0);
  // Someone who left before still needs the rejoin link, which only this service sends.
  known = [{ ListID: STEAM, IsUnsub: true }];
  lists = [];
  await post("/subscribe", fromSteam, env, { Origin: STEAM_SITE });
  assert.equal(lists.length, 0);
  assert.ok(tokenIn("rejoin") && !tokenIn("unsubscribe"));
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
