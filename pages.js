// The content of every page. Each takes the games from build.js, so numbers and lists in the
// text are always current. To add a page, add an entry here: nav, footer, sitemap.xml and
// llms.txt follow.
const fs = require("fs");
const path = require("path");
const { esc } = require("./layout");
const { browser, yearPages, SCRIPT } = require("./gamelist");
const { SIGNUP_API, TURNSTILE_SITE_KEY, SUBSCRIBERS } = require("./config");

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const day = (date) => {
  const d = new Date(date);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
// "Dec 17, 4 PM GMT"
const when = (date) => {
  const d = new Date(date);
  const h = d.getUTCHours();
  const minutes = d.getUTCMinutes() ? `:${String(d.getUTCMinutes()).padStart(2, "0")}` : "";
  return `${day(d)}, ${h % 12 || 12}${minutes} ${h < 12 ? "AM" : "PM"} GMT`;
};

const STORES = [
  {
    id: "epic", name: "Epic Games Store", short: "Epic", mail: "Epic Free Games Mail", site: "https://epicfreegamesmail.com",
    when: "Every Thursday, often daily over the holidays",
    desc: "An email with the new free games and the deadline to claim them.",
    none: "Nothing free right now. New games arrive on Thursdays.",
  },
  {
    id: "steam", name: "Steam", short: "Steam", mail: "Steam Free Games Mail", site: "https://steamfreegamesmail.com",
    when: "Random days, often gone in a day or two",
    desc: "An email when a paid game goes free, at most once a day. Free weekends included.",
    none: "Nothing free right now. Giveaways come at random.",
  },
  {
    id: "gog", name: "GOG", short: "GOG", mail: "GOG Free Games Mail", site: "https://gogfreegamesmail.com",
    when: "Random days, usually for a few days",
    desc: "An email when a paid game goes free, at most once a day. Yours to keep, DRM-free.",
    none: "Nothing free right now. Giveaways come at random.",
  },
];

// The stores' own logos, as drawn by Simple Icons (simpleicons.org). style.css uses the same files in the game list.
const LOGOS = Object.fromEntries(STORES.map((s) => [s.id, fs.readFileSync(path.join(__dirname, "docs", "img", "stores", `${s.id}.svg`), "utf8").match(/<path[^>]*>/)[0]]));
const logo = (s) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${LOGOS[s.id]}</svg>`;

function row(g, detail) {
  const image = g.image ? `<img src="${esc(g.image)}" alt="" loading="lazy" onerror="this.remove()" />` : "";
  const text = `<span class="thumb">${image}</span><span><strong>${esc(g.title)}</strong><small>${esc(detail)}</small></span>`;
  return `
            <li>${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${text}</a>` : `<div>${text}</div>`}</li>`;
}
// A game as a large picture with its name below, for the list page.
const tile = (g) => `
          <li><a href="${esc(g.url)}" target="_blank" rel="noopener"><span class="thumb">${g.image ? `<img src="${esc(small(g.image))}" alt="" loading="lazy" onerror="this.remove()" />` : ""}</span><strong>${esc(g.title)}</strong><small>${esc(liveDetail(g))}</small></a></li>`;
const liveDetail = (g) => `${g.weekend ? "Free weekend" : "Free to keep"}${g.until ? `, until ${when(g.until)}` : ""}`;
const liveList = (store, live) =>
  live.length
    ? `<ul class="games">${live.map((g) => row(g, liveDetail(g))).join("")}
          </ul>`
    : `<p>${store.none}</p>`;

// Each row: the question, then the Epic, Steam and GOG answers. A * marks the answer that sets a
// store apart, which gets that store's colour. The roles keep it a table for screen readers when
// the phone layout changes its display.
const COMPARISON_ROWS = [
  ["How often", "*Every week", "At random", "At random"],
  ["Day", "*Thursday, 11 AM Eastern", "No fixed day", "No fixed day"],
  ["Time to claim", "Usually a week, or a day in the holidays", "Often a day or two", "Usually a few days"],
  ["Who picks the game", "Epic", "The game's publisher", "GOG"],
  ["Free weekends", "Rare", "*Common", "Rare"],
  ["DRM", "Depends on the game", "Depends on the game", "*None"],
];
const COMPARISON = `<div class="table compare"><table role="table">
          <thead role="rowgroup"><tr role="row"><td role="cell"></td>${STORES.map((s) => `<th scope="col" role="columnheader" class="${s.id}"><span>${logo(s)}${s.short}</span></th>`).join("")}</tr></thead>
          <tbody role="rowgroup">${COMPARISON_ROWS.map(([label, ...answers]) => `
            <tr role="row"><th scope="row" role="rowheader">${label}</th>${answers.map((a, i) => `<td role="cell" class="${STORES[i].id}">${a.startsWith("*") ? `<strong>${a.slice(1)}</strong>` : a}</td>`).join("")}</tr>`).join("")}
          </tbody>
        </table></div>`;

const SIGNUP_SCRIPT = `
    <script src="/signup.js" defer></script>`;

// Smaller pictures for the tiles: Epic's are up to 2560px wide, and GOG's are about 2 MB.
const small = (url) => {
  if (/^https:\/\/cdn1\.epicgames\.com\/[^?]+$/.test(url)) return `${url}?h=270&w=480&resize=1`;
  return url.replace(/^(https:\/\/images\.gog-statics\.com\/[0-9a-f]{64})\.(?:png|jpe?g|webp)$/, "$1_product_card_v2_mobile_slider_639.webp");
};
// A past giveaway on the home page.
const givenTile = (g) => {
  const inner = `<span class="thumb">${g.image ? `<img src="${esc(small(g.image))}" alt="" loading="lazy" onerror="this.remove()" />` : ""}</span><strong>${esc(g.title)}</strong><small>${day(g.from)}${g.price ? `, normally $${g.price.toFixed(2)}` : ""}</small>`;
  return `
          <li>${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${inner}</a>` : inner}</li>`;
};

function home({ live, given }) {
  const cards = STORES.map((s) => `
        <article class="card ${s.id}" id="${s.id}">
          <header>
            ${logo(s)}
            <h2><label for="pick-${s.id}">${s.name}</label></h2>
            <label class="pick"><input type="checkbox" class="switch" role="switch" id="pick-${s.id}" name="store" value="${s.id}" data-name="${s.short}" form="signup-form" aria-label="${s.name} emails" checked /></label>
          </header>
          <p class="when">${s.when}</p>
          <p>${s.desc}</p>
          <h3>Free ${s.short} games right now</h3>
          ${liveList(s, live[s.id])}
          <a class="more" href="/free-games?store=${s.short}#games">All ${s.short} giveaways</a>
          <a class="visit" href="${s.site}">Visit ${s.mail}</a>
        </article>`).join("");
  return {
    slug: "", name: "Home",
    title: "Free Games on Epic, Steam and GOG by Email | Free Games Mail",
    description: "See which games are free on Epic, Steam and GOG right now, and get an email when new ones drop. Pick one store or all three. Free, no spam.",
    body: `<div class="intro">
        <h1>Free games on Epic, Steam and GOG</h1>
        <p>All three stores give away paid games. Free Games Mail emails you when they do. Pick one store or all three: each is its own newsletter, so you can leave one and keep the others.</p>
      </div>
      <section class="signup" id="subscribe" aria-label="Sign up">
        <form id="signup-form" action="${SIGNUP_API}/subscribe" method="post">
          <label for="email">Email address</label>
          <div class="field">
            <input id="email" name="email" type="email" autocomplete="email" maxlength="254" placeholder="john@doe.com" required />
            <button class="button">Sign up</button>
          </div>
          <div class="cf-turnstile" data-sitekey="${TURNSTILE_SITE_KEY}" data-theme="dark" data-appearance="interaction-only"></div>
          <p role="status"></p>
          <ul class="numbers">
            <li><strong>$${(Math.floor(given.value / 10) * 10).toLocaleString("en-US")}+</strong> <span class="long">in free games</span><span class="short">saved</span></li>
            <li><strong>${SUBSCRIBERS}</strong> subscribers</li>
            <li><strong>${given.count}</strong> giveaways<span class="long"> in 12 months</span></li>
          </ul>
          <p class="picked" id="picked" aria-live="polite">You'll get emails for Epic, Steam and GOG. Click a store below to change that.</p>
          <p class="small">By signing up you agree to get these emails. Unsubscribe any time. <a href="/privacy-policy">Privacy policy</a></p>
          <noscript><p>The form needs JavaScript. You can also sign up at ${STORES.map((s) => `<a href="${s.site}">${s.mail}</a>`).join(", ")}.</p></noscript>
        </form>
        <div id="signup-done" tabindex="-1" hidden>
          <h2>Almost done! Check your email.</h2>
          <p>We've sent a confirmation link to <strong></strong>. Click it to start getting free games.</p>
          <p class="small">Can't find it? Look in your spam folder. If you already get all the newsletters you picked, you won't get one.</p>
        </div>
      </section>
      <section class="cards" aria-label="Stores">${cards}
      </section>
      <section class="given">
        <h2>Latest free games</h2>
        <p>Paid games the three stores gave away to keep. Some are over: sign up and you won't miss the next ones.</p>${STORES.map((s) => `
        <div class="box ${s.id}">
          <header>
            ${logo(s)}
            <h3>${s.name}</h3>
            <a href="/free-games?store=${s.short}#games">All ${s.short} giveaways</a>
          </header>
          <ul class="tiles">${given.latest(s.short).map(givenTile).join("")}
          </ul>
        </div>`).join("")}
      </section>
      <section class="text wide">
        <h2>How the three stores compare</h2>
        <p>Epic is the only one with a schedule. Steam and GOG giveaways can start any day, so they're the easiest to miss.</p>
        ${COMPARISON}
        <p><a href="/epic-vs-steam-vs-gog">More on how Epic, Steam and GOG giveaways differ</a></p>
      </section>
      <section class="text">
        <h2>How it works</h2>
        <ol>
          <li>Pick the stores you want and enter your email.</li>
          <li>Click the link in the email we send you, to confirm it's your address. Check spam if it isn't there.</li>
          <li>Get an email when that store has a free game, with a link to claim it.</li>
        </ol>
      </section>`,
    faq: [
      ["Can I change which stores I get later?", "Yes. To drop one, use the unsubscribe link in that newsletter: the others keep coming. To add one, sign up again with that store selected and confirm it by email."],
      ["Do I keep the games?", `Yes, if you claim them while they're free. Steam's free weekends are the exception: you can play for a few days, but the game isn't yours to keep. <a href="/free-to-keep-vs-free-weekend">What the difference means</a>.`],
      ["How many emails will I get?", "Epic sends one a week, and more during its daily holiday giveaways. Steam and GOG send one only when something is free, at most once a day each."],
      ["Does it cost anything?", "No. All three are free, and you can unsubscribe from any email."],
    ],
    script: SIGNUP_SCRIPT + `
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`,
  };
}

