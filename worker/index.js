// The signup form's backend, a Cloudflare Worker. Stores nothing itself.
//   POST /subscribe    { email, stores, turnstile }  adds the address to the Mailjet lists and
//                                                    sends a welcome email
//   POST /unsubscribe  { token }                     the welcome email's "unsubscribe" link
//   POST /rejoin       { token }                     its "rejoin" link, see subscribe()
//   POST /request      { email, website }            the backup form on the three newsletter sites
//                                                    (STORE_SITES): emails a confirmation link
//   POST /confirm      { token }                     that link: adds the address to the site's list
// /subscribe also still accepts those sites, with their own welcome email, see storeWelcome().
// Their forms don't use it now: the Turnstile check got stuck on some phones.
// The links carry the address and stores, signed, so there's no database.
// Settings are in wrangler.toml; secrets are listed in README.md.
const LISTS = {
  epic: { id: 10422731, name: "Epic Free Games Mail", when: "every Thursday, and often daily over the holidays", from: "hello@epicfreegamesmail.com", sender: "EFGM Newsletter", campaign: "efgm-welcome", color: "#2f6fe0" },
  steam: { id: 10597921, name: "Steam Free Games Mail", when: "when a paid game goes free, at most once a day", from: "hello@steamfreegamesmail.com", sender: "Steam Free Games Mail", campaign: "sfgm-welcome", color: "#5c7e10" },
  gog: { id: 10608265, name: "GOG Free Games Mail", when: "when a paid game goes free, at most once a day", from: "hello@gogfreegamesmail.com", sender: "GOG Free Games Mail", campaign: "gfgm-welcome", color: "#7a3fc4" },
};
const REJOIN_DAYS = 7;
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

// action is "unsubscribe" or "rejoin"; a link for one can't be used for the other.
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

// The backup form has no Turnstile check, so nobody is added until they click the emailed link.
// Bots are held back by a hidden field (website), the rate limits and MAX_CONFIRM_EMAILS.
async function requestConfirmation(env, request) {
  const store = storeAt(env, request);
  if (!store) return [403, "This form only works on our own sites."];
  const input = await request.json().catch(() => null);
  const email = emailIn(input);
  if (!email) return [400, "Check your email address."];
  if (input.website) return [200, "ok"]; // people can't see that field
  if (await tooMany(env, request.headers.get("CF-Connecting-IP") || "unknown", email)) return TOO_MANY;

  // The answer stays the same when no email is sent, so the form doesn't reveal who is subscribed.
  const entry = (await listsOf(env, email)).find((l) => l.ListID === LISTS[store].id);
  if (entry && !entry.IsUnsub) return [200, "ok"];
  const since = Math.floor(Date.now() / 1000) - 86400;
  const sent = await mailjet(env, `v3/REST/message?ContactAlt=${encodeURIComponent(email)}&CustomID=confirm&FromTS=${since}&Limit=${MAX_CONFIRM_EMAILS}`);
  if (sent.Data.length >= MAX_CONFIRM_EMAILS) return [200, "ok"];

  await mailjet(env, "v3.1/send", { Messages: [await confirmation(env, email, store)] });
  return [200, "ok"];
}

async function confirmation(env, email, store) {
  const { name, from, sender, when, color } = LISTS[store];
  const token = await createToken(env, "confirm", email, [store], Date.now() + CONFIRM_DAYS * 86400000);
  const url = `${env.STORE_SITES[store]}/confirm#${token}`;
  const subject = `Confirm your subscription to ${name}`;
  const intro = `Click to confirm and you'll get an email ${when}.`;
  const note = `The link works for ${CONFIRM_DAYS} days. If you didn't sign up, ignore this email and you won't hear from us again.`;
  return {
    From: { Email: from, Name: sender },
    To: [{ Email: email }],
    Subject: subject,
    CustomID: "confirm", // counted in requestConfirmation()
    TrackClicks: "disabled", // as in welcome()
    TextPart: `${intro}\n\nConfirm: ${url}\n\n${note}`,
    HTMLPart: `<div style="max-width:480px;margin:0 auto;padding:24px;font:16px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1a2233"><h1 style="font-size:22px;margin:0 0 12px">${subject}</h1><p style="margin:0">${intro}</p><p style="margin:20px 0"><a href="${url}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:${color};color:#ffffff;font-weight:600;text-decoration:none">Confirm subscription</a></p><p style="font-size:14px;color:#5b6579">${note}</p></div>`,
  };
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

  // Someone who unsubscribed from a list isn't put back just because their address was typed in:
  // it could be anyone. Their email has a link to rejoin instead.
  const known = await listsOf(env, email);
  const entry = (id) => known.find((l) => l.ListID === LISTS[id].id);
  const left = stores.filter((id) => entry(id)?.IsUnsub);
  const added = stores.filter((id) => !entry(id));
  for (const id of added) await setList(env, email, id, "addnoforce");

  // Already on every list: no email, so the form can't be used to flood a subscriber.
  const store = storeAt(env, request);
  if (store && added.includes(store)) {
    try {
      await mailjet(env, "v3.1/send", { Messages: [await storeWelcome(env, email, store)] });
    } catch (err) {
      console.error(err.message); // that site's scheduled send-welcome.js sends it instead
    }
  }
  const welcomed = store ? [] : added;
  if (welcomed.length || left.length) {
    try {
      await mailjet(env, "v3.1/send", { Messages: [await welcome(env, email, welcomed, left)] });
    } catch (err) {
      if (left.length) throw err; // without the email they can't rejoin
      console.error(err.message); // they're subscribed, so the signup still worked
    }
  }
  // The same answer in every case, so the form doesn't reveal who is subscribed.
  return [200, "ok"];
}

