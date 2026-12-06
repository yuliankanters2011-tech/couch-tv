// The app's shell: logging in or making an account, the tabs, and the account page.
(function () {
  "use strict";
  var API = window.CouchAPI, UI = window.CouchUI, h = UI.h, clear = UI.clear;
  var main = document.getElementById("main"), nav = document.getElementById("nav"), who = document.getElementById("who");
  var state = { account: null, tab: "", linkCode: "", mode: "login" };
  var TABS = [["designer", "Ontwerper"], ["household", "Huishouden"], ["tvs", "TV's"], ["account", "Account"]];

  function linkFromHash() { var m = /#link=([A-Za-z0-9-]{8,9})/i.exec(location.hash || ""); return m ? m[1].toUpperCase() : ""; }

  // ---------- inloggen en account maken ----------
  function showAuth(msg) {
    if (window.CouchDesigner) CouchDesigner.unmount();
    if (window.CouchHousehold) CouchHousehold.unmount();
    if (window.CouchTvs) CouchTvs.unmount();
    state.account = null;
    state.tab = "";
    nav.hidden = true;
    who.hidden = true;
    clear(main);
    var mode = state.mode;
    var name = h("input", null, { type: "text", maxlength: 60, autocomplete: "name", placeholder: "Je naam" });
    var email = h("input", null, { type: "email", autocomplete: "email", placeholder: "naam@voorbeeld.nl", required: true });
    var pass = h("input", null, { type: "password", autocomplete: mode === "login" ? "current-password" : "new-password", placeholder: "Minimaal 8 tekens", required: true });
    var err = h("p", "warn", { hidden: true });
    var submit = h("button", "btn primary wide", { type: "submit", text: mode === "login" ? "Inloggen" : "Account maken" });
    var form = h("form", "auth-form", { onsubmit: function (e) {
      e.preventDefault();
      var mail = email.value.trim(), pw = pass.value;
      if (mode === "signup" && pw.length < 8) { err.textContent = "Kies een wachtwoord van minstens 8 tekens."; err.hidden = false; return; }
      err.hidden = true;
      submit.disabled = true;
      submit.textContent = "Bezig…";
      var p = mode === "login" ? API.login(mail, pw) : API.signup(mail, pw, name.value.trim());
      p.then(function (r) {
        API.setToken(r.token);
        state.account = r.account;
        state.mode = "login";
        pass.value = "";
        showApp();
      }).catch(function (e2) {
        err.textContent = e2.message;
        err.hidden = false;
        submit.disabled = false;
        submit.textContent = mode === "login" ? "Inloggen" : "Account maken";
      });
    } }, [mode === "signup" ? h("label", "field", null, [h("span", null, { text: "Naam" }), name]) : null,
      h("label", "field", null, [h("span", null, { text: "E-mailadres" }), email]),
      h("label", "field", null, [h("span", null, { text: "Wachtwoord" }), pass]), err, submit]);
    var seg = h("div", "seg", null, [["login", "Inloggen"], ["signup", "Account maken"]].map(function (m) {
      return h("button", mode === m[0] ? "on" : "", { type: "button", text: m[1], onclick: function () { state.mode = m[0]; showAuth(msg); } });
    }));
    var noServer = !API.base();
    main.appendChild(h("div", "auth", null, [h("div", "auth-card", null, [
      h("h1", null, { text: "Mijn Couch TV" }),
      h("p", null, { text: "Ontwerp het startscherm van je TV, stuur het erheen en beheer je huishouden. Alles vanaf hier." }),
      state.linkCode ? h("p", "notice", { text: "Log in of maak een account om de TV met code " + state.linkCode + " te koppelen." }) : null,
      msg ? h("p", "notice", { text: msg }) : null,
      noServer ? h("p", "warn", null, ["De server is nog niet gekoppeld. ", UI.docLink("Bekijk de stappen."), " (voor de eigenaar van deze site)"]) : null,
      seg, form,
      h("p", "hint", { text: "Je wachtwoord wordt in je eigen browser omgezet in een sleutel. De server krijgt je wachtwoord nooit te zien." })
    ])]));
    if (mode === "signup") name.focus(); else email.focus();
  }

  // ---------- de pagina's ----------
  function setTab(name) {
    if (!TABS.some(function (t) { return t[0] === name; })) name = "designer";
    if (state.tab === name) return;
    if (state.tab === "designer" && window.CouchDesigner) CouchDesigner.unmount();
    if (state.tab === "household" && window.CouchHousehold) CouchHousehold.unmount();
    if (state.tab === "tvs" && window.CouchTvs) CouchTvs.unmount();
    state.tab = name;
    Array.prototype.forEach.call(nav.querySelectorAll("button"), function (b) {
      var on = b.getAttribute("data-tab") === name;
      b.className = on ? "on" : "";
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    clear(main);
    if (name === "designer") CouchDesigner.mount(main);
    else if (name === "household") CouchHousehold.mount(main);
    else if (name === "tvs") CouchTvs.mount(main, { linkCode: state.linkCode });
    else accountPage();
    if (!state.linkCode && location.hash !== "#" + name) { try { history.replaceState(null, "", "#" + name); } catch (e) { /* fine */ } }
  }
  function linkDone() {
    state.linkCode = "";
    try { history.replaceState(null, "", "#tvs"); } catch (e) { /* fine */ }
  }
  function accountPage() {
    var a = state.account;
    var oldPw = h("input", null, { type: "password", autocomplete: "current-password" }), newPw = h("input", null, { type: "password", autocomplete: "new-password" }), newPw2 = h("input", null, { type: "password", autocomplete: "new-password" });
    var pwBtn = h("button", "btn", { type: "submit", text: "Wachtwoord veranderen" });
    var pwForm = h("form", null, { onsubmit: function (e) {
      e.preventDefault();
      if (newPw.value.length < 8) { UI.toast("Kies een nieuw wachtwoord van minstens 8 tekens.", "err"); return; }
      if (newPw.value !== newPw2.value) { UI.toast("De twee nieuwe wachtwoorden zijn niet hetzelfde.", "err"); return; }
      pwBtn.disabled = true;
      API.password(oldPw.value, newPw.value, a.email).then(function () {
        oldPw.value = newPw.value = newPw2.value = "";
        pwBtn.disabled = false;
        UI.toast("Wachtwoord veranderd.");
      }).catch(function (e2) { pwBtn.disabled = false; UI.toast(e2.message, "err"); });
    } }, [h("label", "field", null, [h("span", null, { text: "Huidig wachtwoord" }), oldPw]),
      h("label", "field", null, [h("span", null, { text: "Nieuw wachtwoord" }), newPw]),
      h("label", "field", null, [h("span", null, { text: "Nieuw wachtwoord nog een keer" }), newPw2]), pwBtn]);
    main.appendChild(h("div", "page narrow", null, [
      h("header", "pagehead", null, [h("h1", null, { text: "Account" })]),
      h("section", "card", null, [h("h2", null, { text: "Mijn gegevens" }),
        h("dl", "facts", null, [h("dt", null, { text: "Naam" }), h("dd", null, { text: a.name || "—" }), h("dt", null, { text: "E-mailadres" }), h("dd", null, { text: a.email }),
          h("dt", null, { text: "Account sinds" }), h("dd", null, { text: UI.date(a.created_at) })]),
        h("p", "hint", { text: "Je ontwerpen, de gegevens van je huishouden, je foto's en de koppeling met je TV's staan op de server van je eigen Cloudflare-account. Ze worden met geen ander bedrijf gedeeld." }),
        h("button", "btn", { type: "button", text: "Uitloggen", onclick: function () { API.logout().then(function () { API.setToken(""); showAuth("Je bent uitgelogd."); }); } })]),
      h("section", "card", null, [h("h2", null, { text: "Wachtwoord" }), pwForm]),
      h("section", "card", null, [h("h2", null, { text: "Account verwijderen" }),
        h("p", "hint", { text: "Dan verdwijnen je account, je ontwerpen, je huishoudgegevens, je foto's en de koppeling met je TV's. Dit kan niet ongedaan worden gemaakt." }),
        h("button", "btn danger", { type: "button", text: "Mijn account verwijderen", onclick: function () {
          if (!window.confirm("Weet je zeker dat je je account met alles erop wilt verwijderen?")) return;
          API.deleteAccount().then(function () { API.setToken(""); showAuth("Je account is verwijderd."); }).catch(function (e) { UI.toast(e.message, "err"); });
        } })])
    ]));
  }
  function showApp() {
    nav.hidden = false;
    who.hidden = false;
    clear(who);
    who.appendChild(h("span", "who-name", { text: state.account.name || state.account.email }));
    who.appendChild(h("button", "dz-mini", { type: "button", text: "Uitloggen", onclick: function () { API.logout().then(function () { API.setToken(""); showAuth("Je bent uitgelogd."); }); } }));
    var tab = /#(designer|household|tvs|account)\b/.exec(location.hash || "");
    setTab(state.linkCode ? "tvs" : tab ? tab[1] : "designer");
  }

  // ---------- starten ----------
  clear(nav);
  TABS.forEach(function (t) { nav.appendChild(h("button", "", { type: "button", "data-tab": t[0], text: t[1], onclick: function () { setTab(t[0]); } })); });
  API.onSessionLost = function () { showAuth("Je bent uitgelogd. Log opnieuw in."); };
  window.addEventListener("hashchange", function () {
    var code = linkFromHash();
    if (code) { state.linkCode = code; if (state.account) setTab("tvs"); else showAuth(""); return; }
    var tab = /#(designer|household|tvs|account)\b/.exec(location.hash || "");
    if (state.account && tab) setTab(tab[1]);
  });
  state.linkCode = linkFromHash();
  if (!API.base()) showAuth("");
  else if (API.token()) API.me().then(function (r) { state.account = r.account; showApp(); }, function () { showAuth(""); });
  else showAuth("");

  window.CouchApp = { linkDone: linkDone, setTab: setTab };
})();