// "A", "A and B" or "A, B and C"
const names = (games) => {
  const titles = games.map((g) => esc(g.title));
  return titles.length > 1 ? `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}` : titles[0] || "";
};
// What's free now on one store: one or two games as large pictures, more as a compact list, or an empty box.
const freeNow = (s, games) => `
        <section class="box ${s.id}" id="${s.id}">
          <header>${logo(s)}<h2>${s.name}</h2>${games.length ? `<span class="count">${games.length} free</span>` : ""}</header>
          ${!games.length ? `<p class="idle"><strong>Nothing free right now</strong><a href="/#email">Get an email when there is</a></p>`
            : games.length < 3 ? `<ul class="tiles">${games.map(tile).join("")}
          </ul>` : liveList(s, games)}
        </section>`;
const steamAnswer = (games) => {
  const keep = games.filter((g) => !g.weekend);
  const weekend = games.filter((g) => g.weekend);
  if (!games.length) return "Not at the moment. Steam giveaways come at random and often last only a day or two.";
  return [
    keep.length ? `Free to keep: ${names(keep)}.` : "There are none to keep at the moment.",
    weekend.length ? `Free to play for a few days: ${names(weekend)}.` : "",
  ].join(" ").trim();
};

function freeGames({ live, all }) {
  return {
    slug: "free-games", name: "Free PC games right now",
    title: "Free PC Games Right Now on Epic, Steam and GOG",
    description: "Every paid PC game that's free right now on the Epic Games Store, Steam and GOG, plus every past giveaway by year and platform.",
    script: SCRIPT,
    body: `<div class="intro">
        <h1>Free PC games right now</h1>
        <p>Paid games that are currently free on Epic, Steam and GOG. Games that are always free to play aren't listed.</p>
      </div>
      <div class="free-now">${STORES.map((s) => freeNow(s, live[s.id])).join("")}
      </div>
      <h2 class="every" id="games">Every free game so far</h2>
      <p>${all.length.toLocaleString("en-US")} giveaways and free weekends. Pick a platform or a year, or search them all.</p>
      ${browser(all)}`,
    faq: [
      ["What free Epic games are there right now?", `${names(live.epic) || "None at the moment"}. Epic changes its free games every Thursday at 11 AM Eastern, and often daily around Christmas.`],
      ["Are there any free Steam games right now?", steamAnswer(live.steam)],
      ["Is GOG giving away a free game right now?", live.gog.length ? `Yes: ${names(live.gog)}. Claim it before the offer ends and it's yours to keep.` : "Not at the moment. GOG giveaways come at random and usually last a few days."],
      ["Are these games really free?", `Yes. They're paid games you can get for nothing for a limited time. Free weekends are the exception: you can play, but not keep them. You need a free account on the store. <a href="/how-to-claim-free-games">How to claim them</a>.`],
    ],
  };
}

