# free_games_mail

One page for the three newsletters: what's free now on Epic, Steam and GOG, and one signup form for all of them. For freegamesmail.com, served by GitHub Pages from `/docs` on `master`.

- `pages.js` holds the content of every page and `layout.js` the shared metadata, nav and footer. `build.js` writes them to `docs/`, with `sitemap.xml` and `llms.txt`. Don't edit the HTML in `docs/`.
- The games come from the data files in `epicfreegamesmail`, `steamfreegamesmail` and `gogfreegamesmail`. The workflow rebuilds twice an hour. Those repos must stay public and keep those file paths.
- Pages here cover all three stores. Anything about a single store belongs on that store's own site, so the sites don't compete in search.

```bash
npm run build      # rebuild the site
npm run site:dev   # serve docs/ at http://localhost:8766
npm run signup:dev # in a second terminal: a test signup service, so the form works locally. Sends no email.
```

## Signup

The form posts to `worker/index.js`, a Cloudflare Worker. It adds the address to the Mailjet list of each selected store straight away (single opt-in) and sends a welcome email with an unsubscribe link. Someone who unsubscribed before isn't added back: their email has a link to rejoin. Someone already on every list gets no email. There's no database: the links carry the address and stores, signed, so changing `SIGNING_SECRET` breaks links already sent. The Mailjet list IDs are at the top of the worker.

The forms on the Epic, Steam and GOG sites (`signup.js` in their repos) use this worker too. `STORE_SITES` in `wrangler.toml` lists them, and each must be a hostname on the Turnstile widget. Their signups get that site's own welcome email, which each repo publishes as `welcome-email.json`. If it can't be sent, the scheduled `send-welcome.js` in that repo sends it later.

To set it up (Wrangler needs Node 22):

1. Verify `freegamesmail.com` as a sending domain in Mailjet and add its SPF and DKIM records.
2. In the Cloudflare dashboard, create a Turnstile widget for `freegamesmail.com`. It gives you a site key and a secret key.
3. From `worker/`, run `npx wrangler login`, then `npx wrangler deploy`.
4. Add the secrets with `npx wrangler secret put <NAME>`: `MJ_APIKEY_PUBLIC`, `MJ_APIKEY_PRIVATE`, `TURNSTILE_SECRET` and `SIGNING_SECRET` (any long random string, e.g. from `openssl rand -hex 32`).
5. Put the worker's URL and the Turnstile site key in `config.js` and run `npm run build`.

`npm test` checks the worker with Mailjet and Turnstile faked.
