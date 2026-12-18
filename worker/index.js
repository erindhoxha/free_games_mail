// The signup form's backend, a Cloudflare Worker. Stores nothing itself. Nobody joins a list until
// they use the link in a confirmation email (double opt-in).
//   POST /subscribe    { email, stores, turnstile }  the form on freegamesmail.com: emails a
//                                                    confirmation link for the stores picked
//   POST /request      { email, website }            the backup form on the three newsletter sites
//                                                    (STORE_SITES): the same, for that site's list
//   POST /confirm      { token }                     that link: adds the address to the lists
//   POST /unsubscribe  { token }                     the links in the welcome emails sent until
//   POST /rejoin       { token }                     December 2026, so those keep working
// The links carry the address and stores, signed, so there's no database.
// Settings are in wrangler.toml; secrets are listed in README.md.
const LISTS = {
  epic: { id: 10422731, name: "Epic Free Games Mail", when: "every Thursday, and often daily over the holidays", from: "hello@epicfreegamesmail.com", sender: "EFGM Newsletter", color: "#2f6fe0" },
  steam: { id: 10597921, name: "Steam Free Games Mail", when: "when a paid game goes free, at most once a day", from: "hello@steamfreegamesmail.com", sender: "Steam Free Games Mail", color: "#5c7e10" },
  gog: { id: 10608265, name: "GOG Free Games Mail", when: "when a paid game goes free, at most once a day", from: "hello@gogfreegamesmail.com", sender: "GOG Free Games Mail", color: "#7a3fc4" },
};
const CONFIRM_DAYS = 7;
const MAX_CONFIRM_EMAILS = 3; // per address per day

// Which newsletter site a request came from ("epic", "steam", "gog"), if any.
const storeAt = (env, request) => {
  const origin = request.headers.get("Origin");
  return Object.keys(env.STORE_SITES || {}).find((id) => env.STORE_SITES[id] === origin);
};

const encoder = new TextEncoder();
const toBase64Url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const signingKey = (env) =>
  crypto.subtle.importKey("raw", encoder.encode(env.SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

// action is "confirm", "unsubscribe" or "rejoin"; a link for one can't be used for another.
export async function createToken(env, action, email, stores, expires = null) {
  const body = toBase64Url(encoder.encode(JSON.stringify({ action, email, stores, expires })));
  return `${body}.${toBase64Url(await crypto.subtle.sign("HMAC", await signingKey(env), encoder.encode(body)))}`;
}

// The token's content, or null if it's for another action, was changed or has expired.
export async function readToken(env, action, token) {
  try {
    const [body, signature] = token.split(".");
    const valid = await crypto.subtle.verify("HMAC", await signingKey(env), fromBase64Url(signature), encoder.encode(body));
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(body)));
    return data.action === action && (!data.expires || data.expires > Date.now()) ? data : null;
  } catch {
    return null;
  }
}