function schedule({ holiday }) {
  return {
    slug: "when-are-games-free", name: "When games go free",
    title: "When Do Epic, Steam and GOG Give Away Free Games?",
    description: "Epic gives away games every Thursday at 11 AM Eastern. Steam and GOG have no fixed day. Here's when to look, and how long you get to claim each one.",
    body: `<div class="intro">
        <h1>When do Epic, Steam and GOG give away free games?</h1>
        <p>Epic changes its free games every Thursday at 11 AM Eastern. Steam and GOG have no schedule: a giveaway can start on any day.</p>
      </div>
      <section class="text">
        <h2>Epic Games Store: every Thursday</h2>
        <p>New games go live at 11 AM Eastern, which is 8 AM Pacific, 4 PM in the UK and 5 PM in central Europe. For a few weeks a year, when the US and Europe change their clocks on different dates, it's an hour earlier in Europe.</p>
        <p>The old games stop being free at the same moment, so Thursday morning in the US is also your last chance for last week's.</p>
        <h2>Epic's holiday giveaways: every day in December</h2>
        <p>Around Christmas, Epic switches to a new mystery game each day, and most are free for only 24 hours. In ${holiday.year} they started on ${day(holiday.start)} and Epic gave away ${holiday.count} games by the end of the year. The name stays hidden until each one unlocks. <a href="https://epicfreegamesmail.com/epic-mystery-games">See every Epic mystery game so far</a>.</p>
        <h2>Steam: any day, often for a day or two</h2>
        <p>On Steam the publisher decides when to give a game away, often to promote a sequel, an update or a sale. There's no page that announces them in advance, and the offer is often gone in a day or two.</p>
        <p>Free weekends are more regular. They usually start on a Thursday and end on Sunday or Monday, but <a href="/free-to-keep-vs-free-weekend">you don't keep those games</a>.</p>
        <h2>GOG: any day, usually for a few days</h2>
        <p>GOG gives games away now and then, often during its big seasonal sales. The offer normally appears as a banner on the GOG home page and lasts a few days.</p>
      </section>`,
    faq: [
      ["What time do Epic's free games change?", "Thursdays at 11 AM Eastern: 8 AM Pacific, 4 PM UK, 5 PM central Europe."],
      ["Does Steam give away a free game every week?", "No. Steam has free weekends most weeks, but games you can keep come at random."],
      ["Can I claim a game after the offer ends?", "No. If you miss it, you pay the normal price, unless the store gives it away again. Epic does repeat games: <a href=\"/epic-free-games-statistics\">see which ones</a>."],
    ],
  };
}

