// The list of every giveaway: /free-games (what's free now and the latest months) and a page per
// year (/free-games-2025). Platform, free weekends and search are in docs/games.js.
const { esc } = require("./layout");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const STORES = ["Epic", "Steam", "GOG"];
const LATEST_MONTHS = 3; // on /free-games
const OPEN_MONTHS = 3; // the rest of a year starts closed
const TAB_YEARS = 4; // years with their own tab; the older ones are in a menu
const MIN_INDEXED = 3; // a year with fewer games has a page, but search engines are told to skip it

const yearPath = (year) => `/free-games-${year}`;
const monthOf = (g) => g.from.slice(0, 7);
const yearOf = (g) => g.from.slice(0, 4);
const yearsOf = (games) => [...new Set(games.map(yearOf))].sort().reverse();
const plural = (n) => `${n.toLocaleString("en-US")} ${n === 1 ? "game" : "games"}`;
const sorted = (games) =>
  [...games].sort((a, b) => b.from.slice(0, 10).localeCompare(a.from.slice(0, 10)) || a.title.localeCompare(b.title));

// Small pictures: Epic's are up to 2560px wide and GOG's about 2 MB, but both can serve small ones.
const thumb = (url) => {
  if (!url) return "";
  if (/^https:\/\/cdn1\.epicgames\.com\/[^?]+$/.test(url)) return `${url}?h=135&w=240&resize=1`;
  return url.replace(/^(https:\/\/images\.gog-statics\.com\/[0-9a-f]{64})(?:_product_card_v2_mobile_slider_639)?\.(?:png|jpe?g|webp)$/, "$1_product_tile_256.webp");
};

// "Dec 5, 2026", "Dec 14 – 17, 2026", "Nov 26 – Dec 3, 2026" or "Dec 31, 2025 – Jan 1, 2026"
function dates(g) {
  const [a, b] = [g.from, g.to].map((d) => ({ y: d.slice(0, 4), m: MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3), d: Number(d.slice(8, 10)) }));
  if (g.from.slice(0, 10) === g.to.slice(0, 10)) return `${a.m} ${a.d}, ${a.y}`;
  if (a.y !== b.y) return `${a.m} ${a.d}, ${a.y} – ${b.m} ${b.d}, ${b.y}`;
  return `${a.m} ${a.d} – ${a.m === b.m ? "" : `${b.m} `}${b.d}, ${b.y}`;
}
const info = (g) => [dates(g), g.weekend ? "Free weekend" : "", !g.weekend && g.price ? `normally $${g.price.toFixed(2)}` : ""].filter(Boolean).join(" · ");

// Behind the picture, for games that have none.
const initial = (title) => `<b aria-hidden="true">${esc((title.match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase())}</b>`;

// docs/games.js makes the same row for search results.
const row = (g) => {
  const inner = `<span class="thumb">${g.image ? `<img src="${esc(thumb(g.image))}" alt="" loading="lazy" onerror="this.remove()" />` : ""}${initial(g.title)}</span><span class="about"><strong>${esc(g.title)}${g.live ? ' <em class="now">Free now</em>' : ""}</strong><small>${esc(info(g))}</small></span><span class="on" data-on="${g.store}">${g.store}</span>`;
  return `
              <li data-store="${g.store}"${g.weekend ? " data-weekend" : ""}>${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${inner}</a>` : `<div>${inner}</div>`}</li>`;
};

function months(games) {
  const groups = new Map();
  for (const g of games) groups.set(monthOf(g), [...(groups.get(monthOf(g)) || []), g]);
  return [...groups].map(([key, list], i) => `
          <details class="month"${i < OPEN_MONTHS ? " open" : ""}>
            <summary><h3>${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}</h3><span class="count">${plural(list.length)}</span></summary>
            <ul>${[...list].sort((a, b) => b.live - a.live).map(row).join("")}
            </ul>
          </details>`).join("");
}

function yearTabs(years, current) {
  const link = (href, label, on) => `<a href="${href}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  const older = years.slice(TAB_YEARS);
  const inMenu = older.includes(current);
  return `<nav class="years" aria-label="Free games by year">
          ${[link("/free-games", "Latest", !current), ...years.slice(0, TAB_YEARS).map((y) => link(yearPath(y), y, y === current))].join("\n          ")}${older.length ? `
          <details><summary${inMenu ? ' class="current"' : ""}>${inMenu ? current : "Older"}</summary><div>${older.map((y) => link(yearPath(y), y, y === current)).join("")}</div></details>` : ""}
        </nav>`;
}

// The platform buttons, years, search and months. Without JavaScript only the years and months show.
function browser(all, year) {
  const games = sorted(all);
  const latest = [...new Set(games.map(monthOf))].slice(0, LATEST_MONTHS);
  const shown = games.filter((g) => (year ? yearOf(g) === year : latest.includes(monthOf(g))));
  const n = (store) => all.filter((g) => g.store === store).length;
  return `<div class="browse">
        <div class="filters" hidden>
          <div class="platforms" role="group" aria-label="Platform">
            <button type="button" data-store="" aria-pressed="true">All <span>${all.length.toLocaleString("en-US")}</span></button>${STORES.map((s) => `
            <button type="button" data-store="${s}" aria-pressed="false">${s} <span>${n(s)}</span></button>`).join("")}
          </div>
          <label class="weekends">Free weekends <input type="checkbox" class="switch" role="switch" checked /></label>
        </div>
        ${yearTabs(yearsOf(games), year)}
        <div class="find" hidden><input type="search" placeholder="Search all ${all.length.toLocaleString("en-US")} games" aria-label="Search games from every year" /></div>
        <p class="none" role="status" hidden></p>
        <div class="month results" hidden><ul></ul></div>
        <div class="months">${months(shown)}
        </div>
      </div>`;
}

const SCRIPT = `
    <script src="/games.js" defer></script>`;

function yearPage(all, year) {
  const games = all.filter((g) => yearOf(g) === year);
  const soFar = year === yearsOf(all)[0] ? " so far" : "";
  const by = STORES.map((s) => [games.filter((g) => g.store === s).length, s]).filter(([n]) => n).map(([n, s]) => `${n} on ${s}`);
  const split = by.length > 1 ? `${by.slice(0, -1).join(", ")} and ${by[by.length - 1]}` : by[0];
  return {
    slug: yearPath(year).slice(1), name: `Free PC games in ${year}`, year, noindex: games.length < MIN_INDEXED, script: SCRIPT,
    title: `Free PC Games ${year}: Every Epic, Steam and GOG Giveaway`,
    description: `${plural(games.length)} that ${games.length === 1 ? "was" : "were"} free in ${year}${soFar}, month by month: ${split}.`,
    body: `<div class="intro">
        <h1>Free PC games in ${year}</h1>
        <p>${plural(games.length)} we know of${soFar}: ${split}.</p>
      </div>
      ${browser(all, year)}`,
  };
}

const yearPages = ({ all }) => yearsOf(all).map((year) => yearPage(all, year));

// What search looks through: title, link, picture, store, details and whether it was a free weekend.
const searchIndex = (all) =>
  `${JSON.stringify(sorted(all).map((g) => ({ t: g.title, u: g.url || "", p: thumb(g.image), s: g.store, i: info(g), ...(g.weekend && { w: 1 }) })))}\n`;

module.exports = { browser, yearPages, searchIndex, thumb, SCRIPT };