async function mailjet(env, path, body) {
  const res = await fetch(`https://api.mailjet.com/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`${env.MJ_APIKEY_PUBLIC}:${env.MJ_APIKEY_PRIVATE}`)}` },
    body: body && JSON.stringify(body),
  });
  if (!body && res.status === 404) return { Data: [] }; // a contact Mailjet doesn't know
  if (!res.ok) throw new Error(`Mailjet ${body ? path : "lookup"}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

const setList = (env, email, store, action) =>
  mailjet(env, `v3/REST/contactslist/${LISTS[store].id}/managecontact`, { Email: email, Action: action });

async function isHuman(env, response, ip) {
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response, remoteip: ip }),
  });
  return (await res.json()).success === true;
}

const emailIn = (input) => {
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email) ? email : null;
};

async function tooMany(env, ip, email) {
  for (const key of [`ip:${ip}`, `email:${email}`]) if (!(await env.LIMITER.limit({ key })).success) return true;
  return false;
}
const TOO_MANY = [429, "Too many tries. Wait a minute and try again."];

const listsOf = async (env, email) => (await mailjet(env, `v3/REST/contact/${encodeURIComponent(email)}/getcontactslists`)).Data;

// The backup form has no Turnstile check. Bots are held back by a hidden field (website), the rate
// limits and MAX_CONFIRM_EMAILS.
async function requestConfirmation(env, request) {
  const store = storeAt(env, request);
  if (!store) return [403, "This form only works on our own sites."];
  const input = await request.json().catch(() => null);
  const email = emailIn(input);
  if (!email) return [400, "Check your email address."];
  if (input.website) return [200, "ok"]; // people can't see that field
  if (await tooMany(env, request.headers.get("CF-Connecting-IP") || "unknown", email)) return TOO_MANY;
  return sendConfirmation(env, email, [store], storeEmail(env, store));
}

async function subscribe(env, request) {
  const input = await request.json().catch(() => null);
  const email = emailIn(input);
  const stores = Array.isArray(input?.stores) ? Object.keys(LISTS).filter((id) => input.stores.includes(id)) : [];
  if (!email) return [400, "Check your email address."];
  if (!stores.length) return [400, "Pick at least one store."];

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (typeof input.turnstile !== "string" || !(await isHuman(env, input.turnstile, ip)))
    return [400, "The spam check didn't pass. Try again."];
  if (await tooMany(env, ip, email)) return TOO_MANY;
  return sendConfirmation(env, email, stores, sharedEmail(env));
}

// Emails a link that adds the address to the lists it isn't on yet (or has left).
// The answer stays the same when no email is sent, so the forms don't reveal who is subscribed.
async function sendConfirmation(env, email, stores, style) {
  const known = await listsOf(env, email);
  const wanted = stores.filter((id) => !known.some((l) => l.ListID === LISTS[id].id && !l.IsUnsub));
  if (!wanted.length) return [200, "ok"];
  const since = Math.floor(Date.now() / 1000) - 86400;
  const sent = await mailjet(env, `v3/REST/message?ContactAlt=${encodeURIComponent(email)}&CustomID=confirm&FromTS=${since}&Limit=${MAX_CONFIRM_EMAILS}`);
  if (sent.Data.length >= MAX_CONFIRM_EMAILS) return [200, "ok"];
  await mailjet(env, "v3.1/send", { Messages: [await confirmation(env, email, wanted, style)] });
  return [200, "ok"];
}

// Whose name the confirmation email is in, and whose /confirm page its link opens.
const storeEmail = (env, store) => {
  const { name, from, sender, color } = LISTS[store];
  return { name, from, sender, color, site: env.STORE_SITES[store] };
};
const sharedEmail = (env) => ({ name: "Free Games Mail", from: env.FROM_EMAIL, sender: "Free Games Mail", color: "#2f6fe0", site: env.SITE, listed: true });

async function confirmation(env, email, stores, { name, from, sender, color, site, listed }) {
  const token = await createToken(env, "confirm", email, stores, Date.now() + CONFIRM_DAYS * 86400000);
  const url = `${site}/confirm#${token}`;
  const subject = `Confirm your subscription to ${name}`;
  const intro = listed ? "Click to confirm and you'll get:" : `Click to confirm and you'll get an email ${LISTS[stores[0]].when}.`;
  const items = listed ? stores.map((id) => [LISTS[id].name, LISTS[id].when]) : [];
  const textList = items.map(([title, when]) => `\n- ${title}: ${when}`).join("");
  const htmlList = items.length ? `<ul>${items.map(([title, when]) => `<li style="margin-top:6px"><strong>${title}</strong>: ${when}</li>`).join("")}</ul>` : "";
  const note = `The link works for ${CONFIRM_DAYS} days. If you didn't sign up, ignore this email and you won't hear from us again.`;
  return {
    From: { Email: from, Name: sender },
    To: [{ Email: email }],
    Subject: subject,
    CustomID: "confirm", // counted in sendConfirmation()
    TrackClicks: "disabled", // tracking rewrites links and could lose the part after "#"
    TextPart: `${intro}${textList}\n\nConfirm: ${url}\n\n${note}`,
    HTMLPart: `<div style="max-width:480px;margin:0 auto;padding:24px;font:16px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1a2233"><h1 style="font-size:22px;margin:0 0 12px">${subject}</h1><p style="margin:0">${intro}</p>${htmlList}<p style="margin:20px 0"><a href="${url}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:${color};color:#ffffff;font-weight:600;text-decoration:none">Confirm subscription</a></p><p style="font-size:14px;color:#5b6579">${note}</p></div>`,
  };
}

// The links in the emails. Repeating them is harmless.
const linkHandler = (action, mailjetAction) => async (env, request) => {
  const input = await request.json().catch(() => null);
  const data = typeof input?.token === "string" ? await readToken(env, action, input.token) : null;
  if (!data) return [400, "This link has expired or isn't complete."];
  for (const id of data.stores) await setList(env, data.email, id, mailjetAction);
  return [200, "ok", { stores: data.stores }];
};
const HANDLERS = {
  "/subscribe": subscribe,
  "/unsubscribe": linkHandler("unsubscribe", "unsub"),
  "/rejoin": linkHandler("rejoin", "addforce"),
  "/request": requestConfirmation,
  "/confirm": linkHandler("confirm", "addforce"),
};

export default {
  async fetch(request, env) {
    const allowed = env.STORE_SITES?.[storeAt(env, request)] || env.SITE;
    const headers = { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const handler = HANDLERS[new URL(request.url).pathname];
    if (!handler || request.method !== "POST") return new Response("Not found", { status: 404, headers });
    let result;
    try {
      result = await handler(env, request);
    } catch (err) {
      console.error(err.message);
      result = [502, "Something went wrong on our side. Try again in a minute."];
    }
    const [status, message, extra] = result;
    return Response.json({ message, ...extra }, { status, headers });
  },
};