const claim = () => ({
  slug: "how-to-claim-free-games", name: "How to claim free games",
  title: "How to Claim Free Games on Epic, Steam and GOG",
  description: "Step by step: how to add a free game to your Epic, Steam or GOG library before the offer ends. You don't need to install it to keep it.",
  body: `<div class="intro">
        <h1>How to claim free games on Epic, Steam and GOG</h1>
        <p>You need a free account on the store, and you need to claim the game before the offer ends. You don't have to download it: once it's in your library, you can install it whenever you like.</p>
      </div>
      <section class="text">
        <h2>Epic Games Store</h2>
        <ol>
          <li>Log in at store.epicgames.com or in the Epic Games Launcher.</li>
          <li>Open the free game's page and check that the price shows as free.</li>
          <li>Click Get, then confirm the order. The total should be zero.</li>
          <li>The game is now in your library.</li>
        </ol>
        <h2>Steam</h2>
        <ol>
          <li>Log in at store.steampowered.com or in the Steam app.</li>
          <li>Open the game's store page and look for the 100% discount.</li>
          <li>Click Add to Account.</li>
          <li>The game is now in your library.</li>
        </ol>
        <p>If the button says Play Game and there's no 100% discount, it's probably a free weekend or a free-to-play game, not a giveaway.</p>
        <h2>GOG</h2>
        <ol>
          <li>Log in at gog.com.</li>
          <li>Find the giveaway banner on the home page, or open the game's own page if it's discounted to free.</li>
          <li>Click the button to claim it.</li>
          <li>The game is now in your library. You can download an installer and keep your own copy, because GOG games have no DRM.</li>
        </ol>
        <h2>If it doesn't work</h2>
        <ul>
          <li><strong>The price isn't zero.</strong> The offer has ended, or you're looking at a different edition of the game.</li>
          <li><strong>The game isn't available in your region.</strong> Some giveaways leave out certain countries.</li>
          <li><strong>It says you already own it.</strong> You may have claimed it in an earlier giveaway. Check your library.</li>
        </ul>
      </section>`,
  faq: [
    ["Do I need to install the game to keep it?", "No. Claiming it is enough."],
    ["Do I need a credit card?", "Not normally. A giveaway costs nothing, so be careful with any site that asks for card details to give you a free game."],
    ["Can I claim games from my phone?", "Yes. Log in to the store in your phone's browser and claim the game there, then install it on your PC later."],
  ],
});

