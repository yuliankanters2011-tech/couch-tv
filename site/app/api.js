// The app's talks with its own server (the Cloudflare Worker in cloud/).
//
// A password never leaves this page. It is turned into a 32 byte key here (PBKDF2-SHA256, 600,000 times,
// salted with the e-mail address); the server only ever sees that key and keeps a salted hash of it.
(function (root) {
  "use strict";
  var cfg = root.COUCH_CLOUD || {};
  var Q = location.search;
  var TOKEN_KEY = "couchtv.account.token";
  var enc = new TextEncoder();

  function b64url(u8) {
    var s = "";
    for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function token() { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } }
  function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

  // where the server is: what the build wrote (app/config.js), or ?api=http://127.0.0.1:8787 while testing here
  function base() {
    var m = /[?&]api=([^&]*)/.exec(Q);
    if (m) {
      var u = decodeURIComponent(m[1]).replace(/\/+$/, "");
      if (/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(u) || (/^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(u) && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(location.origin))) return u;
    }
    return String(cfg.api || "").replace(/\/+$/, "");
  }

  function passwordKey(password, email) {
    if (!root.crypto || !crypto.subtle) return Promise.reject(new Error("Deze browser kan het wachtwoord niet veilig verwerken. Gebruik een recente versie van Chrome, Edge, Firefox of Safari."));
    var salt = "couch-tv:" + String(email || "").trim().toLowerCase();
    return crypto.subtle.importKey("raw", enc.encode(String(password)), "PBKDF2", false, ["deriveBits"]).then(function (k) {
      return crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations: 600000, hash: "SHA-256" }, k, 256);
    }).then(function (bits) { return b64url(new Uint8Array(bits)); });
  }

  // method, path, body (an object, or undefined); answers the parsed JSON, or fails with an Error that
  // carries the server's code (e.code) and its Dutch message (e.message)
  function call(method, path, body, opts) {
    var b = base();
    if (!b) return Promise.reject(Object.assign(new Error("De server is nog niet gekoppeld (de eigenaar: zie docs/CLOUD.md)."), { code: "no_server" }));
    var h = {};
    if (body !== undefined) h["content-type"] = "application/json";
    var t = token();
    if (t) h.authorization = "Bearer " + t;
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, (opts && opts.timeout) || 30000) : 0;
    return fetch(b + path, { method: method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl ? ctl.signal : undefined, cache: "no-store" })
      .then(function (r) {
        clearTimeout(timer);
        return r.text().then(function (text) {
          var j = null;
          try { j = text ? JSON.parse(text) : null; } catch (e) { j = null; }
          if (r.ok) return j;
          var err = new Error((j && j.message) || (r.status === 401 ? "Je bent uitgelogd. Log opnieuw in." : r.status === 413 ? "Dit is te groot." : "De server gaf een fout (HTTP " + r.status + ")."));
          err.code = (j && j.error) || "http_" + r.status;
          err.status = r.status;
          if (r.status === 401 && t && !(opts && opts.keepSession)) { setToken(""); if (typeof api.onSessionLost === "function") api.onSessionLost(); }
          throw err;
        });
      }, function (e) {
        clearTimeout(timer);
        var err = new Error(e && e.name === "AbortError" ? "De server antwoordde niet op tijd. Probeer het opnieuw." : "Geen verbinding met de server. Controleer je internet.");
        err.code = "offline";
        throw err;
      });
  }

  var api = {
    base: base, token: token, setToken: setToken, passwordKey: passwordKey, call: call, onSessionLost: null,
    signup: function (email, password, name) { return passwordKey(password, email).then(function (k) { return call("POST", "/v1/auth/signup", { email: email, password_key: k, name: name }, { keepSession: true }); }); },
    login: function (email, password) { return passwordKey(password, email).then(function (k) { return call("POST", "/v1/auth/login", { email: email, password_key: k }, { keepSession: true }); }); },
    logout: function () { return call("POST", "/v1/auth/logout", undefined, { keepSession: true }).catch(function () {}); },
    me: function () { return call("GET", "/v1/auth/me"); },
    password: function (oldPw, newPw, email) { return passwordKey(oldPw, email).then(function (a) { return passwordKey(newPw, email).then(function (b) { return call("POST", "/v1/auth/password", { old_key: a, new_key: b }); }); }); },
    deleteAccount: function () { return call("DELETE", "/v1/account"); },
    tvs: function () { return call("GET", "/v1/account/tvs"); },
    linkTv: function (code, name) { return call("POST", "/v1/account/tvs/link", { user_code: code, name: name }); },
    patchTv: function (id, patch) { return call("PATCH", "/v1/account/tvs/" + id, patch); },
    removeTv: function (id) { return call("DELETE", "/v1/account/tvs/" + id); },
    send: function (tvId, designId) { return call("POST", "/v1/account/tvs/" + tvId + "/send", designId ? { design_id: designId } : {}); },
    sends: function () { return call("GET", "/v1/account/sends"); },
    cancelSend: function (id) { return call("DELETE", "/v1/account/sends/" + id); },
    designs: function () { return call("GET", "/v1/account/designs"); },
    design: function (id) { return call("GET", "/v1/account/designs/" + id); },
    createDesign: function (title, design) { return call("POST", "/v1/account/designs", { title: title, design: design }); },
    updateDesign: function (id, title, design) { return call("PUT", "/v1/account/designs/" + id, design === undefined ? { title: title } : { title: title, design: design }); },
    deleteDesign: function (id) { return call("DELETE", "/v1/account/designs/" + id); },
    home: function () { return call("GET", "/v1/account/home"); },
    saveHome: function (home) { return call("PUT", "/v1/account/home", { home: home }); },
    wipeHome: function () { return call("DELETE", "/v1/account/home"); },
    photos: function () { return call("GET", "/v1/account/photos"); },
    createAlbum: function (name) { return call("POST", "/v1/account/albums", { name: name }); },
    renameAlbum: function (id, name) { return call("PATCH", "/v1/account/albums/" + id, { name: name }); },
    deleteAlbum: function (id) { return call("DELETE", "/v1/account/albums/" + id); },
    addPhoto: function (album, taken, image) { return call("POST", "/v1/account/photos", { album: album, taken: taken, image: image }, { timeout: 60000 }); },
    patchPhoto: function (id, patch) { return call("PATCH", "/v1/account/photos/" + id, patch); },
    deletePhoto: function (id) { return call("DELETE", "/v1/account/photos/" + id); }
  };
  root.CouchAPI = api;
})(window);
