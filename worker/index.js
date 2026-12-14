// The signup form's backend, a Cloudflare Worker. Stores nothing itself.
//   POST /subscribe    { email, stores, turnstile }  adds the address to the Mailjet lists and
//                                                    sends a welcome email
//   POST /unsubscribe  { token }                     the welcome email's "unsubscribe" link
//   POST /rejoin       { token }                     its "rejoin" link, see subscribe()
// The forms on the three newsletter sites (STORE_SITES) use /subscribe too. Those sites send their
// own welcome email within about 10 minutes (send-welcome.js in their repos), so this doesn't.
// The links carry the address and stores, signed, so there's no database.
// Settings are in wrangler.toml; secrets are listed in README.md.
const LISTS = {
  epic: { id: 10422731, name: "Epic Free Games Mail", when: "every Thursday, and often daily over the holidays" },
  steam: { id: 10597921, name: "Steam Free Games Mail", when: "when a paid game goes free, at most once a day" },
  gog: { id: 10608265, name: "GOG Free Games Mail", when: "when a paid game goes free, at most once a day" },
};
const REJOIN_DAYS = 7;

const storeSites = (env) => (env.STORE_SITES || "").split(/\s+/).filter(Boolean);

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

async function subscribe(env, request) {
  const input = await request.json().catch(() => null);
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const stores = Array.isArray(input?.stores) ? Object.keys(LISTS).filter((id) => input.stores.includes(id)) : [];
  if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return [400, "Check your email address."];
  if (!stores.length) return [400, "Pick at least one store."];

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (typeof input.turnstile !== "string" || !(await isHuman(env, input.turnstile, ip)))
    return [400, "The spam check didn't pass. Try again."];
  for (const key of [`ip:${ip}`, `email:${email}`])
    if (!(await env.LIMITER.limit({ key })).success) return [429, "Too many tries. Wait a minute and try again."];

  // Someone who unsubscribed from a list isn't put back just because their address was typed in:
  // it could be anyone. Their email has a link to rejoin instead.
  const known = (await mailjet(env, `v3/REST/contact/${encodeURIComponent(email)}/getcontactslists`)).Data;
  const entry = (id) => known.find((l) => l.ListID === LISTS[id].id);
  const left = stores.filter((id) => entry(id)?.IsUnsub);
  const added = stores.filter((id) => !entry(id));
  for (const id of added) await setList(env, email, id, "addnoforce");

  // Already on every list: no email, so the form can't be used to flood a subscriber.
  const welcomed = storeSites(env).includes(request.headers.get("Origin")) ? [] : added;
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

// The two links in the email. Repeating either is harmless.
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
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowed = storeSites(env).includes(origin) ? origin : env.SITE;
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