const weekends = () => ({
  slug: "free-to-keep-vs-free-weekend", name: "Free to keep or free weekend?",
  title: "Free to Keep vs Free Weekend: What's the Difference?",
  description: "A free-to-keep game stays in your library for good. A free weekend lets you play for a few days. How to tell which one you're looking at on Steam.",
  body: `<div class="intro">
        <h1>Free to keep or free weekend?</h1>
        <p>If a game is free to keep, you claim it once and it stays in your library. In a free weekend you can play the full game for a few days, then you have to buy it to continue.</p>
      </div>
      <section class="text">
        <h2>The four kinds of free</h2>
        <div class="table"><table>
          <thead><tr><th scope="col">Kind</th><th scope="col">What you get</th><th scope="col">Do you keep it?</th></tr></thead>
          <tbody>
            <tr><th scope="row">Free to keep</th><td>A paid game at 100% off for a limited time</td><td>Yes, if you claim it in time</td></tr>
            <tr><th scope="row">Free weekend</th><td>A paid game, playable for a few days</td><td>No</td></tr>
            <tr><th scope="row">Free to play</th><td>A game that's always free, often with paid extras</td><td>It's always free anyway</td></tr>
            <tr><th scope="row">Demo</th><td>Part of a game, to try it</td><td>Only the demo</td></tr>
          </tbody>
        </table></div>
        <h2>How to tell on Steam</h2>
        <p>Look at the price box on the store page. A free-to-keep game shows a 100% discount and an Add to Account button. A free weekend shows a Play Game button next to the normal price, which is often discounted too.</p>
        <h2>Is a free weekend worth it?</h2>
        <p>It's a good way to try a multiplayer game, because lots of other people are playing at the same time. Download it early: a big game can take a chunk out of the weekend.</p>
        <h2>What we send</h2>
        <p>The Steam newsletter includes both and labels each one. The Epic and GOG newsletters are about games you keep. None of them list free-to-play games.</p>
      </section>`,
  faq: [
    ["Do I lose my progress after a free weekend?", "Usually not. If you buy the game later, most games pick up from your existing saves."],
    ["Can a free-to-keep game be taken away?", "Once you've claimed it, it's treated like a game you bought and stays in your library after the offer ends."],
  ],
});

