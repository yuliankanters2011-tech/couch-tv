// The household's own details: the people of the house, the town for the weather, the guest Wi-Fi and
// the photo albums. They are kept with the account. A linked TV asks for them itself when it wakes or
// comes to the front (docs/CLOUD.md, GET /v1/tv/home), and they go with the next design sent to it too
// (a TV can be set to not get them, under TV's).
(function () {
  "use strict";
  var API = window.CouchAPI, UI = window.CouchUI, h = UI.h, clear = UI.clear;
  var COLOURS = ["#ffb454", "#7cc4ff", "#f08a4b", "#8bd17c", "#c792ea", "#f78fb3", "#5eead4", "#f4f1ea"];
  var S = null, root = null;

  function load() {
    return Promise.all([API.home(), API.photos()]).then(function (r) {
      var home = null;
      try { home = r[0].home ? JSON.parse(r[0].home) : null; } catch (e) { home = null; }
      S = { people: (home && Array.isArray(home.people) ? home.people : []).map(function (p) {
          return { id: p.id, name: p.name, kids: p.kids === true, colour: p.colour || null, photo: p.photo || null };
        }),
        town: home && home.town ? { name: home.town.name, lat: home.town.lat, lon: home.town.lon } : null,
        wifi: home && home.wifi ? { name: home.wifi.name, password: home.wifi.password || "" } : null,
        albums: r[1].albums || [], photoSecret: r[1].secret !== false, rev: r[0].rev || 0, wiped: !!r[0].wipe,
        dirty: false, results: [], searching: false, uploading: "", showPass: false };
      render();
    });
  }

  function changed() { S.dirty = true; var el = root.querySelector(".hh-state"); if (el) { el.textContent = "Niet opgeslagen"; el.className = "hh-state dirty"; } }

  function save() {
    var home = { people: S.people.map(function (p) {
      var o = { id: p.id, name: p.name.trim(), kids: !!p.kids, colour: p.colour };
      if (p.photo) o.photo = p.photo;   // the face, a small picture in the pack
      return o;
    }),
      town: S.town, wifi: S.wifi && S.wifi.name.trim() ? { name: S.wifi.name.trim(), password: S.wifi.password || "" } : null };
    for (var i = 0; i < home.people.length; i++) {
      if (!home.people[i].name) { UI.toast("Geef iedereen een naam.", "err"); return; }
    }
    if (home.town && !(isFinite(home.town.lat) && isFinite(home.town.lon))) { UI.toast("De plaats heeft geen geldige coördinaten.", "err"); return; }
    var btn = root.querySelector('[data-act="save"]');
    if (btn) btn.disabled = true;
    API.saveHome(JSON.stringify(home)).then(function (r) {
      S.rev = r.rev;
      S.dirty = false;
      S.wiped = false;
      var el = root.querySelector(".hh-state");
      if (el) { el.textContent = "Opgeslagen (versie " + r.rev + ")"; el.className = "hh-state"; }
      if (btn) btn.disabled = false;
      UI.toast("Opgeslagen. Je gekoppelde TV's nemen dit over zodra ze wakker worden of vooraan komen.");
    }).catch(function (e) { if (btn) btn.disabled = false; UI.toast(e.message, "err"); });
  }
  function wipe() {
    if (!window.confirm("Alle huishoudgegevens wissen? Mensen, plaats, gast-wifi en de koppeling met je foto's verdwijnen dan van je gekoppelde TV's zodra die wakker worden of vooraan komen. De foto's zelf blijven in je albums staan.")) return;
    API.wipeHome().then(function (r) {
      S.people = [];
      S.town = null;
      S.wifi = null;
      S.rev = r.rev;
      S.wiped = true;
      S.dirty = false;
      render();
      UI.toast("Huishoudgegevens gewist.");
    }).catch(function (e) { UI.toast(e.message, "err"); });
  }

  function searchTown(q) {
    if (!q) return;
    S.searching = true;
    S.results = [];
    render();
    fetch("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(q) + "&count=6&language=nl&format=json")
      .then(function (r) { return r.json(); })
      .then(function (j) {
        S.searching = false;
        S.results = (j && j.results || []).map(function (x) { return { name: x.name, region: [x.admin1, x.country].filter(Boolean).join(", "), lat: Math.round(x.latitude * 100) / 100, lon: Math.round(x.longitude * 100) / 100 }; });
        if (!S.results.length) UI.toast("Geen plaats gevonden. Vul hem hieronder zelf in.", "err");
        render();
      }).catch(function () {
        S.searching = false;
        render();
        UI.toast("De plaats kon niet worden opgezocht. Vul hem hieronder zelf in.", "err");
      });
  }

  function upload(albumId, files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var total = S.albums.reduce(function (n, a) { return n + a.photos.length; }, 0);
    if (total + list.length > 60) { UI.toast("Je account kan maximaal 60 foto's bewaren. Verwijder er eerst een paar.", "err"); return; }
    var done = 0, failed = 0;
    var step = function (i) {
      if (i >= list.length) {
        S.uploading = "";
        return API.photos().then(function (r) { S.albums = r.albums || []; render(); UI.toast(failed ? (list.length - failed) + " foto's toegevoegd, " + failed + " niet gelukt." : list.length + (list.length === 1 ? " foto toegevoegd." : " foto's toegevoegd."), failed ? "err" : ""); });
      }
      S.uploading = "Foto " + (i + 1) + " van " + list.length + "…";
      var st = root.querySelector(".hh-upload");
      if (st) st.textContent = S.uploading;
      var taken = "";
      try { var d = new Date(list[i].lastModified); if (d.getFullYear() > 1990) taken = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); } catch (e) { taken = ""; }
      return UI.picture(list[i], { max: 1600, quality: 0.82, maxChars: 400000 }).then(function (dataUrl) {
        return API.addPhoto(albumId, taken, dataUrl.replace(/^data:image\/jpeg;base64,/, ""));
      }).then(function () { done++; }, function (e) { failed++; UI.toast(list[i].name + ": " + e.message, "err"); }).then(function () { return step(i + 1); });
    };
    step(0);
  }

  // ---------- the parts of the page ----------
  function peopleCard() {
    var rows = S.people.map(function (p, i) {
      var file = h("input", null, { type: "file", accept: "image/*", hidden: true, onchange: function () {
        var f = file.files && file.files[0];
        if (!f) return;
        UI.picture(f, { square: true, max: 200, quality: 0.8, maxChars: 55000 }).then(function (url) { p.photo = url; changed(); render(); }, function (e) { UI.toast(e.message, "err"); });
      } });
      var face = h("button", "hh-face", { type: "button", title: "Foto kiezen", onclick: function () { file.click(); }, style: "background:" + (p.colour || COLOURS[i % COLOURS.length]) },
        [p.photo ? h("img", null, { src: p.photo, alt: "" }) : h("span", null, { text: (p.name || "?").slice(0, 1).toUpperCase() })]);
      var name = h("input", null, { type: "text", maxlength: 24, value: p.name, placeholder: "Naam", "aria-label": "Naam", oninput: function () { p.name = name.value; face.lastChild.textContent = (p.name || "?").slice(0, 1).toUpperCase(); changed(); } });
      var kids = h("input", null, { type: "checkbox", onchange: function () { p.kids = kids.checked; changed(); } });
      kids.checked = !!p.kids;
      var col = h("input", null, { type: "color", value: p.colour || COLOURS[i % COLOURS.length], "aria-label": "Kleur", oninput: function () { p.colour = col.value; face.style.background = col.value; changed(); } });
      return h("div", "hh-person", null, [file, face, name, h("label", "dz-check", null, [kids, h("span", null, { text: "Kind" })]), col,
        h("button", "dz-mini", { type: "button", title: "Omhoog", text: "Omhoog", disabled: i === 0, onclick: function () { var t = S.people[i - 1]; S.people[i - 1] = S.people[i]; S.people[i] = t; changed(); render(); } }),
        h("button", "dz-mini", { type: "button", title: "Omlaag", text: "Omlaag", disabled: i === S.people.length - 1, onclick: function () { var t = S.people[i + 1]; S.people[i + 1] = S.people[i]; S.people[i] = t; changed(); render(); } }),
        h("button", "dz-mini danger", { type: "button", title: "Verwijderen", text: "Weg", onclick: function () { S.people.splice(i, 1); changed(); render(); } })]);
    });
    return h("section", "card", null, [
      h("h2", null, { text: "Mensen" }),
      h("p", "hint", { text: "Wie er in huis woont. De TV toont deze namen bij \u201cMensen\u201d en in de widgets die ernaar vragen. Maximaal 8." }),
      rows.length ? h("div", "hh-people", null, rows) : h("p", "hint", { text: "Nog niemand toegevoegd." }),
      h("button", "btn", { type: "button", text: "Persoon toevoegen", disabled: S.people.length >= 8, onclick: function () {
        S.people.push({ id: UI.uid("p_", 8), name: "", kids: false, colour: COLOURS[S.people.length % COLOURS.length], photo: null });
        changed();
        render();
        var inputs = root.querySelectorAll(".hh-person input[type=text]");
        if (inputs.length) inputs[inputs.length - 1].focus();
      } })
    ]);
  }
  function townCard() {
    var q = h("input", null, { type: "search", placeholder: "Zoek een plaats", "aria-label": "Zoek een plaats", onkeydown: function (e) { if (e.key === "Enter") { e.preventDefault(); searchTown(q.value.trim()); } } });
    var results = S.results.map(function (r) {
      return h("button", "hh-result", { type: "button", onclick: function () { S.town = { name: r.name.slice(0, 40), lat: r.lat, lon: r.lon }; S.results = []; changed(); render(); } },
        [h("b", null, { text: r.name }), h("span", null, { text: r.region })]);
    });
    var cur = S.town ? h("p", "hh-current", null, [h("b", null, { text: S.town.name }), h("span", null, { text: "  " + S.town.lat + "°, " + S.town.lon + "°" }),
      h("button", "dz-mini danger", { type: "button", text: "wissen", onclick: function () { S.town = null; changed(); render(); } })]) : h("p", "hint", { text: "Nog geen plaats. Zonder plaats toont de TV geen weer." });
    var mName = h("input", null, { type: "text", maxlength: 40, placeholder: "Naam van de plaats", value: S.town ? S.town.name : "" });
    var mLat = h("input", null, { type: "number", step: "0.01", min: -90, max: 90, placeholder: "Breedtegraad", value: S.town ? S.town.lat : "" });
    var mLon = h("input", null, { type: "number", step: "0.01", min: -180, max: 180, placeholder: "Lengtegraad", value: S.town ? S.town.lon : "" });
    return h("section", "card", null, [
      h("h2", null, { text: "Plaats voor het weer" }),
      h("p", "hint", { text: "De TV haalt het weer voor deze plaats op." }),
      cur,
      h("div", "hh-search", null, [q, h("button", "btn", { type: "button", text: S.searching ? "Zoeken…" : "Zoeken", disabled: S.searching, onclick: function () { searchTown(q.value.trim()); } })]),
      results.length ? h("div", "hh-results", null, results) : null,
      h("details", null, null, [h("summary", null, { text: "Zelf invullen" }), h("div", "hh-manual", null, [mName, mLat, mLon,
        h("button", "btn", { type: "button", text: "Gebruiken", onclick: function () {
          var lat = Number(mLat.value), lon = Number(mLon.value);
          if (!mName.value.trim() || !isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) { UI.toast("Vul een naam en een geldige breedte- en lengtegraad in.", "err"); return; }
          S.town = { name: mName.value.trim().slice(0, 40), lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
          changed();
          render();
        } })])])
    ]);
  }
  function wifiCard() {
    var w = S.wifi || { name: "", password: "" };
    var name = h("input", null, { type: "text", maxlength: 32, value: w.name, placeholder: "Naam van het netwerk", oninput: function () { S.wifi = { name: name.value, password: pass.value }; changed(); } });
    var pass = h("input", null, { type: S.showPass ? "text" : "password", maxlength: 63, value: w.password, placeholder: "Wachtwoord", autocomplete: "off", oninput: function () { S.wifi = { name: name.value, password: pass.value }; changed(); } });
    return h("section", "card", null, [
      h("h2", null, { text: "Gast-wifi" }),
      h("p", "hint", { text: "Het gastnetwerk dat de TV laat zien met een code om verbinding te maken. Laat leeg als je dit niet wilt delen." }),
      h("label", "field", null, [h("span", null, { text: "Netwerknaam" }), name]),
      h("label", "field", null, [h("span", null, { text: "Wachtwoord" }), h("div", "hh-pass", null, [pass,
        h("button", "dz-mini", { type: "button", text: S.showPass ? "verbergen" : "tonen", onclick: function () { S.showPass = !S.showPass; render(); } })])])
    ]);
  }
  function albumsCard() {
    var albums = S.albums.map(function (a) {
      var photos = a.photos.map(function (p) {
        var day = h("input", null, { type: "date", value: p.taken || "", "aria-label": "Dag waarop de foto is genomen", onchange: function () {
          API.patchPhoto(p.id, { taken: day.value }).then(function () { p.taken = day.value; UI.toast("Datum aangepast."); }, function (e) { UI.toast(e.message, "err"); });
        } });
        return h("figure", "hh-photo", null, [
          p.url ? h("img", null, { src: p.url, alt: "", loading: "lazy" }) : h("div", "hh-nophoto", { text: "geen voorbeeld" }),
          h("figcaption", null, null, [day, h("button", "dz-mini danger", { type: "button", text: "Verwijderen", onclick: function () {
            if (!window.confirm("Deze foto verwijderen?")) return;
            API.deletePhoto(p.id).then(function () { a.photos = a.photos.filter(function (x) { return x.id !== p.id; }); render(); }, function (e) { UI.toast(e.message, "err"); });
          } })])]);
      });
      var file = h("input", null, { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: function () { upload(a.id, file.files); file.value = ""; } });
      var name = h("input", null, { type: "text", maxlength: 40, value: a.name, "aria-label": "Naam van het album", onchange: function () {
        var v = name.value.trim();
        if (!v) { name.value = a.name; return; }
        API.renameAlbum(a.id, v).then(function () { a.name = v; UI.toast("Album hernoemd."); }, function (e) { UI.toast(e.message, "err"); });
      } });
      return h("div", "hh-album", null, [
        h("div", "hh-albumhead", null, [name, h("span", "hh-count", { text: a.photos.length + (a.photos.length === 1 ? " foto" : " foto's") }),
          h("button", "btn", { type: "button", text: "Foto's toevoegen", disabled: !S.photoSecret, onclick: function () { file.click(); } }),
          h("button", "dz-mini danger", { type: "button", text: "Album verwijderen", onclick: function () {
            if (!window.confirm("Album \"" + a.name + "\" met alle foto's erin verwijderen?")) return;
            API.deleteAlbum(a.id).then(function () { S.albums = S.albums.filter(function (x) { return x.id !== a.id; }); render(); }, function (e) { UI.toast(e.message, "err"); });
          } })]),
        file,
        photos.length ? h("div", "hh-photos", null, photos) : h("p", "hint", { text: "Dit album is nog leeg." })
      ]);
    });
    var newName = h("input", null, { type: "text", maxlength: 40, placeholder: "Naam van het album", "aria-label": "Naam van het album" });
    return h("section", "card wide", null, [
      h("h2", null, { text: "Fotoalbums" }),
      h("p", "hint", { text: "Foto's voor de widgets Foto, Diashow en Fotomozaïek. De TV krijgt links naar maximaal 50 foto's; de foto's zelf blijven op de server. Ze worden kleiner gemaakt voordat ze worden verstuurd." }),
      S.photoSecret ? null : h("p", "warn", null, ["De server mist de sleutel voor foto's (PHOTO_SECRET). Daardoor kunnen foto's niet worden getoond. ", UI.docLink("Bekijk de stappen.")]),
      S.uploading ? h("p", "hh-upload", { text: S.uploading }) : null,
      albums.length ? h("div", "hh-albums", null, albums) : h("p", "hint", { text: "Nog geen albums." }),
      h("div", "hh-newalbum", null, [newName, h("button", "btn", { type: "button", text: "Album maken", disabled: S.albums.length >= 10, onclick: function () {
        var v = newName.value.trim();
        if (!v) { UI.toast("Geef het album een naam.", "err"); return; }
        API.createAlbum(v).then(function (r) { S.albums.push(r.album); render(); }, function (e) { UI.toast(e.message, "err"); });
      } })])
    ]);
  }
  function render() {
    if (!root) return;
    clear(root);
    root.appendChild(h("div", "page", null, [
      h("header", "pagehead", null, [h("h1", null, { text: "Huishouden" }),
        h("p", null, { text: "De gegevens van je huishouden. Ze staan bij je account. Een gekoppelde TV haalt ze zelf op zodra hij wakker wordt of vooraan komt, en ze gaan ook mee met het ontwerp dat je naar een TV stuurt. Op de TV zelf stel je ze in via de pagina van de TV op je telefoon." })]),
      S.wiped ? h("p", "warn", { text: "De huishoudgegevens zijn gewist. Vul ze opnieuw in en sla ze op." }) : null,
      h("div", "cols", null, [peopleCard(), townCard(), wifiCard()]),
      albumsCard(),
      h("div", "savebar", null, [h("button", "btn primary", { type: "button", "data-act": "save", text: "Opslaan", onclick: save }),
        h("span", "hh-state" + (S.dirty ? " dirty" : ""), { text: S.dirty ? "Niet opgeslagen" : S.rev ? "Opgeslagen (versie " + S.rev + ")" : "Nog niets opgeslagen" }),
        h("span", "dz-grow"), h("button", "btn danger", { type: "button", text: "Alles wissen", onclick: wipe })])
    ]));
  }

  function mount(el) {
    root = el;
    clear(root);
    root.appendChild(h("p", "loading", { text: "Huishouden laden…" }));
    return load().catch(function (e) {
      clear(root);
      root.appendChild(h("p", "warn", { text: e.message }));
    });
  }
  function unmount() { root = null; S = null; }
  window.CouchHousehold = { mount: mount, unmount: unmount };
})();
