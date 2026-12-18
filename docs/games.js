// The list on /free-games and the year pages: platform, free weekends and search.
// The choices are kept in the address (?store=Steam&weekends=0) and carried to the other years.
(function () {
  var box = document.querySelector(".browse");
  var buttons = [].slice.call(box.querySelectorAll(".platforms button"));
  var weekends = box.querySelector(".weekends input");
  var q = box.querySelector(".find input");
  var none = box.querySelector(".none");
  var results = box.querySelector(".results");
  var list = box.querySelector(".months");
  var tabs = [].slice.call(box.querySelectorAll(".years a"));
  var months = [].slice.call(list.querySelectorAll(".month"));
  var params = new URLSearchParams(location.search);
  var store = buttons.some(function (b) { return b.dataset.store === params.get("store"); }) ? params.get("store") : "";
  var MAX = 100;
  var index;

  weekends.checked = params.get("weekends") !== "0";
  box.querySelector(".filters").hidden = false;
  box.querySelector(".find").hidden = false;

  function fits(s, weekend) { return (!store || s === store) && (weekends.checked || !weekend); }
  function plural(n) { return n + (n === 1 ? " game" : " games"); }
  function say(text) { none.textContent = text; none.hidden = !text; }

  function filter() {
    var total = 0;
    months.forEach(function (month) {
      var n = 0;
      [].forEach.call(month.querySelectorAll("li"), function (li) {
        li.hidden = !fits(li.dataset.store, "weekend" in li.dataset);
        if (!li.hidden) n++;
      });
      month.hidden = !n;
      month.querySelector(".count").textContent = plural(n);
      total += n;
    });
    return total;
  }

  function el(tag, className, text) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    if (text) e.textContent = text;
    return e;
  }
  // The same row as in gamelist.js.
  function row(g) {
    var li = el("li"), a = el(g.u ? "a" : "div"), thumb = el("span", "thumb"), about = el("span", "about"), on = el("span", "on", g.s);
    if (g.u) { a.href = g.u; a.target = "_blank"; a.rel = "noopener"; }
    if (g.p) {
      var img = el("img");
      img.alt = "";
      img.loading = "lazy";
      img.onerror = function () { img.remove(); };
      img.src = g.p;
      thumb.appendChild(img);
    }
    var initial = el("b", "", (g.t.match(/[A-Za-z0-9]/) || ["?"])[0].toUpperCase());
    initial.setAttribute("aria-hidden", "true");
    thumb.appendChild(initial);
    about.appendChild(el("strong", "", g.t));
    about.appendChild(el("small", "", g.i));
    on.dataset.on = g.s;
    [thumb, about, on].forEach(function (x) { a.appendChild(x); });
    li.appendChild(a);
    return li;
  }

  function load() {
    if (!index) index = fetch("/games-index.json").then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).catch(function (e) { index = null; throw e; });
    return index;
  }

  function update() {
    var term = q.value.trim().toLowerCase();
    var p = new URLSearchParams();
    if (store) p.set("store", store);
    if (!weekends.checked) p.set("weekends", "0");
    var query = p.toString() ? "?" + p : "";
    history.replaceState(null, "", location.pathname + query + location.hash);
    tabs.forEach(function (a) { a.href = a.pathname + query; });
    buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.store === store)); });

    list.hidden = !!term;
    results.hidden = true;
    var total = filter();
    if (!term) return say(total ? "" : "No " + (store ? store + " " : "") + "games here. Try another year.");
    load().then(function (games) {
      if (q.value.trim().toLowerCase() !== term) return;
      var found = games.filter(function (g) { return fits(g.s, g.w) && g.t.toLowerCase().indexOf(term) !== -1; });
      var ul = results.querySelector("ul");
      ul.textContent = "";
      found.slice(0, MAX).forEach(function (g) { ul.appendChild(row(g)); });
      results.hidden = !found.length;
      say(!found.length ? "No " + (store ? store + " " : "") + "games match that search."
        : found.length > MAX ? "The newest " + MAX + " of " + plural(found.length) + ". Type more to narrow it down."
        : plural(found.length) + " found, from every year.");
    }).catch(function () { say("Search isn't working right now. Please try again."); });
  }

  buttons.forEach(function (b) { b.addEventListener("click", function () { store = b.dataset.store; update(); }); });
  weekends.addEventListener("change", update);
  q.addEventListener("focus", function () { load().catch(function () {}); });
  q.addEventListener("input", update);

  // The menu of older years closes on a click elsewhere or Escape.
  var older = box.querySelector(".years details");
  if (older) {
    document.addEventListener("click", function (e) { if (!older.contains(e.target)) older.open = false; });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") older.open = false; });
  }
  update();
})();