const compare = ({ stats }) => ({
  slug: "epic-vs-steam-vs-gog", name: "Epic vs Steam vs GOG",
  title: "Epic vs Steam vs GOG: Which Has the Best Free Games?",
  description: "Epic gives away the most games, Steam has free weekends, and GOG's are DRM-free. How the free games on the three stores compare.",
  body: `<div class="intro">
        <h1>Epic vs Steam vs GOG: which has the best free games?</h1>
        <p>For the number of games, Epic wins easily: it gives away at least one a week. Steam is where you'll find free weekends, and GOG's giveaways are the only ones guaranteed to be DRM-free. Accounts are free, so you can use all three.</p>
      </div>
      <section class="text">
        <h2>Side by side</h2>
        ${COMPARISON}
        <h2>Epic Games Store</h2>
        <p>Epic has been giving games away since December 2018, and now does it every week. We've counted ${stats.total} giveaways, ${stats.lastFull.n} of them in ${stats.lastFull.year}. They range from small indie games to big releases, and some come back: ${stats.repeated} games have been free more than once. <a href="/epic-free-games-statistics">See the numbers by year</a>.</p>
        <p>The catch is that you need Epic's launcher to install most of them.</p>
        <h2>Steam</h2>
        <p>Steam doesn't run a giveaway programme. Publishers choose to make a game free for a short time, so giveaways are irregular and short. The upside is that the game lands in the library most PC players already use.</p>
        <p>Steam also has the most free weekends, where you can try a paid game for a few days.</p>
        <h2>GOG</h2>
        <p>GOG gives away fewer games, but you can download the installer, back it up and play without a launcher or an internet connection. Many of its games are older classics.</p>
        <h2>Which newsletter should you pick?</h2>
        <ul>
          <li><strong>You want the most free games:</strong> Epic.</li>
          <li><strong>You keep everything on Steam, or like trying games at the weekend:</strong> Steam.</li>
          <li><strong>You want games without DRM:</strong> GOG.</li>
          <li><strong>You don't want to miss anything:</strong> all three. Steam and GOG only email when there's something free.</li>
        </ul>
      </section>`,
});