// The site publishes its welcome email as a file, with the games that are free right now
// (welcome-email.json, built in its repo). Only the unsubscribe link is added here.
// The subject and campaign must match that repo's send-welcome.js: that's how it knows this
// person was welcomed, and how it finds clicks on the unsubscribe button some mail apps add.
async function storeWelcome(env, email, store) {
  const list = LISTS[store];
  const res = await fetch(`${env.STORE_SITES[store]}/welcome-email.json`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${store} welcome email: HTTP ${res.status}`);
  const { html, text, validUntil } = await res.json();
  if (validUntil && validUntil <= Date.now()) throw new Error(`${store} welcome email: a game in it has ended`);
  const placeholder = "[[UNSUB_LINK_EN]]";
  if (!html?.includes(placeholder) || !text?.includes(placeholder)) throw new Error(`${store} welcome email: no unsubscribe link`);
  const unsubscribe = `${env.SITE}/unsubscribe#${await createToken(env, "unsubscribe", email, [store])}`;
  return {
    From: { Email: list.from, Name: list.sender },
    To: [{ Email: email }],
    Subject: `You're subscribed to ${list.name}`,
    CustomCampaign: list.campaign,
    TrackClicks: "disabled", // as in welcome()
    TextPart: text.replaceAll(placeholder, unsubscribe),
    HTMLPart: html.replaceAll(placeholder, unsubscribe),
  };
}

async function welcome(env, email, added, left) {
  const link = async (action, stores, expires) => `${env.SITE}/${action}#${await createToken(env, action, email, stores, expires)}`;
  const button = (url, label) => `<p style="margin:20px 0"><a href="${url}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:#2f6fe0;color:#ffffff;font-weight:600;text-decoration:none">${label}</a></p>`;
  const text = [];
  const html = [];
  if (added.length) {
    const unsubscribe = await link("unsubscribe", added);
    text.push(`You're signed up for:\n\n${added.map((id) => `- ${LISTS[id].name}: ${LISTS[id].when}`).join("\n")}`, `See what's free right now: ${env.SITE}/free-games`, "If this email landed in spam or Promotions, move it to your inbox so you don't miss a game.");
    html.push(`<p style="margin:0">You're signed up for:</p><ul>${added.map((id) => `<li style="margin-top:6px"><strong>${LISTS[id].name}</strong>: ${LISTS[id].when}</li>`).join("")}</ul>${button(`${env.SITE}/free-games`, "See what's free right now")}<p>If this email landed in spam or Promotions, move it to your inbox so you don't miss a game.</p>`);
    text.push(`Didn't sign up, or changed your mind? Unsubscribe: ${unsubscribe}`);
    html.push(`<p style="font-size:14px;color:#5b6579">Didn't sign up, or changed your mind? <a href="${unsubscribe}" style="color:#2f6fe0">Unsubscribe</a>.</p>`);
  }
  if (left.length) {
    const rejoin = await link("rejoin", left, Date.now() + REJOIN_DAYS * 86400000);
    const names = left.map((id) => LISTS[id].name).join(" and ");
    const note = `You unsubscribed from ${names} before, so we haven't added you back.`;
    text.unshift(`${note} To get it again, open this link within ${REJOIN_DAYS} days: ${rejoin}\n\nIf that wasn't you, ignore this.`);
    html.unshift(`<p style="margin:0">${note} If you'd like it again, use this button within ${REJOIN_DAYS} days. If that wasn't you, ignore it.</p>${button(rejoin, "Rejoin")}`);
  }
  const subject = added.length ? "Welcome to Free Games Mail" : "Rejoin Free Games Mail?";
  return {
    From: { Email: env.FROM_EMAIL, Name: "Free Games Mail" },
    To: [{ Email: email }],
    Subject: subject,
    TrackClicks: "disabled", // tracking rewrites links and could lose the part after "#"
    TextPart: text.join("\n\n"),
    HTMLPart: `<div style="max-width:480px;margin:0 auto;padding:24px;font:16px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1a2233"><h1 style="font-size:22px;margin:0 0 12px">${subject}</h1>${html.join("")}</div>`,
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
