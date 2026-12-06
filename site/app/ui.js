// Small pieces the pages of the app share: building elements, a message that fades, a few conversions.
(function (root) {
  "use strict";
  // h("div", "class", { text: "words", onclick: fn, data-x: "1" }, [children])
  function h(tag, cls, attrs, kids) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "text") el.textContent = v;
      else if (k === "style") el.style.cssText = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    add(el, kids);
    return el;
  }
  // children may be given one by one or as a list (a list of rows, for one)
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (k) { add(el, k); }); return; }
    el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function toast(msg, kind) {
    var box = document.getElementById("toast");
    if (!box) return;
    box.textContent = msg;
    box.className = "show " + (kind || "");
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { box.className = ""; }, kind === "err" ? 8000 : 4200);
  }
  function when(secs) {
    if (!secs) return "nooit";
    var d = Math.round((Date.now() / 1000 - secs) / 60);
    if (d < 2) return "zojuist";
    if (d < 60) return d + " min geleden";
    if (d < 1440) return Math.round(d / 60) + " uur geleden";
    return Math.round(d / 1440) + " dagen geleden";
  }
  function date(secs) {
    if (!secs) return "";
    try { return new Date(secs * 1000).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }); } catch (e) { return ""; }
  }
  function uid(prefix, n) {
    var s = "";
    while (s.length < (n || 8)) s += Math.random().toString(36).slice(2);
    return prefix + s.slice(0, n || 8);
  }
  function bytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.round(n / 1024) + " kB";
    return (n / 1048576).toFixed(1).replace(".", ",") + " MB";
  }
  // a picture from a file, drawn smaller as a JPEG: answers a data: address (or "" when it is not a picture)
  //   square: cut to a square (a face); max: longest side in pixels; maxChars: longest data: address allowed
  function picture(file, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || "")) { reject(new Error("Dit is geen afbeelding.")); return; }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Dit bestand kon niet worden gelezen.")); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error("Dit bestand is geen afbeelding die de browser kan openen.")); };
        img.onload = function () {
          var max = opts.max || 1600, q = opts.quality || 0.82, side = opts.square ? Math.min(img.naturalWidth, img.naturalHeight) : 0;
          var sx = side ? (img.naturalWidth - side) / 2 : 0, sy = side ? (img.naturalHeight - side) / 2 : 0, sw = side || img.naturalWidth, sh = side || img.naturalHeight;
          var k = Math.min(1, max / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * k)), hh = Math.max(1, Math.round(sh * k));
          var cv = document.createElement("canvas");
          cv.width = w;
          cv.height = hh;
          var cx = cv.getContext("2d");
          cx.fillStyle = "#ffffff";
          cx.fillRect(0, 0, w, hh);
          cx.drawImage(img, sx, sy, sw, sh, 0, 0, w, hh);
          var out = "";
          for (var i = 0; i < 8; i++) {
            out = cv.toDataURL("image/jpeg", q);
            if (!opts.maxChars || out.length <= opts.maxChars) break;
            if (q > 0.5) q -= 0.1; else { w = Math.max(24, Math.round(w * 0.8)); hh = Math.max(24, Math.round(hh * 0.8)); cv.width = w; cv.height = hh; cx.fillStyle = "#ffffff"; cx.fillRect(0, 0, w, hh); cx.drawImage(img, sx, sy, sw, sh, 0, 0, w, hh); }
          }
          if (opts.maxChars && out.length > opts.maxChars) { reject(new Error("Deze foto is te groot. Kies een kleinere.")); return; }
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  // the owner's handbook for the server (docs/CLOUD.md in the repository): a link for a message that tells the owner what to do
  var DOC = "https://github.com/yuliankanters2011-tech/couch-tv/blob/main/docs/CLOUD.md";
  function docLink(text) { return h("a", null, { href: DOC, target: "_blank", rel: "noopener", text: text || "docs/CLOUD.md" }); }
  root.CouchUI = { h: h, clear: clear, toast: toast, when: when, date: date, uid: uid, bytes: bytes, picture: picture, docLink: docLink };
})(window);
