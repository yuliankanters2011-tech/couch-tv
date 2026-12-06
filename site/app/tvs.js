// TV's: linking a TV to the account, choosing which design each TV gets, the order of its apps, and
// what each TV is sent with a design (the household's details and photos, or not).
(function () {
  "use strict";
  var API = window.CouchAPI, UI = window.CouchUI, h = UI.h, clear = UI.clear;
  var S = null, root = null;

  function load() {
    return Promise.all([API.tvs(), API.sends(), API.designs()]).then(function (r) {
      var keep = S || {};
      S = { tvs: r[0].tvs || [], sends: r[1].sends || [], designs: r[2].designs || [], linkCode: keep.linkCode || "", edit: {} };
      render();
    });
  }
  function cat() { return window.APP_CATALOGUE || { groups: [], apps: [] }; }
  function appName(id) { var a = window.CouchApps && CouchApps.get(id); return a ? a.name : id; }
  function appIcon(id, big) {
    var a = window.CouchApps && CouchApps.get(id);
    var src = a && (big ? a.icon512 || a.icon : a.icon);
    return src ? h("img", "tv-appicon", { src: "../tv-home/web/" + src, alt: "", loading: "lazy" }) : h("span", "tv-appicon dot", { style: "background:" + (a ? a.colour : "#3a3a44") });
  }
  // the apps of a TV, in the order to show them: first the ones the account put in order, then the rest
  function appRows(tv) {
    var set = tv.settings || {}, order = (set.apps && set.apps.order) || [], hidden = (set.apps && set.apps.hidden) || [];
    var reported = tv.profile && Array.isArray(tv.profile.apps) ? tv.profile.apps : null, rest;
    if (reported) {
      var seen = {};
      rest = [];
      reported.forEach(function (pkg) { var id = (window.CouchApps && CouchApps.idOf(pkg)) || pkg; if (!seen[id]) { seen[id] = 1; rest.push(id); } });
    } else rest = cat().apps.map(function (a) { return a.id; });
    return { order: order.slice(), hidden: hidden.slice(), rest: rest.filter(function (id) { return order.indexOf(id) < 0; }), reported: !!reported };
  }
  function patch(tv, body, msg) {
    return API.patchTv(tv.id, body).then(function (r) {
      if (r.name) tv.name = r.name;
      if (r.design_id !== undefined) tv.design_id = r.design_id;
      if (r.settings) tv.settings = r.settings;
      if (msg) UI.toast(msg);
      if (window.CouchDesigner) CouchDesigner.tvsChanged();
    }).catch(function (e) { UI.toast(e.message, "err"); });
  }

  function linkCard() {
    var code = h("input", null, { type: "text", maxlength: 9, value: S.linkCode, placeholder: "ABCD-EFGH", "aria-label": "Code die op de TV staat", autocapitalize: "characters", autocomplete: "off", spellcheck: "false",
      oninput: function () {
        var v = code.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
        code.value = v.length > 4 ? v.slice(0, 4) + "-" + v.slice(4) : v;
      } });
    var name = h("input", null, { type: "text", maxlength: 40, placeholder: "Naam van de TV, bijv. Woonkamer", "aria-label": "Naam van de TV" });
    var go = function () {
      var c = code.value.trim().toUpperCase();
      if (!/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(c)) { UI.toast("Vul de code in die op de TV staat (acht letters of cijfers).", "err"); return; }
      API.linkTv(c, name.value.trim() || "Mijn TV").then(function () {
        S.linkCode = "";
        if (window.CouchApp) CouchApp.linkDone();
        return load();
      }).then(function () { UI.toast("TV gekoppeld."); if (window.CouchDesigner) CouchDesigner.tvsChanged(); }).catch(function (e) { UI.toast(e.message, "err"); });
    };
    code.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
    name.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
    return h("section", "card", null, [
      h("h2", null, { text: "TV koppelen" }),
      h("p", "hint", { text: "Open op de TV: Instellingen, Meer, Ontwerpen, \u201cDeze TV koppelen\u201d. Daar staat een code van acht letters. Vul die hier in." }),
      h("div", "tv-link", null, [code, name, h("button", "btn primary", { type: "button", text: "Koppelen", onclick: go })])
    ]);
  }

  function tvCard(tv) {
    var p = tv.profile || {}, set = tv.settings || {}, rows = appRows(tv), e = S.edit[tv.id] = S.edit[tv.id] || rows;
    var name = h("input", null, { type: "text", maxlength: 40, value: tv.name, "aria-label": "Naam van de TV", onchange: function () {
      var v = name.value.trim();
      if (!v) { name.value = tv.name; return; }
      patch(tv, { name: v }, "Naam aangepast.");
    } });
    var facts = [p.platform, p.model, p.res].filter(Boolean).join(" · ");
    var sel = h("select", null, { "aria-label": "Ontwerp voor deze TV", onchange: function () { patch(tv, { design_id: sel.value || null }, sel.value ? "Ontwerp gekozen." : "Geen ontwerp gekozen."); } });
    sel.appendChild(h("option", null, { value: "", text: "Kies een ontwerp…" }));
    S.designs.forEach(function (d) { var o = h("option", null, { value: d.id, text: d.title }); if (d.id === tv.design_id) o.selected = true; sel.appendChild(o); });
    var pending = (tv.pending || []).map(function (x) {
      return h("div", "tv-pending", null, [h("span", null, { text: "Wacht op de TV: " + x.title }),
        h("details", null, null, [h("summary", null, { text: "Code voor op de TV" }), h("code", null, { text: x.code })])]);
    });
    var last = tv.last_send ? (tv.last_send.fetched_at ? "Laatst opgehaald: " + tv.last_send.title + " (" + UI.when(tv.last_send.fetched_at) + ")" : "Verzonden: " + tv.last_send.title + " (" + UI.when(tv.last_send.created_at) + "), nog niet opgehaald") : "Nog geen ontwerp gestuurd.";
    var home = h("input", null, { type: "checkbox", onchange: function () { set.home = home.checked; patch(tv, { settings: set }, "Opgeslagen."); } });
    home.checked = set.home !== false;
    var photos = h("input", null, { type: "checkbox", onchange: function () { set.photos = photos.checked; patch(tv, { settings: set }, "Opgeslagen."); } });
    photos.checked = set.photos !== false;

    var appList = h("div", "tv-apps");
    var drawApps = function () {
      clear(appList);
      var ordered = e.order, rest = e.rest;
      if (ordered.length) appList.appendChild(h("h4", null, { text: "Volgorde die jij bepaalt" }));
      ordered.forEach(function (id, i) {
        var vis = h("input", null, { type: "checkbox", onchange: function () { var k = e.hidden.indexOf(id); if (vis.checked) { if (k >= 0) e.hidden.splice(k, 1); } else if (k < 0) e.hidden.push(id); } });
        vis.checked = e.hidden.indexOf(id) < 0;
        appList.appendChild(h("div", "tv-app" + (vis.checked ? "" : " off"), null, [appIcon(id), h("span", "tv-appname", { text: appName(id) }),
          h("button", "dz-mini", { type: "button", title: "Omhoog in de volgorde", text: "Omhoog", disabled: i === 0, onclick: function () { var t = ordered[i - 1]; ordered[i - 1] = ordered[i]; ordered[i] = t; drawApps(); } }),
          h("button", "dz-mini", { type: "button", title: "Omlaag in de volgorde", text: "Omlaag", disabled: i === ordered.length - 1, onclick: function () { var t = ordered[i + 1]; ordered[i + 1] = ordered[i]; ordered[i] = t; drawApps(); } }),
          h("button", "dz-mini", { type: "button", title: "Uit de volgorde halen", text: "Eruit", onclick: function () { ordered.splice(i, 1); e.rest.unshift(id); drawApps(); } }),
          h("label", "dz-check", null, [vis, h("span", null, { text: "Zichtbaar" })])]));
      });
      appList.appendChild(h("h4", null, { text: ordered.length ? "Overige apps" : "Apps" }));
      if (!rest.length) appList.appendChild(h("p", "hint", { text: "Geen andere apps." }));
      rest.forEach(function (id, i) {
        var vis = h("input", null, { type: "checkbox", onchange: function () { var k = e.hidden.indexOf(id); if (vis.checked) { if (k >= 0) e.hidden.splice(k, 1); } else if (k < 0) e.hidden.push(id); } });
        vis.checked = e.hidden.indexOf(id) < 0;
        appList.appendChild(h("div", "tv-app" + (vis.checked ? "" : " off"), null, [appIcon(id), h("span", "tv-appname", { text: appName(id) }),
          h("button", "dz-mini", { type: "button", text: "Vooraan zetten", onclick: function () { rest.splice(i, 1); ordered.push(id); drawApps(); } }),
          h("label", "dz-check", null, [vis, h("span", null, { text: "Zichtbaar" })])]));
      });
    };
    drawApps();

    return h("section", "card wide", null, [
      h("div", "tv-head", null, [name, h("span", "tv-meta", { text: "gekoppeld " + UI.when(tv.created_at) + " · laatst gezien " + UI.when(tv.last_seen_at) + (facts ? " · " + facts : "") }),
        h("button", "dz-mini danger", { type: "button", text: "TV verwijderen", onclick: function () {
          if (!window.confirm("TV \"" + tv.name + "\" verwijderen? De TV krijgt dan geen ontwerpen meer van je account. Wat er op de TV staat blijft.")) return;
          API.removeTv(tv.id).then(load).then(function () { UI.toast("TV verwijderd."); if (window.CouchDesigner) CouchDesigner.tvsChanged(); }).catch(function (e) { UI.toast(e.message, "err"); });
        } })]),
      h("div", "tv-design", null, [h("label", "field", null, [h("span", null, { text: "Ontwerp voor deze TV" }), sel]),
        h("button", "btn primary", { type: "button", text: "Nu naar deze TV sturen", disabled: !S.designs.length, onclick: function () {
          if (!tv.design_id) { UI.toast("Kies eerst een ontwerp.", "err"); return; }
          API.send(tv.id).then(load).then(function () { UI.toast("Verzonden naar " + tv.name + ". De TV haalt het op zodra hij wakker wordt of als je daar op \u201cNieuw ontwerp ophalen\u201d drukt."); }).catch(function (e) { UI.toast(e.message, "err"); });
        } })]),
      h("p", "hint", { text: last }),
      pending,
      h("div", "tv-settings", null, [
        h("h3", null, { text: "Wat krijgt deze TV?" }),
        h("p", "hint", { text: "De huishoudgegevens haalt een gekoppelde TV zelf op, zodra hij wakker wordt of vooraan komt. Ze gaan ook mee met een ontwerp. De fotoalbums gaan alleen met een ontwerp mee." }),
        h("label", "dz-check", null, [home, h("span", null, { text: "De huishoudgegevens (mensen, plaats, gast-wifi, volgorde van de apps)" })]),
        h("label", "dz-check", null, [photos, h("span", null, { text: "De fotoalbums" })])
      ]),
      h("details", "tv-appbox", null, [
        h("summary", null, { text: "Volgorde van de apps" }),
        h("p", "hint", { text: rows.reported ? "Dit zijn de apps die op deze TV staan. Zet ze vooraan in de volgorde die je wilt; de rest blijft zoals de TV ze zelf zet. Verborgen apps verdwijnen van het startscherm." :
          "Deze TV heeft nog niet doorgegeven welke apps erop staan; je ziet daarom de hele lijst. Kies de apps die op de TV staan en zet ze in de volgorde die je wilt." }),
        appList,
        h("button", "btn", { type: "button", text: "Volgorde opslaan", onclick: function () {
          set.apps = {};
          if (e.order.length) set.apps.order = e.order.slice(0, 40);
          if (e.hidden.length) set.apps.hidden = e.hidden.slice(0, 40);
          if (!set.apps.order && !set.apps.hidden) delete set.apps;
          patch(tv, { settings: set }, "Volgorde opgeslagen. De TV past hem toe zodra hij wakker wordt of vooraan komt.");
        } })
      ])
    ]);
  }

  function sendsCard() {
    if (!S.sends.length) return null;
    var rows = S.sends.map(function (s) {
      return h("div", "tv-send", null, [h("span", null, { text: s.title }), h("span", null, { text: s.tv_name || "TV verwijderd" }), h("span", null, { text: UI.when(s.created_at) }),
        h("span", "tv-status " + (s.fetched_at ? "ok" : "wait"), { text: s.fetched_at ? "opgehaald" : "wacht op de TV" }),
        s.fetched_at ? null : h("button", "dz-mini danger", { type: "button", text: "Terugnemen", onclick: function () {
          API.cancelSend(s.id).then(load).then(function () { UI.toast("Verzending teruggenomen."); }).catch(function (e) { UI.toast(e.message, "err"); });
        } })]);
    });
    return h("section", "card wide", null, [h("h2", null, { text: "Verzonden ontwerpen" }), h("div", "tv-sends", null, rows)]);
  }

  function render() {
    if (!root) return;
    clear(root);
    root.appendChild(h("div", "page", null, [
      h("header", "pagehead", null, [h("h1", null, { text: "TV's" }),
        h("p", null, { text: "Koppel je TV's aan je account, kies per TV welk ontwerp erop komt en bepaal de volgorde van de apps." })]),
      linkCard(),
      S.tvs.length ? h("div", "tv-list", null, S.tvs.map(tvCard)) : h("p", "hint", { text: "Nog geen TV gekoppeld." }),
      sendsCard()
    ]));
  }
  function mount(el, opts) {
    root = el;
    clear(root);
    root.appendChild(h("p", "loading", { text: "TV's laden…" }));
    S = { linkCode: (opts && opts.linkCode) || "" };
    return load().catch(function (e) { clear(root); root.appendChild(h("p", "warn", { text: e.message })); });
  }
  function unmount() { root = null; S = null; }
  window.CouchTvs = { mount: mount, unmount: unmount };
})();
