// Builds the whole site into docs/: every page in pages.js, sitemap.xml and llms.txt.
// The games come from the three newsletter repos, which already check the stores; this project
// checks nothing itself. If a store's data can't be read, the build fails before writing
// anything. Usage: node build.js (Node 18+)
const fs = require("fs");
const path = require("path");
const { layout, urlOf } = require("./layout");
const { PAGES, DAY_MS } = require("./pages");
const { searchIndex } = require("./gamelist");
const { ready } = require("./config");

// Normal US prices (looked up on Steam and GOG on Dec 18, 2026) for giveaways that have none in the data.
const PRICES = require("./prices.json");

const DOCS = path.join(__dirname, "docs");
const RAW = "https://raw.githubusercontent.com/erindhoxha";
const SOURCES = {
  epic: `${RAW}/epicfreegamesmail/master/free-games/data.json`,
  steam: `${RAW}/steamfreegamesmail/master/data/history.json`,
  gog: `${RAW}/gogfreegamesmail/master/data/history.json`,
  // Free-to-keep games from before those repos' own checks began.
  steamPast: `${RAW}/steamfreegamesmail/master/data/past.json`,
  gogPast: `${RAW}/gogfreegamesmail/master/data/past.json`,
  // Steam's older free weekends, only for the full list.
  steamWeekends: `${RAW}/steamfreegamesmail/master/data/past-weekends.json`,
};

async function read(id) {
  const res = await fetch(SOURCES[id]);
  if (!res.ok) throw new Error(`${id}: HTTP ${res.status} from ${SOURCES[id]}`);
  return res.json();
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// One shape for all stores: { store, title, url, image, weekend, until, from, to, live }
const fromEpic = (games, now) =>
  games
    .filter((g) => new Date(g.free_from) <= now)
    .map((g) => ({
      store: "Epic", title: g.title, url: g.url, image: g.image, weekend: false,
      price: (g.currency === "USD" && g.original_price) || PRICES[g.title] || null,
      until: g.free_until, from: g.free_from, to: g.free_until || g.free_from,
      live: !g.free_until || new Date(g.free_until) > now,
    }));

// Steam and GOG: live if seen today or yesterday (the same rule as server/site.js in those
// repos). Demos are left out.
const fromChecks = (store, games, now) =>
  games
    .filter((g) => g.kind !== "demo")
    .map((g) => ({
      store, title: g.title, url: g.url, image: g.image, weekend: g.kind === "weekend",
      price: /^\$\d/.test(g.price) ? Number(g.price.replace(/[$,]/g, "")) : PRICES[g.title] || null,
      until: g.endsAt, from: g.firstSeen, to: g.lastSeen,
      live: g.lastSeen >= dayOf(now - DAY_MS) && (!g.endsAt || g.endsAt > now),
    }));

// The home page's numbers and latest games: everything that was free to keep (no free weekends).
// The value only counts games we have a normal price for, so it's a minimum.
function giveaways(games, now) {
  const keep = games.filter((g) => !g.weekend).sort((a, b) => b.from.localeCompare(a.from) || a.title.localeCompare(b.title));
  const year = keep.filter((g) => g.from >= dayOf(now - 365 * DAY_MS));
  const latest = (store) => keep.filter((g) => g.store === store && g.image).slice(0, 4);
  return { count: year.length, value: year.reduce((sum, g) => sum + (g.price || 0), 0), latest };
}

function epicStats(epic, now) {
  const thisYear = new Date(now).getUTCFullYear();
  const perYear = new Map();
  const perGame = new Map();
  for (const g of epic) {
    const year = Number(g.from.slice(0, 4));
    perYear.set(year, (perYear.get(year) || 0) + 1);
    const seen = perGame.get(g.title) || { title: g.title, n: 0, last: "" };
    seen.n++;
    if (g.from > seen.last) seen.last = g.from;
    perGame.set(g.title, seen);
  }
  const games = [...perGame.values()];
  return {
    total: epic.length,
    unique: games.length,
    repeated: games.filter((g) => g.n > 1).length,
    top: games.filter((g) => g.n > 2).sort((a, b) => b.n - a.n || a.title.localeCompare(b.title)),
    lastFull: { year: thisYear - 1, n: perYear.get(thisYear - 1) },
    years: [...perYear].sort((a, b) => b[0] - a[0]).map(([year, n]) => ({
      year, n, note: year === thisYear ? "so far" : year === 2018 ? "from December" : "",
    })),
  };
}

// Last year's holiday giveaways: the December games that were free for about a day.
function lastHoliday(epic, now) {
  const year = new Date(now).getUTCFullYear() - 1;
  const days = epic
    .filter((g) => g.from.startsWith(`${year}-12`) && new Date(g.to) - new Date(g.from) <= 1.5 * DAY_MS)
    .sort((a, b) => a.from.localeCompare(b.from));
  if (!days.length) throw new Error(`No daily Epic giveaways found for December ${year}`);
  const count = epic.filter((g) => g.from >= days[0].from && g.from.startsWith(`${year}-12`)).length;
  return { year, start: days[0].from, count };
}

async function main() {
  if (!ready && process.env.CI) throw new Error("config.js still has the localhost signup settings");
  const now = Date.now();
  const [epicRaw, steamRaw, gogRaw, steamPast, gogPast, steamWeekends] = await Promise.all(["epic", "steam", "gog", "steamPast", "gogPast", "steamWeekends"].map(read));
  const epic = fromEpic(epicRaw, now);
  const steam = fromChecks("Steam", [...steamRaw, ...steamPast], now);
  const gog = fromChecks("GOG", [...gogRaw, ...gogPast], now);

  const liveOf = (games) => games.filter((g) => g.live).sort((a, b) => a.weekend - b.weekend);
  const data = {
    live: { epic: liveOf(epic), steam: liveOf(steam), gog: liveOf(gog) },
    all: [...epic, ...steam, ...fromChecks("Steam", steamWeekends, now), ...gog],
    stats: epicStats(epic, now),
    given: giveaways([...epic, ...steam, ...gog], now),
    holiday: lastHoliday(epic, now),
  };

  // For the sitemap: the pages that list games last changed when the newest game appeared.
  const newest = [...epic, ...steam, ...gog].map((g) => g.from.slice(0, 10)).sort().pop();
  const pages = PAGES.flatMap((page) => page(data));
  const listed = pages.filter((p) => !p.noindex);
  const files = pages.map((p) => [`${p.slug || "index"}.html`, layout(p, pages)]);
  files.push(["sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map((p) => `  <url><loc>${urlOf(p)}</loc>${["", "free-games"].includes(p.slug) ? `<lastmod>${newest}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`]);
  files.push(["games-index.json", searchIndex(data.all)]);
  files.push(["llms.txt", `# Free Games Mail

> Free email newsletters for the paid games that Epic, Steam and GOG give away, and a list of what's free right now. Pick one store or all three.

## Pages

${listed.filter((p) => !p.year).map((p) => `- [${p.name}](${urlOf(p)}): ${p.description}`).join("\n")}

## Newsletters

- [Epic Free Games Mail](https://epicfreegamesmail.com/llms.txt)
- [Steam Free Games Mail](https://steamfreegamesmail.com/llms.txt)
- [GOG Free Games Mail](https://gogfreegamesmail.com/llms.txt)
`]);
  for (const [name, content] of files) fs.writeFileSync(path.join(DOCS, name), content);
  console.log(`Built ${pages.length} pages`);
  if (!ready) console.warn("The signup form only works on localhost: set config.js before launch");
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
