// The signup form on the home page and the buttons on /confirm, /unsubscribe and /rejoin. All talk to worker/index.js.
(function () {
  async function send(url, data) {
    try {
      var res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      var body = await res.json();
      return { ok: res.ok, message: body.message, stores: body.stores };
    } catch (err) {
      return { ok: false, message: "We couldn't reach the signup service. Check your connection, or try without your ad blocker." };
    }
  }

  // Shows a spinner in the button while a request is on its way. Returns a function that ends it.
  function showBusy(button, text) {
    var label = button.textContent;
    var spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    button.disabled = true;
    button.textContent = text;
    button.insertBefore(spinner, button.firstChild);
    return function () {
      button.disabled = false;
      button.textContent = label;
    };
  }

  var form = document.getElementById("signup-form");
  if (form) {
    var status = form.querySelector("[role=status]");

    // Links to /#email put the cursor in the email box. Most browsers do that themselves; this is for the
    // rest, and for older links to /#subscribe. It waits for the page, which would take the cursor back.
    if (/^#(email|subscribe)$/.test(location.hash)) {
      var focusEmail = function () { setTimeout(function () { form.querySelector("#email").focus({ preventScroll: true }); }, 0); };
      if (document.readyState === "complete") focusEmail();
      else window.addEventListener("load", focusEmail);
    }
    var button = form.querySelector("button");
    var boxes = Array.from(document.querySelectorAll("[name=store]"));
    var email = form.querySelector("#email");
    var placeholder = email.placeholder;
    var busy = false;
    // Says which emails you'll get. With no store selected, the form is off until you select one.
    var showPicked = function () {
      var names = boxes.filter(function (box) { return box.checked; }).map(function (box) { return box.dataset.name; });
      var list = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0];
      var picked = document.getElementById("picked");
      email.disabled = !names.length;
      email.placeholder = names.length ? placeholder : "Select a store first";
      button.disabled = busy || !names.length;
      picked.classList.toggle("warn", !names.length);
      picked.textContent = names.length
        ? "You'll get emails for " + list + ". Click a store below to change that."
        : "Select at least one store below to sign up.";
      status.textContent = "";
    };
    boxes.forEach(function (box) { box.addEventListener("change", showPicked); });
    showPicked(); // the browser may restore an earlier choice on reload

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var data = new FormData(form);
      var stores = data.getAll("store");
      var turnstile = data.get("cf-turnstile-response");
      if (!stores.length) return void (status.textContent = "Pick at least one store.");
      if (!turnstile)
        return void (status.textContent = window.turnstile
          ? "The spam check is still running. Try again in a few seconds."
          : "The spam check didn't load, probably because of an ad blocker. Turn it off for this site and reload.");
      var endBusy = showBusy(button, "Signing up...");
      busy = true;
      status.textContent = "";
      var result = await send(form.action, { email: data.get("email"), stores: stores, turnstile: turnstile });
      endBusy();
      busy = false;
      showPicked();
      if (result.ok) {
        var done = document.getElementById("signup-done");
        done.querySelector("strong").textContent = data.get("email");
        boxes.forEach(function (box) { box.disabled = true; });
        form.hidden = true;
        done.hidden = false;
        done.focus();
      } else {
        status.textContent = result.message;
        window.turnstile.reset(); // each check works only once
      }
    });
  }

  // /confirm, /unsubscribe and /rejoin, opened from our emails.
  var link = document.getElementById("link");
  if (link) {
    var linkButton = link.querySelector("button");
    var linkStatus = link.querySelector("[role=status]");
    linkButton.addEventListener("click", async function () {
      var endBusy = showBusy(linkButton, linkButton.dataset.busy);
      linkStatus.textContent = "";
      var result = await send(link.dataset.api, { token: location.hash.slice(1) });
      endBusy();
      if (!result.ok) return void (linkStatus.textContent = result.message);
      var done = document.getElementById("link-done");
      done.querySelectorAll("li").forEach(function (li) {
        li.hidden = result.stores.indexOf(li.dataset.store) < 0;
      });
      link.hidden = true;
      done.hidden = false;
      done.focus();
    });
  }
})();