function statistics({ stats }) {
  const max = Math.max(...stats.years.map((y) => y.n));
  return {
    slug: "epic-free-games-statistics", name: "Epic free games statistics",
    title: "Epic Free Games Statistics: Giveaways by Year Since 2018",
    description: `How many games has Epic given away? ${stats.total} giveaways since December 2018, by year, plus the games that have been free most often.`,
    body: `<div class="intro">
        <h1>How many games has Epic given away?</h1>
        <p>${stats.total} giveaways since December 2018, covering ${stats.unique} different games. ${stats.repeated} of those games have been free more than once. The numbers update as new games go live.</p>
      </div>
      <section class="text">
        <h2>Giveaways by year</h2>
        <div class="table"><table class="bars">
          <thead><tr><th scope="col">Year</th><th scope="col">Giveaways</th></tr></thead>
          <tbody>${stats.years.map((y) => `
            <tr><th scope="row">${y.year}${y.note ? ` <small>${y.note}</small>` : ""}</th><td><span class="bar" style="width:${Math.round((y.n / max) * 75)}%"></span>${y.n}</td></tr>`).join("")}
          </tbody>
        </table></div>
        <h2>Games that have been free most often</h2>
        <p>Every game Epic has given away three times or more.</p>
        <div class="table"><table>
          <thead><tr><th scope="col">Game</th><th scope="col">Times free</th><th scope="col">Last free</th></tr></thead>
          <tbody>${stats.top.map((g) => `
            <tr><th scope="row">${esc(g.title)}</th><td>${g.n}</td><td>${day(g.last)}, ${g.last.slice(0, 4)}</td></tr>`).join("")}
          </tbody>
        </table></div>
        <h2>How we count</h2>
        <p>Each time Epic makes a game free counts as one giveaway, so a game that comes back counts again. Years go by the date the offer started. If Epic lists a game under a different name the second time, such as a new edition, we count it as a different game.</p>
        <p>You can browse the full list on <a href="https://epicfreegamesmail.com/free-games">Epic Free Games Mail</a>.</p>
      </section>`,
  };
}

const about = () => ({
  slug: "about", name: "About", hidden: true,
  title: "About Free Games Mail",
  description: "What Free Games Mail is, where its list of free Epic, Steam and GOG games comes from, and how the three newsletters work.",
  body: `<div class="intro">
        <h1>About Free Games Mail</h1>
        <p>Free Games Mail brings together three newsletters: Epic Free Games Mail, Steam Free Games Mail and GOG Free Games Mail. Each one tells you when its store gives away a paid game.</p>
      </div>
      <section class="text">
        <h2>Where the games come from</h2>
        <p>We check the stores automatically: Epic every day, and Steam and GOG about every 30 minutes. This site then shows what those checks found. A giveaway can take up to an hour or so to appear here, or to disappear once it's over.</p>
        <h2>What we list</h2>
        <p>Paid games that are free for a limited time, and Steam's free weekends. We leave out games that are always free to play.</p>
        <h2>Store links</h2>
        <p>Links go straight to the game's page on Epic, Steam or GOG. Always claim games on the store itself.</p>
        <h2>Contact</h2>
        <p>Found a mistake or a game we missed? Email <a href="mailto:hello@erindhoxha.dev">hello@erindhoxha.dev</a> or <a href="https://www.reddit.com/user/omfgshelly/">message us on Reddit</a>.</p>
      </section>`,
});

const privacy = () => ({
  slug: "privacy-policy", name: "Privacy", hidden: true,
  title: "Privacy Policy | Free Games Mail",
  description: "What happens to your email address when you sign up through Free Games Mail, and which other services this site loads.",
  body: `<div class="intro">
        <h1>Privacy policy</h1>
        <p>We use your email address to send the newsletters you sign up for, and nothing else. We don't sell it or share it for marketing.</p>
      </div>
      <section class="text">
        <h2>When you sign up</h2>
        <p>The form sends your address and the stores you picked to a small service we run on Cloudflare. It sends you an email with a confirmation link, and adds you to the newsletters you picked once you use it. Mailjet stores your address with the date you signed up, and sends the emails for us. If someone else entered your address, ignore that email and you won't be added. Each newsletter has its own policy: ${STORES.map((s) => `<a href="${s.site}/privacy-policy">${s.short}</a>`).join(", ")}.</p>
        <h2>When you visit</h2>
        <p>This site doesn't use analytics or set its own cookies. Some parts come from other companies, which receive your IP address as they would for any web request:</p>
        <ul>
          <li>GitHub hosts the site.</li>
          <li>Cloudflare runs the signup service, and its Turnstile check keeps bots out of the form on the home page.</li>
          <li>Epic, Steam and GOG serve the game pictures.</li>
          <li>Buy Me a Coffee serves its button on the home page, and Google serves the button's font.</li>
        </ul>
        <h2>Leaving and deleting your data</h2>
        <p>Every email has an unsubscribe link. To have your address deleted or to ask what we hold, email <a href="mailto:hello@erindhoxha.dev">hello@erindhoxha.dev</a> or <a href="https://www.reddit.com/user/omfgshelly/">message us on Reddit</a>.</p>
      </section>`,
});

// The pages behind the link in the confirmation email, and the two in the welcome emails sent until
// December 2026. A button does the work, not the visit:
// mail scanners open links too.
const linkPage = (slug, text) => () => ({
  slug, name: text.title, hidden: true, noindex: true,
  title: `${text.title} | Free Games Mail`, description: text.title,
  body: `<div class="intro" id="link" data-api="${SIGNUP_API}/${slug}">
        <h1>${text.title}</h1>
        <p>${text.intro}</p>
        <button class="button" data-busy="${text.busy}">${text.button}</button>
        <p role="status"></p>
      </div>
      <div class="intro text" id="link-done" tabindex="-1" hidden>
        <h1>${text.done}</h1>
        <p>${text.list}</p>
        <ul>${STORES.map((s) => `
          <li data-store="${s.id}">${s.mail}</li>`).join("")}
        </ul>
        <p>${text.after}</p>
      </div>`,
  script: SIGNUP_SCRIPT,
});
const confirmPage = linkPage("confirm", {
  title: "Confirm your subscription", intro: "One click and the free games are on their way.", button: "Confirm", busy: "Confirming...",
  done: "You're subscribed", list: "You'll get:", after: `In the meantime, see <a href="/free-games">what's free right now</a>.`,
});
const unsubscribePage = linkPage("unsubscribe", {
  title: "Unsubscribe", intro: "This takes you off the newsletters in your welcome email.", button: "Unsubscribe", busy: "Unsubscribing...",
  done: "You're unsubscribed", list: "You won't get these any more:", after: 'Changed your mind? <a href="/#email">Sign up again</a>.',
});
const rejoinPage = linkPage("rejoin", {
  title: "Rejoin", intro: "One click and you're back on the list.", button: "Rejoin", busy: "Rejoining...",
  done: "Welcome back", list: "You'll get:", after: `In the meantime, see <a href="/free-games">what's free right now</a>.`,
});

const notFound = () => ({
  slug: "404", name: "Page not found", hidden: true, noindex: true,
  title: "Page Not Found | Free Games Mail", description: "This page doesn't exist.",
  body: `<div class="intro"><h1>Page not found</h1><p>This page doesn't exist. Try <a href="/free-games">the games that are free right now</a> or <a href="/">the home page</a>.</p></div>`,
});

const PAGES = [home, freeGames, yearPages, schedule, claim, weekends, compare, statistics, about, privacy, confirmPage, unsubscribePage, rejoinPage, notFound];

module.exports = { PAGES, DAY_MS };
