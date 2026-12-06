// The designer: build the TV's home screen out of widgets, see it drawn by the TV's own page in a frame
// (tv-home/web/index.html?mock=1&designer=1), and send it to a TV.
//
// What is drawn is always what the TV would draw: every change goes through the TV page's own gate
// (CouchDesign.sanitize) before it is shown or saved, so a design made here can never be refused there.
(function () {
  "use strict";
  var API = window.CouchAPI, INFO = window.CouchWidgetInfo;
  var CW = 1920 / 36, CH = 1080 / 20;                 // one half cell of the 36 x 20 grid
  var SAFE = { x: 80, y: 60, w: 1760, h: 960 };        // where things may sit (the gate's own numbers)
  var S = null, root = null, keyHandler = null, msgHandler = null, resizeHandler = null;

  // ---------- small helpers ----------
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
  function uid(kind) { return kind + "-" + Math.random().toString(36).slice(2, 8); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function when(secs) {
    if (!secs) return "nooit";
    var d = Math.round((Date.now() / 1000 - secs) / 60);
    if (d < 2) return "zojuist";
    if (d < 60) return d + " min geleden";
    if (d < 1440) return Math.round(d / 60) + " uur geleden";
    return Math.round(d / 1440) + " dagen geleden";
  }
  function select(options, value, onChange) {
    var el = h("select");
    options.forEach(function (o) {
      var v = Array.isArray(o) ? o[0] : o, n = Array.isArray(o) ? o[1] : o, op = h("option", null, { value: v, text: n });
      if (String(v) === String(value === undefined || value === null ? "" : value)) op.selected = true;
      el.appendChild(op);
    });
    el.addEventListener("change", function () { onChange(el.value); });
    return el;
  }
  function field(label, control, hint) {
    return h("label", "dz-field", null, [h("span", "dz-label", { text: label }), control, hint ? h("small", null, { text: hint }) : null]);
  }
  function button(label, act, extra, cls) {
    return h("button", "dz-btn " + (cls || ""), Object.assign({ type: "button", "data-act": act, text: label }, extra || {}));
  }
  function toast(msg, kind) {
    var box = document.getElementById("toast");
    if (!box) return;
    box.textContent = msg;
    box.className = "show " + (kind || "");
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { box.className = ""; }, kind === "err" ? 7000 : 3800);
  }

  // ---------- the designs one can start from ----------
  function box(id, kind, x, y, w, hgt, extra) {
    var o = { id: id, type: "widget", kind: kind, x: x, y: y, w: w, h: hgt, size: Math.round(w / CW) + "x" + Math.round(hgt / CH) };
    if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
    return o;
  }
  var DOCK = { apps: ["netflix", "youtube", "spotify", "tvsettings"] };
  var TEMPLATES = [
    { key: "avond", name: "Avond", make: function () {
      return { v: 1, background: { colour: "#16202e", colour2: "#2b3a55", angle: 160 }, look: { ink: "#f4f1ea", accent: "#ffb454", icons: "line" }, objects: [
        box("klok", "tallclock", 107, 60, 853, 432, { style: { panel: "none" } }),
        box("weer", "weather", 1387, 60, 427, 432, { style: { panel: "glass" }, opts: { place: true } }),
        box("zin", "quote", 107, 594, 853, 216, { opts: { text: "Gezelligheid kent geen tijd" } }),
        box("dock", "dock", 80, 864, 1760, 160, { opts: clone(DOCK) })
      ] };
    } },
    { key: "ochtend", name: "Ochtend", make: function () {
      return { v: 1, background: { colour: "#f3e9dc", colour2: "#cfe3ee", angle: 180 }, look: { ink: "#1d1b18", sub: "#5b564e", accent: "#d9772b", icons: "line" }, objects: [
        box("klok", "clock", 107, 60, 853, 432, { style: { panel: "none" }, opts: { date: true } }),
        box("weer", "weather", 1387, 60, 427, 432, { style: { panel: "glass" }, opts: { place: true } }),
        box("agenda", "agenda", 107, 540, 853, 270, { style: { panel: "solid" } }),
        box("bericht", "note", 1387, 540, 427, 270, { style: { panel: "solid" } }),
        box("dock", "dock", 80, 864, 1760, 160, { opts: clone(DOCK) })
      ] };
    } },
    { key: "strak", name: "Strak", make: function () {
      return { v: 1, background: { colour: "#0e0f12" }, look: { ink: "#f4f1ea", accent: "#7cc4ff", icons: "line" }, objects: [
        box("klok", "clock", 480, 216, 960, 432, { style: { panel: "none" } }),
        box("weer", "weather", 1440, 60, 373, 216, { style: { panel: "solid" }, opts: { place: true } }),
        box("dock", "dock", 80, 864, 1760, 160, { opts: clone(DOCK) })
      ] };
    } },
    { key: "leeg", name: "Leeg", make: function () {
      return { v: 1, objects: [box("dock", "dock", 80, 864, 1760, 160, { opts: clone(DOCK) })] };
    } }
  ];

  // ---------- what the TV's gate says, in Dutch ----------
  var NOTE_NL = {
    "Frosted glass is slow on a TV: at most 6 frosted cards, the rest were made solid.": "Glas is traag op een TV: maximaal 6 glazen kaarten, de rest is vlak gemaakt.",
    "Things placed off the screen were brought inside its safe area.": "Wat buiten het scherm stond, is binnen het veilige gebied gezet.",
    "Words with a phone number or a web address in them are not shown on a TV.": "Woorden met een telefoonnummer of webadres worden niet op de TV getoond.",
    "A video background is not blurred, so the blur was taken off.": "Een video-achtergrond wordt niet vervaagd; de vervaging is uitgezet.",
    "That video background is not allowed: only a built in loop or a video from Couch TV Studio's store.": "Deze video-achtergrond mag niet: alleen een ingebouwde lus.",
    "A video background needs its still picture, so it was left out.": "Een video-achtergrond heeft een foto nodig; de video is weggelaten.",
    "The video background was switched off: too slow with everything else. Its still picture stays.": "De video-achtergrond is uitgezet: te zwaar met de rest. De foto blijft.",
    "Rain and snow effects were switched off: too slow with everything else.": "Regen- en sneeuweffecten zijn uitgezet: te zwaar met de rest.",
    "The glass level was brought down to 2.": "Het glasniveau is teruggebracht naar 2.",
    "The background blur was made lighter.": "De vervaging van de achtergrond is lichter gemaakt.",
    "Moving tiles, sunlight colour and glass icons were switched off.": "Bewegende tegels, zonlichtkleur en glazen pictogrammen zijn uitgezet.",
    "The liquid clock went back to frosted glass: too slow with everything else.": "De vloeibare klok is teruggezet naar glas: te zwaar met de rest.",
    "Glows and strong shadows on added words were made plain.": "Gloed en sterke schaduwen zijn eenvoudig gemaakt."
  };
  var COST_NL = { home: "De startpagina zelf", photo: "Achtergrondfoto", colour: "Egale achtergrond", bgvideo: "Video-achtergrond", scene: "Eén scène",
    scenes: "Scènes die wisselen", blur: "Vervaagde achtergrond", glassclock: "Glazen klok", liquid: "Vloeibare glazen klok", glassamount: "Glasniveau",
    weatherfx: "Regen en sneeuw", sungrade: "Zonlichtkleur", moving: "Bewegende tegels", video: "Video-achtergrond", glassicons: "Glazen app-pictogrammen",
    frosted: "Glazen kaarten", objects: "Andere toegevoegde dingen", widgets: "Widgets", controls: "Knoppen in secties", glow: "Gloed achter woorden",
    glasstext: "Glazen woorden", liquidtext: "Vloeibare glazen woorden", texture: "Texturen", strong: "Sterke schaduwen", turned: "Gedraaide dingen" };

  // ---------- state ----------
  function gate() { return S && S.ready && S.win && S.win.CouchDesign ? S.win.CouchDesign : null; }
  function widgets() { return ((S.design && S.design.objects) || []).filter(function (o) { return o.type === "widget"; }); }
  function byId(id) { return widgets().filter(function (o) { return o.id === id; })[0] || null; }
  function clean(d) {
    var g = gate();
    if (!g) return d;
    try { return g.sanitize(clone(d)); } catch (e) { return d; }
  }
  function snapshot() {
    S.undo.push(JSON.stringify(S.design));
    if (S.undo.length > 80) S.undo.shift();
    S.redo = [];
  }
  // change the design, then show it; quiet: keep the settings panel as it is (while typing)
  function apply(fn, quiet) {
    if (!S.design) return;
    snapshot();
    fn(S.design);
    S.dirty = true;
    refresh(quiet);
  }
  function refresh(quiet) {
    S.design = clean(S.design);
    var g = gate();
    S.notes = [];
    S.cost = null;
    if (g) {
      try { S.notes = g.check(S.design).notes || []; } catch (e) { S.notes = []; }
      try { S.cost = g.cost(S.design); } catch (e) { S.cost = null; }
    }
    if (S.sel && !byId(S.sel)) S.sel = null;
    post();
    drawOverlay();
    renderTop();
    renderNotes();
    if (!quiet) { renderLeft(); renderRight(); }
  }
  function post() {
    if (!S.frame || !S.ready || !S.design) return;
    try { S.frame.contentWindow.postMessage({ type: "couchtv:design", design: S.design, seq: ++S.seq }, location.origin); } catch (e) { /* the frame is gone */ }
  }
  // The preview shows example readings and pictures (as the TV's own editor preview does), with the
  // household's town as the place the weather is for. It is the TV's real page that draws them.
  function demoData() {
    if (!S || !S.win) return;
    try { S.win.COUCH_PREVIEW_TOWN = S.town || ""; S.frame.contentWindow.postMessage({ type: "couchtv:demo", on: true }, location.origin); } catch (e) { /* the frame is gone */ }
    try { if (S.win.CouchDesign && S.win.CouchDesign.dataChanged) S.win.CouchDesign.dataChanged(); } catch (e) { /* not started yet */ }
  }
  function undo() {
    if (!S.undo.length) return;
    S.redo.push(JSON.stringify(S.design));
    S.design = JSON.parse(S.undo.pop());
    S.dirty = true;
    refresh();
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(JSON.stringify(S.design));
    S.design = JSON.parse(S.redo.pop());
    S.dirty = true;
    refresh();
  }
  function setDesign(d, keepSel) {
    S.design = d;
    if (!keepSel) { S.sel = null; S.undo = []; S.redo = []; }
    refresh();
  }

  // ---------- the frame and its size ----------
  function fit() {
    if (!S || !S.stage) return;
    var w = S.stage.clientWidth - 16, hh = S.stage.clientHeight - 16;
    var s = Math.max(0.12, Math.min(w / 1920, hh / 1080));
    if (!(hh > 80)) s = Math.max(0.12, w / 1920);
    S.scale = s;
    S.fit.style.width = Math.round(1920 * s) + "px";
    S.fit.style.height = Math.round(1080 * s) + "px";
    S.screen.style.transform = "scale(" + s + ")";
    S.screen.style.setProperty("--s", String(s));
  }
  function onMsg(e) {
    if (!S || !S.frame || e.source !== S.frame.contentWindow) return;
    var m = e.data || {};
    if (m.type === "couchtv:ready") {
      S.ready = true;
      S.win = S.frame.contentWindow;
      S.veil.className = "dz-veil hide";
      demoData();
      refresh();
    } else if (m.type === "couchtv:bg-missing") {
      S.bgMissing = true;
      renderNotes();
    } else if (m.type === "couchtv:open") {
      toast("Op de TV zou nu openen: " + (m.name || "de app"));
    } else if (m.type === "couchtv:exit-remote") {
      setRemote(false);
    } else if (m.type === "couchtv:video") {
      if (m.state === "still" || m.state === "error") { S.videoNote = "De video speelt hier niet (" + (m.why || m.state) + ")."; renderNotes(); }
      else if (m.state === "playing") { S.videoNote = ""; renderNotes(); }
    }
  }
  function setRemote(on) {
    S.remote = !!on;
    S.overlay.style.pointerEvents = on ? "none" : "";
    S.remoteBar.hidden = !on;
    try { S.frame.contentWindow.postMessage({ type: "couchtv:mode", remote: on }, location.origin); } catch (e) { /* not ready */ }
    if (on) { try { S.frame.focus(); } catch (e) { /* fine */ } }
    renderTop();
  }

  // ---------- the overlay: picking, moving and resizing on the picture ----------
  function drawOverlay() {
    var ov = S.overlay;
    clear(ov);
    if (!S.design) return;
    widgets().forEach(function (w) {
      var el = h("div", "dz-hit" + (w.id === S.sel ? " sel" : ""), { "data-id": w.id, style: "left:" + w.x + "px;top:" + w.y + "px;width:" + w.w + "px;height:" + w.h + "px" });
      if (w.id === S.sel) ["nw", "n", "ne", "e", "se", "s", "sw", "w"].forEach(function (d) { el.appendChild(h("span", "dz-handle dz-" + d, { "data-dir": d })); });
      ov.appendChild(el);
    });
  }
  function snap(v, c) { return Math.round(v / c) * c; }
  function clampBox(x, y, w, hh) {
    w = Math.max(2 * CW, Math.min(SAFE.w, w));
    hh = Math.max(2 * CH, Math.min(SAFE.h, hh));
    x = w >= SAFE.w ? SAFE.x : Math.max(SAFE.x, Math.min(SAFE.x + SAFE.w - w, x));
    y = hh >= SAFE.h ? SAFE.y : Math.max(SAFE.y, Math.min(SAFE.y + SAFE.h - hh, y));
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) };
  }
  function setBox(w, b) {
    w.x = b.x; w.y = b.y; w.w = b.w; w.h = b.h;
    w.size = Math.round(b.w / CW) + "x" + Math.round(b.h / CH);
  }
  function pointerAt(e) {
    var r = S.screen.getBoundingClientRect(), s = r.width / 1920;
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s, s: s };
  }
  function onDown(e) {
    if (!S.design || S.remote) return;
    var hd = e.target.closest ? e.target.closest(".dz-handle") : null, hit = e.target.closest ? e.target.closest(".dz-hit") : null;
    if (!hit) { if (S.sel) { S.sel = null; drawOverlay(); renderRight(); } return; }
    var id = hit.getAttribute("data-id"), w = byId(id);
    if (!w) return;
    if (S.sel !== id) { S.sel = id; drawOverlay(); renderRight(); }
    var p = pointerAt(e);
    S.drag = { id: id, dir: hd ? hd.getAttribute("data-dir") : "move", sx: p.x, sy: p.y, x: w.x, y: w.y, w: w.w, h: w.h, moved: false, el: S.overlay.querySelector('.dz-hit[data-id="' + id + '"]') };
    try { S.overlay.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    S.overlay.classList.add("dragging");
    e.preventDefault();
  }
  function onMove(e) {
    var d = S.drag;
    if (!d) return;
    var p = pointerAt(e), dx = p.x - d.sx, dy = p.y - d.sy, w = byId(d.id);
    if (!w) return;
    if (!d.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 5 / p.s) return;
      snapshot();
      d.moved = true;
    }
    var l = d.x, t = d.y, r = d.x + d.w, b = d.y + d.h;
    if (d.dir === "move") { l = snap(d.x + dx, CW); t = snap(d.y + dy, CH); r = l + d.w; b = t + d.h; }
    else {
      if (d.dir.indexOf("w") >= 0) l = snap(d.x + dx, CW);
      if (d.dir.indexOf("e") >= 0) r = snap(d.x + d.w + dx, CW);
      if (d.dir.indexOf("n") >= 0) t = snap(d.y + dy, CH);
      if (d.dir.indexOf("s") >= 0) b = snap(d.y + d.h + dy, CH);
      if (r - l < 2 * CW) { if (d.dir.indexOf("w") >= 0) l = r - 2 * CW; else r = l + 2 * CW; }
      if (b - t < 2 * CH) { if (d.dir.indexOf("n") >= 0) t = b - 2 * CH; else b = t + 2 * CH; }
    }
    setBox(w, clampBox(l, t, r - l, b - t));
    if (d.el) d.el.style.cssText = "left:" + w.x + "px;top:" + w.y + "px;width:" + w.w + "px;height:" + w.h + "px";
    S.dirty = true;
    if (!S.raf) S.raf = requestAnimationFrame(function () { S.raf = 0; post(); });
  }
  function onUp() {
    if (!S.drag) return;
    var moved = S.drag.moved;
    S.drag = null;
    S.overlay.classList.remove("dragging");
    if (moved) refresh();
  }
  function pick(id) {
    if (S.sel === id) return;
    S.sel = id;
    drawOverlay();
    renderRight();
  }

  // ---------- adding, removing and ordering widgets ----------
  function overlaps(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }
  function freePlace(w, hh) {
    var ws = widgets();
    for (var cy = 2; cy <= 20 - Math.ceil(hh / CH); cy++) {
      for (var cx = 2; cx <= 36 - Math.ceil(w / CW); cx++) {
        var c = { x: Math.round(cx * CW), y: Math.round(cy * CH), w: w, h: hh };
        if (c.x < SAFE.x || c.y < SAFE.y || c.x + c.w > SAFE.x + SAFE.w || c.y + c.h > SAFE.y + SAFE.h) continue;
        if (!ws.some(function (o) { return overlaps(c, o); })) return c;
      }
    }
    return null;
  }
  function addWidget(kind) {
    if (!S.design) return;
    if (widgets().length >= 40) { toast("Een ontwerp kan maximaal 40 widgets bevatten.", "err"); return; }
    // the first of the widget's sizes that fits in a free place (the size it comes in, else a smaller one)
    var sizes = INFO.sizesOf(kind), sz = sizes[0], place = null;
    sizes.forEach(function (s) { if (!place) place = freePlace(Math.round(s.w * CW), Math.round(s.h * CH)) || null; if (place) sz = s; });
    if (!place) {
      toast("Er was geen lege plek. Het widget staat bovenop de rest: verplaats het zelf.");
      place = { x: 480, y: 216, w: Math.round(sz.w * CW), h: Math.round(sz.h * CH) };
    }
    var o = { id: uid(kind), type: "widget", kind: kind };
    setBox(o, place);
    if (kind === "stack") o.items = [{ kind: "weather", size: "16x8" }];
    apply(function (d) { d.objects = d.objects || []; d.objects.push(o); });
    S.sel = o.id;
    drawOverlay();
    renderRight();
    if (S.tab !== "widgets") { S.tab = "widgets"; renderLeft(); }
  }
  function removeWidget(id) {
    apply(function (d) { d.objects = (d.objects || []).filter(function (o) { return o.id !== id; }); });
  }
  function orderWidget(id, dir) {
    apply(function (d) {
      var i = d.objects.map(function (o) { return o.id; }).indexOf(id), j = i + dir;
      if (i < 0 || j < 0 || j >= d.objects.length) return;
      var t = d.objects[i];
      d.objects[i] = d.objects[j];
      d.objects[j] = t;
    });
  }
  function nudge(dx, dy) {
    if (!byId(S.sel)) return;
    apply(function () { var o = byId(S.sel); if (o) setBox(o, clampBox(snap(o.x + dx * CW, CW), snap(o.y + dy * CH, CH), o.w, o.h)); });
  }
  function resizeCells(cw, chh) {
    if (!byId(S.sel)) return;
    apply(function () { var o = byId(S.sel); if (o) setBox(o, clampBox(o.x, o.y, cw * CW, chh * CH)); });
  }

  // ---------- the settings of the selected widget ----------
  // Every control works on the widget as the design holds it now (looked up by its id when it changes),
  // because the TV's gate hands back a fresh copy after each change.
  function styleRow(w, key, allowed) {
    var id = w.id, st = w.style || {}, cur = st[key];
    var opts = [["", "(standaard)"]].concat(allowed.map(function (v) { return [v, (INFO.styleValues[key] || {})[v] || v]; }));
    return field(INFO.styleNames[key] || key, select(opts, cur === undefined ? "" : cur, function (v) {
      apply(function () {
        var o = byId(id);
        if (!o) return;
        o.style = o.style || {};
        if (v === "") delete o.style[key]; else o.style[key] = v;
        if (key === "panel" && v !== "colour") delete o.style.colour;
        if (key === "panel" && (v === "glass" || v === "none")) delete o.style.texture;
      });
    }));
  }
  function colourRow(obj, key, label, onChange) {
    var cur = obj[key], id = "c" + Math.random().toString(36).slice(2, 8);
    var input = h("input", null, { type: "color", id: id, value: /^#[0-9a-f]{6}$/i.test(cur || "") ? cur : "#888888" });
    var out = h("output", null, { text: cur ? cur : "(standaard)" });
    input.addEventListener("input", function () { out.textContent = input.value; onChange(input.value, true); });
    input.addEventListener("change", function () { onChange(input.value, false); });
    var wipe = h("button", "dz-mini", { type: "button", text: "wissen", onclick: function () { onChange("", false); } });
    return h("div", "dz-colour", null, [h("label", "dz-label", { for: id, text: label }), input, out, wipe]);
  }
  function optsRows(w) {
    var g = gate(), allowed = g ? (g.wopts()[w.kind] || "").split(" ").filter(Boolean) : [], id = w.id;
    var rows = [];
    allowed.forEach(function (k) {
      var o = INFO.opts[k];
      if (!o) { o = { t: "text", n: k, max: 80 }; }
      var cur = (w.opts || {})[k];
      var set = function (v, quiet) {
        apply(function () {
          var x = byId(id);
          if (!x) return;
          x.opts = x.opts || {};
          if (v === "" || v === undefined || v === null) delete x.opts[k]; else x.opts[k] = v;
        }, quiet);
      };
      if (o.t === "bool") {
        var cb = h("input", null, { type: "checkbox" });
        cb.checked = cur === true;
        cb.addEventListener("change", function () { set(cb.checked ? true : "", false); });   // off: the option is left out
        rows.push(h("label", "dz-check", null, [cb, h("span", null, { text: o.n })]));
      } else if (o.t === "select") {
        rows.push(field(o.n, select([["", "(standaard)"]].concat(o.c), cur === undefined ? "" : cur, function (v) { set(v, false); })));
      } else if (o.t === "number") {
        var inp = h("input", null, { type: "number", min: o.lo, max: o.hi, step: 1, value: typeof cur === "number" ? cur : "", placeholder: o.extra ? "of " + o.extra : "" });
        var read = function () {
          var v = inp.value.trim();
          if (v === "") set("", false);
          else if (o.extra && v === o.extra) set(o.extra, false);
          else { var n = Math.round(Number(v)); if (isFinite(n)) set(Math.max(o.lo, Math.min(o.hi, n)), false); }
        };
        inp.addEventListener("change", read);
        rows.push(field(o.n, inp, o.extra ? "Laat leeg voor de standaard, of typ \"" + o.extra + "\"." : ""));
      } else if (o.t === "colour") {
        rows.push(colourRow(w.opts || {}, k, o.n, function (v, quiet) { set(v, quiet); }));
      } else if (o.t === "list") {
        var li = h("input", null, { type: "text", value: Array.isArray(cur) ? cur.join(", ") : "", placeholder: o.ph || "met komma's gescheiden" });
        if (o.zones) li.setAttribute("list", "dz-zones");
        var readList = function (quiet) { set(li.value.split(",").map(function (x) { return x.trim(); }).filter(Boolean), quiet); };
        li.addEventListener("input", function () { readList(true); });
        li.addEventListener("change", function () { readList(false); });
        rows.push(field(o.n, li));
      } else if (o.t === "quick") {
        var box = h("div", "dz-chips");
        INFO.quick.forEach(function (q) {
          var on = Array.isArray(cur) && cur.indexOf(q[0]) >= 0;
          box.appendChild(h("button", "dz-chip" + (on ? " on" : ""), { type: "button", text: q[1], onclick: function () {
            var list = (Array.isArray(cur) ? cur.slice() : []);
            var i = list.indexOf(q[0]);
            if (i >= 0) list.splice(i, 1); else if (list.length < 6) list.push(q[0]); else { toast("Maximaal 6 snelknoppen.", "err"); return; }
            set(list, false);
          } }));
        });
        rows.push(h("div", "dz-field", null, [h("span", "dz-label", { text: o.n }), box]));
      } else if (o.t === "apps") {
        rows.push(h("div", "dz-field", null, [h("span", "dz-label", { text: o.n }),
          h("button", "dz-btn", { type: "button", text: "Apps kiezen (" + (Array.isArray(cur) ? cur.length : 0) + ")", onclick: function () { appPicker(w, set); } })]));
      } else if (o.t === "text") {
        var ti = h("input", null, { type: "text", maxlength: o.max, value: typeof cur === "string" ? cur : "", placeholder: o.ph || "" });
        if (o.zones) ti.setAttribute("list", "dz-zones");
        ti.addEventListener("input", function () { set(ti.value, true); });
        ti.addEventListener("change", function () { set(ti.value, false); });
        rows.push(field(o.n, ti));
      } else if (o.t === "skip") {
        rows.push(h("p", "dz-hint", { text: o.n }));
      }
    });
    return rows;
  }
  function renderRight() {
    var el = S.right;
    clear(el);
    var w = S.design && S.sel ? byId(S.sel) : null;
    if (!w) {
      el.appendChild(h("div", "dz-empty", null, [
        h("h3", null, { text: "Niets geselecteerd" }),
        h("p", null, { text: "Tik op een widget in het voorbeeld om die te verplaatsen, groter te maken of in te stellen. Voeg widgets toe via het tabblad Widgets." }),
        h("p", "dz-hint", { text: "Pijltjestoetsen verplaatsen een halve tegel, Delete verwijdert, Ctrl+Z maakt ongedaan." })
      ]));
      return;
    }
    var g = gate(), allowed = g ? g.wstyle() : {}, st = w.style || {}, id = w.id;
    var setStyle = function (key, v, quiet) {
      apply(function () {
        var o = byId(id);
        if (!o) return;
        o.style = o.style || {};
        if (v === "" || v === null || v === undefined) delete o.style[key]; else o.style[key] = v;
      }, quiet);
    };
    el.appendChild(h("div", "dz-whead", null, [
      h("div", null, null, [h("h3", null, { text: INFO.nameOf(w.kind) }), h("small", null, { text: w.kind })]),
      h("div", "dz-wacts", null, [
        h("button", "dz-mini", { type: "button", title: "Naar voren (bovenop de andere)", text: "Vooraan", onclick: function () { orderWidget(id, 1); } }),
        h("button", "dz-mini", { type: "button", title: "Naar achteren (onder de andere)", text: "Achteraan", onclick: function () { orderWidget(id, -1); } }),
        h("button", "dz-mini danger", { type: "button", text: "Verwijderen", onclick: function () { removeWidget(id); } })
      ])
    ]));
    // size
    var sizeBox = h("div", "dz-chips");
    INFO.sizesOf(w.kind).forEach(function (sz) {
      var on = Math.round(w.w / CW) === sz.w && Math.round(w.h / CH) === sz.h;
      sizeBox.appendChild(h("button", "dz-chip" + (on ? " on" : ""), { type: "button", text: INFO.sizeName(sz.w, sz.h), onclick: function () { resizeCells(sz.w, sz.h); } }));
    });
    var wIn = h("input", null, { type: "number", min: 2, max: 33, value: Math.round(w.w / CW) }), hIn = h("input", null, { type: "number", min: 2, max: 18, value: Math.round(w.h / CH) });
    var readSize = function () { resizeCells(Math.max(2, Math.min(33, Math.round(Number(wIn.value) || 2))), Math.max(2, Math.min(18, Math.round(Number(hIn.value) || 2)))); };
    wIn.addEventListener("change", readSize);
    hIn.addEventListener("change", readSize);
    var pad = h("div", "dz-pad");
    [["Links", -1, 0], ["Omhoog", 0, -1], ["Omlaag", 0, 1], ["Rechts", 1, 0]].forEach(function (d) {
      pad.appendChild(h("button", "dz-mini", { type: "button", text: d[0], title: "Verplaats een halve tegel", onclick: function () { nudge(d[1], d[2]); } }));
    });
    el.appendChild(h("section", null, null, [h("h4", null, { text: "Grootte en plaats" }), sizeBox,
      h("div", "dz-two", null, [field("Breedte (halve tegels)", wIn), field("Hoogte", hIn)]),
      h("div", "dz-field", null, [h("span", "dz-label", { text: "Verplaats" }), pad])]));
    // the box behind it
    var panel = st.panel || (g ? g.wpanel(w) : "glass");
    var styleRows = [styleRow(w, "panel", allowed.panel || [])];
    if (panel === "colour") styleRows.push(colourRow(st, "colour", "Kleur van het paneel", function (v, quiet) { setStyle("colour", v, quiet); }));
    if (panel === "solid" || panel === "colour" || panel === "paper") styleRows.push(styleRow(w, "texture", allowed.texture || []));
    styleRows.push(styleRow(w, "corners", allowed.corners || []), styleRow(w, "shadow", allowed.shadow || []));
    var op = h("input", null, { type: "range", min: 0.2, max: 1, step: 0.05, value: st.opacity === undefined ? 1 : st.opacity });
    var opOut = h("output", null, { text: st.opacity === undefined ? "standaard" : Math.round(st.opacity * 100) + "%" });
    op.addEventListener("input", function () { opOut.textContent = Math.round(op.value * 100) + "%"; setStyle("opacity", Number(op.value), true); });
    op.addEventListener("change", function () { setStyle("opacity", Number(op.value), false); });
    styleRows.push(h("div", "dz-colour", null, [h("span", "dz-label", { text: "Dichtheid" }), op, opOut, h("button", "dz-mini", { type: "button", text: "wissen", onclick: function () { setStyle("opacity", "", false); } })]));
    el.appendChild(h("section", null, null, [h("h4", null, { text: "Paneel" })].concat(styleRows)));
    var more = [
      styleRow(w, "ink", allowed.ink || []), styleRow(w, "font", allowed.font || []), styleRow(w, "icons", allowed.icons || []),
      colourRow(st, "accent", "Accentkleur", function (v, quiet) { setStyle("accent", v, quiet); }),
      styleRow(w, "gradient", allowed.gradient || []), styleRow(w, "show", allowed.show || [])
    ];
    if (["dock", "folder", "appgrid", "app", "games"].indexOf(w.kind) >= 0) more.push(styleRow(w, "app_shape", allowed.app_shape || []), styleRow(w, "app_colour", allowed.app_colour || []));
    el.appendChild(h("details", "dz-more", null, [h("summary", null, { text: "Tekst, kleuren en meer" })].concat(more)));
    // options
    var rows = optsRows(w);
    if (rows.length) el.appendChild(h("section", null, null, [h("h4", null, { text: "Instellingen" })].concat(rows)));
    if (w.kind === "stack") el.appendChild(stackEditor(w));
  }
  function stackEditor(w) {
    var id = w.id;
    var sec = h("section", null, null, [h("h4", null, { text: "Widgets in de stapel" })]);
    (w.items || []).forEach(function (it, i) {
      sec.appendChild(h("div", "dz-row", null, [h("span", null, { text: INFO.nameOf(it.kind) }),
        h("button", "dz-mini danger", { type: "button", text: "✕", onclick: function () { apply(function () { var o = byId(id); if (o && o.items) o.items.splice(i, 1); }); } })]));
    });
    var kinds = gate() ? gate().wkinds().filter(function (k) { return k !== "stack"; }) : [];
    var add = select([["", "Toevoegen…"]].concat(kinds.map(function (k) { return [k, INFO.nameOf(k)]; })), "", function (v) {
      if (!v) return;
      apply(function () { var o = byId(id); if (!o) return; o.items = o.items || []; o.items.push({ kind: v, size: Math.round(o.w / CW) + "x" + Math.round(o.h / CH) }); });
    });
    sec.appendChild(add);
    sec.appendChild(h("p", "dz-hint", { text: "Een stapel laat zijn widgets om de beurt zien. Stel elk widget in op de TV zelf." }));
    return sec;
  }

  // ---------- the app picker ----------
  function appPicker(w, set) {
    var cat = S.win && S.win.APP_CATALOGUE;
    if (!cat) { toast("De lijst met apps is niet beschikbaar.", "err"); return; }
    var list = Array.isArray(w.opts && w.opts.apps) ? w.opts.apps.slice() : [], max = 16;
    var byIdApp = {};
    cat.apps.forEach(function (a) { byIdApp[a.id] = a; });
    var modal = h("div", "dz-modal"), box = h("div", "dz-modal-box"), chosen = h("div", "dz-chosen"), grid = h("div", "dz-appgrid"), count = h("span", "dz-count");
    var search = h("input", null, { type: "search", placeholder: "Zoek een app", "aria-label": "Zoek een app" });
    function nameOfApp(id) { var a = byIdApp[id]; return a ? a.name : id; }
    function drawChosen() {
      clear(chosen);
      count.textContent = list.length + " / " + max;
      list.forEach(function (id, i) {
        chosen.appendChild(h("span", "dz-pill", null, [h("span", null, { text: (i + 1) + ". " + nameOfApp(id) }),
          h("button", null, { type: "button", title: "Eerder in de volgorde", text: "Eerder", onclick: function () { if (i > 0) { var t = list[i - 1]; list[i - 1] = list[i]; list[i] = t; drawChosen(); } } }),
          h("button", null, { type: "button", title: "Later in de volgorde", text: "Later", onclick: function () { if (i < list.length - 1) { var t = list[i + 1]; list[i + 1] = list[i]; list[i] = t; drawChosen(); } } }),
          h("button", null, { type: "button", title: "Weg uit de lijst", text: "Weg", onclick: function () { list.splice(i, 1); drawChosen(); drawGrid(); } })]));
      });
      if (!list.length) chosen.appendChild(h("span", "dz-hint", { text: "Nog geen apps gekozen." }));
    }
    function drawGrid() {
      clear(grid);
      var q = search.value.trim().toLowerCase();
      cat.groups.forEach(function (grp) {
        var apps = cat.apps.filter(function (a) { return a.group === grp && (!q || a.name.toLowerCase().indexOf(q) >= 0 || a.id.indexOf(q) >= 0); });
        if (!apps.length) return;
        grid.appendChild(h("h5", null, { text: grp }));
        var row = h("div", "dz-apps");
        apps.forEach(function (a) {
          var on = list.indexOf(a.id) >= 0;
          var icon = a.icon ? h("img", null, { src: "../tv-home/web/" + a.icon, alt: "", loading: "lazy" }) : h("span", "dz-appdot", { style: "background:" + a.colour });
          row.appendChild(h("button", "dz-app" + (on ? " on" : ""), { type: "button", title: a.name, onclick: function () {
            var i = list.indexOf(a.id);
            if (i >= 0) list.splice(i, 1);
            else if (list.length < max) list.push(a.id);
            else { toast("Maximaal " + max + " apps in één widget.", "err"); return; }
            drawChosen(); drawGrid();
          } }, [icon, h("span", null, { text: a.name })]));
        });
        grid.appendChild(row);
      });
    }
    search.addEventListener("input", drawGrid);
    box.appendChild(h("div", "dz-modal-head", null, [h("h3", null, { text: "Apps in " + INFO.nameOf(w.kind) }), count,
      h("button", "dz-mini", { type: "button", text: "Sluiten", onclick: function () { modal.remove(); } })]));
    box.appendChild(h("p", "dz-hint", { text: "De volgorde hier is de volgorde op de TV. Het voorbeeld toont een TV met een paar voorbeeldapps; op je eigen TV zie je de apps die daar staan." }));
    box.appendChild(chosen);
    box.appendChild(search);
    box.appendChild(grid);
    box.appendChild(h("div", "dz-modal-foot", null, [h("button", "dz-btn primary", { type: "button", text: "Klaar", onclick: function () { set(list.slice(), false); modal.remove(); } })]));
    modal.appendChild(box);
    modal.addEventListener("click", function (e) { if (e.target === modal) modal.remove(); });
    document.body.appendChild(modal);
    drawChosen();
    drawGrid();
  }

  // ---------- the left panel ----------
  function renderLeft() {
    var el = S.left, top = el.scrollTop;
    clear(el);
    var tabs = [["widgets", "Widgets"], ["background", "Achtergrond"], ["look", "Stijl"], ["designs", "Ontwerpen"]];
    el.appendChild(h("nav", "dz-tabs", null, tabs.map(function (t) {
      return h("button", S.tab === t[0] ? "on" : "", { type: "button", text: t[1], onclick: function () { S.tab = t[0]; renderLeft(); } });
    })));
    var pane = h("div", "dz-pane");
    el.appendChild(pane);
    if (S.tab === "widgets") paneWidgets(pane);
    else if (S.tab === "background") paneBackground(pane);
    else if (S.tab === "look") paneLook(pane);
    else paneDesigns(pane);
    el.scrollTop = top;   // adding a widget from the bottom of the list does not jump the list back
  }
  function paneWidgets(pane) {
    var g = gate(), kinds = g ? g.wkinds() : Object.keys(INFO.names);
    var search = h("input", null, { type: "search", placeholder: "Zoek een widget", "aria-label": "Zoek een widget", value: S.filter || "" });
    var list = h("div", "dz-kinds");
    function draw() {
      clear(list);
      var q = search.value.trim().toLowerCase();
      S.filter = search.value;
      INFO.groups.forEach(function (grp) {
        var ks = grp[1].split(" ").filter(function (k) { return kinds.indexOf(k) >= 0 && (!q || INFO.nameOf(k).toLowerCase().indexOf(q) >= 0 || k.indexOf(q) >= 0); });
        if (!ks.length) return;
        list.appendChild(h("h4", null, { text: grp[0] }));
        var row = h("div", "dz-kindrow");
        ks.forEach(function (k) { row.appendChild(h("button", "dz-kind", { type: "button", text: INFO.nameOf(k), onclick: function () { addWidget(k); } })); });
        list.appendChild(row);
      });
    }
    search.addEventListener("input", draw);
    pane.appendChild(search);
    pane.appendChild(h("p", "dz-hint", { text: "Tik op een widget om die toe te voegen. Daarna kun je hem in het voorbeeld verplaatsen en groter maken." }));
    pane.appendChild(list);
    draw();
  }
  function backgrounds() { return (window.COUCH_BACKGROUNDS && window.COUCH_BACKGROUNDS.length ? window.COUCH_BACKGROUNDS : INFO.backgrounds); }
  function paneBackground(pane) {
    var bg = (S.design && S.design.background) || {};
    var kind = bg.video ? "video" : bg.image ? "photo" : bg.colour2 ? "gradient" : bg.colour ? "colour" : "none";
    var set = function (fn, quiet) { apply(function (d) { d.background = d.background || {}; fn(d.background); }, quiet); };
    var seg = h("div", "dz-seg");
    [["none", "Scènes van de TV"], ["colour", "Kleur"], ["gradient", "Verloop"], ["photo", "Foto"], ["video", "Video"]].forEach(function (o) {
      seg.appendChild(h("button", kind === o[0] ? "on" : "", { type: "button", text: o[1], onclick: function () {
        apply(function (d) {
          if (o[0] === "none") { delete d.background; return; }
          if (o[0] === "colour") d.background = { colour: (d.background && d.background.colour) || "#16202e" };
          else if (o[0] === "gradient") d.background = { colour: (d.background && d.background.colour) || "#16202e", colour2: (d.background && d.background.colour2) || "#2b3a55", angle: (d.background && d.background.angle) || 160 };
          else if (o[0] === "photo") d.background = { image: (d.background && d.background.image) || backgrounds()[0].image };
          else {
            var loops = gate() ? gate().loops() : [], l = loops[0] || { video: "backgrounds/loop-rain.mp4", image: "backgrounds/loop-rain.jpg" };
            d.background = { image: l.image, video: l.video };
          }
        });
      } }));
    });
    pane.appendChild(seg);
    if (kind === "none") pane.appendChild(h("p", "dz-hint", { text: "De TV wisselt zelf tussen zijn eigen scènes (nacht, mist, gouden uur, dageraad, water)." }));
    if (kind === "colour" || kind === "gradient") {
      pane.appendChild(colourRow(bg, "colour", "Kleur", function (v, quiet) { set(function (b) { b.colour = v || "#000000"; }, quiet); }));
      if (kind === "gradient") {
        pane.appendChild(colourRow(bg, "colour2", "Tweede kleur", function (v, quiet) { set(function (b) { b.colour2 = v || "#000000"; }, quiet); }));
        var ang = h("input", null, { type: "range", min: 0, max: 360, step: 5, value: bg.angle === undefined ? 160 : bg.angle }), angOut = h("output", null, { text: (bg.angle === undefined ? 160 : bg.angle) + "°" });
        ang.addEventListener("input", function () { angOut.textContent = ang.value + "°"; set(function (b) { b.angle = Number(ang.value); }, true); });
        ang.addEventListener("change", function () { set(function (b) { b.angle = Number(ang.value); }); });
        pane.appendChild(h("div", "dz-colour", null, [h("span", "dz-label", { text: "Richting" }), ang, angOut]));
        var rad = h("input", null, { type: "checkbox" });
        rad.checked = bg.radial === true;
        rad.addEventListener("change", function () { set(function (b) { b.radial = rad.checked; }); });
        pane.appendChild(h("label", "dz-check", null, [rad, h("span", null, { text: "Rond (in plaats van schuin)" })]));
      }
    }
    if (kind === "photo" || kind === "video") {
      var thumbs = h("div", "dz-thumbs");
      if (kind === "photo") {
        backgrounds().forEach(function (b) {
          thumbs.appendChild(h("button", "dz-thumb" + (bg.image === b.image ? " on" : ""), { type: "button", title: b.name, onclick: function () { set(function (x) { x.image = b.image; delete x.video; }); } },
            [h("img", null, { src: "../tv-home/web/" + b.image, alt: b.name, loading: "lazy" }), h("span", null, { text: b.name })]));
        });
      } else {
        (gate() ? gate().loops() : []).forEach(function (l) {
          thumbs.appendChild(h("button", "dz-thumb" + (bg.video === l.video ? " on" : ""), { type: "button", title: l.name, onclick: function () { set(function (x) { x.image = l.image; x.video = l.video; }); } },
            [h("img", null, { src: "../tv-home/web/" + l.image, alt: l.name, loading: "lazy" }), h("span", null, { text: l.name })]));
        });
      }
      pane.appendChild(thumbs);
      var rng = function (key, label, lo, hi, step) {
        var inp = h("input", null, { type: "range", min: lo, max: hi, step: step, value: bg[key] === undefined ? (key === "zoom" ? 1 : 0) : bg[key] });
        var out = h("output", null, { text: bg[key] === undefined ? "standaard" : String(bg[key]) });
        inp.addEventListener("input", function () { out.textContent = inp.value; set(function (b) { b[key] = Number(inp.value); }, true); });
        inp.addEventListener("change", function () { set(function (b) { b[key] = Number(inp.value); }); });
        return h("div", "dz-colour", null, [h("span", "dz-label", { text: label }), inp, out]);
      };
      pane.appendChild(rng("darken", "Donkerder", 0, 0.9, 0.05));
      if (kind === "photo") pane.appendChild(rng("blur", "Vervagen", 0, 16, 1));
      pane.appendChild(rng("zoom", "Inzoomen", 1, 4, 0.05), rng("x", "Horizontaal (%)", 0, 100, 1), rng("y", "Verticaal (%)", 0, 100, 1));
      pane.appendChild(field("Donkere rand", select([["", "(standaard)"]].concat(["top", "bottom", "left", "right", "even"].map(function (v) { return [v, { top: "Boven", bottom: "Onder", left: "Links", right: "Rechts", even: "Gelijkmatig" }[v]]; })), bg.scrim || "", function (v) { set(function (b) { if (v) b.scrim = v; else delete b.scrim; }); })));
      if (/^backgrounds\/(scene-(night|golden|fog|dawn)|loop-clouds)\.jpg$/.test(bg.image || "")) {
        var dp = h("input", null, { type: "checkbox" });
        dp.checked = bg.depth !== false;
        dp.addEventListener("change", function () { set(function (b) { b.depth = dp.checked; }); });
        pane.appendChild(h("label", "dz-check", null, [dp, h("span", null, { text: "Heuvels voor de widgets (diepte)" })]));
      }
      pane.appendChild(h("p", "dz-hint", { text: "Een video-achtergrond is zwaar voor een TV. Lukt het niet, dan toont de TV de foto." }));
    }
  }
  function paneLook(pane) {
    var look = (S.design && S.design.look) || {};
    var set = function (k, v, quiet) { apply(function (d) { d.look = d.look || {}; if (v) d.look[k] = v; else delete d.look[k]; if (!Object.keys(d.look).length) delete d.look; }, quiet); };
    pane.appendChild(h("p", "dz-hint", { text: "De kleuren van alle widgets tegelijk. Laat een kleur op standaard staan als je die niet wilt aanpassen." }));
    var themes = h("div", "dz-chips");
    [["Licht", { ink: "#1d1b18", sub: "#5b564e", accent: "#d9772b" }], ["Donker", { ink: "#f4f1ea", sub: "#b9b3a8", accent: "#ffb454" }], ["Koel", { ink: "#eef3f8", sub: "#a9b8c8", accent: "#7cc4ff" }], ["Warm", { ink: "#fbf3e6", sub: "#cdb99a", accent: "#f08a4b" }]].forEach(function (t) {
      themes.appendChild(h("button", "dz-chip", { type: "button", text: t[0], onclick: function () { apply(function (d) { d.look = Object.assign({}, d.look, t[1]); }); } }));
    });
    pane.appendChild(themes);
    ["ink", "sub", "accent", "panel", "rim", "solid", "paper", "focus"].forEach(function (k) {
      pane.appendChild(colourRow(look, k, INFO.lookNames[k], function (v, quiet) { set(k, v, quiet); }));
    });
    var g = gate(), icons = g ? g.wstyle().icons : ["line"];
    pane.appendChild(field("Pictogrammen", select([["", "(standaard)"]].concat(icons.map(function (v) { return [v, INFO.styleValues.icons[v] || v]; })), look.icons || "", function (v) { set("icons", v, false); })));
    var nr = h("input", null, { type: "checkbox" });
    nr.checked = look.night_red === true;
    nr.addEventListener("change", function () { set("night_red", nr.checked, false); });
    pane.appendChild(h("label", "dz-check", null, [nr, h("span", null, { text: "Rood licht 's nachts" })]));
  }
  function paneDesigns(pane) {
    pane.appendChild(h("h4", null, { text: "Mijn ontwerpen" }));
    if (!S.designs.length) pane.appendChild(h("p", "dz-hint", { text: "Nog niets opgeslagen. Kies hieronder een beginpunt en sla het op." }));
    S.designs.forEach(function (d) {
      pane.appendChild(h("div", "dz-row" + (d.id === S.id ? " on" : ""), null, [
        h("button", "dz-rowmain", { type: "button", onclick: function () { open(d.id); } }, [h("span", null, { text: d.title }), h("small", null, { text: "gewijzigd " + when(d.updated_at) })]),
        h("button", "dz-mini danger", { type: "button", title: "Verwijderen", text: "Weg", onclick: function () { remove(d); } })
      ]));
    });
    pane.appendChild(h("h4", null, { text: "Nieuw ontwerp" }));
    var tpl = h("div", "dz-chips");
    TEMPLATES.forEach(function (t) {
      tpl.appendChild(h("button", "dz-chip", { type: "button", text: t.name, onclick: function () { fresh(t); } }));
    });
    pane.appendChild(tpl);
    pane.appendChild(h("p", "dz-hint", { text: "Een nieuw ontwerp begint met een voorbeeld. Pas het aan en sla het op." }));
  }

  // ---------- the top bar, the notes and the speed meter ----------
  function renderTop() {
    if (!S.titleEl) return;
    if (document.activeElement !== S.titleEl) S.titleEl.value = S.title;
    S.stateEl.textContent = S.dirty ? "Niet opgeslagen" : S.id ? "Opgeslagen" : "Nieuw ontwerp";
    S.stateEl.className = "dz-state" + (S.dirty ? " dirty" : "");
    S.undoBtn.disabled = !S.undo.length;
    S.redoBtn.disabled = !S.redo.length;
    S.saveBtn.textContent = S.id ? "Opslaan" : "Opslaan als nieuw";
    var cur = S.tvSel.value;
    clear(S.tvSel);
    S.tvSel.appendChild(h("option", null, { value: "", text: S.tvs.length ? "Kies een TV…" : "Geen TV gekoppeld" }));
    S.tvs.forEach(function (t) { S.tvSel.appendChild(h("option", null, { value: t.id, text: t.name })); });
    if (cur && S.tvs.some(function (t) { return t.id === cur; })) S.tvSel.value = cur;
    else if (S.tvs.length === 1) S.tvSel.value = S.tvs[0].id;
    S.sendBtn.disabled = !S.tvs.length;
  }
  function renderNotes() {
    var el = S.notesEl;
    clear(el);
    var notes = S.notes.map(function (n) { return NOTE_NL[n] || n; });
    if (S.bgMissing) notes.push("Een achtergrondfoto is niet gevonden.");
    if (S.videoNote) notes.push(S.videoNote);
    var g = gate(), limit = g && g.limits ? g.limits.cost : 100;
    if (S.cost) {
      var total = S.cost.reduce(function (n, i) { return n + i[1]; }, 0), cls = total <= 45 ? "ok" : total <= 70 ? "mid" : "bad";
      var bar = h("div", "dz-speed " + cls, null, [h("div", "dz-speed-fill", { style: "width:" + Math.min(100, total) + "%" })]);
      var det = h("details", null, null, [h("summary", null, { text: "Snelheid op de TV: " + total + " van " + limit + (total <= 45 ? " (vlot)" : total <= 70 ? " (prima)" : " (zwaar)") })]);
      S.cost.slice().sort(function (a, b) { return b[1] - a[1]; }).forEach(function (i) {
        det.appendChild(h("div", "dz-cost", null, [h("span", null, { text: COST_NL[i[2]] || String(i[0]).replace(/\s*\(\d+\)$/, "") }), h("b", null, { text: String(i[1]) })]));
      });
      el.appendChild(h("div", "dz-speedbox", null, [bar, det]));
    }
    if (notes.length) {
      var ul = h("ul", "dz-notes");
      notes.forEach(function (n) { ul.appendChild(h("li", null, { text: n })); });
      el.appendChild(ul);
    }
  }

  // ---------- saving, opening, sending ----------
  function reloadList() {
    return API.designs().then(function (r) { S.designs = r.designs || []; }).catch(function () {});
  }
  function reloadTvs() {
    return API.tvs().then(function (r) { S.tvs = r.tvs || []; }).catch(function () {});
  }
  function reloadTown() {
    return API.home().then(function (r) {
      var town = "";
      try { var home = r.home ? JSON.parse(r.home) : null; town = home && home.town && home.town.name ? String(home.town.name) : ""; } catch (e) { town = ""; }
      S.town = town;
      demoData();
    }).catch(function () { S.town = ""; });
  }
  function save(asNew) {
    if (!S.design) return Promise.resolve();
    var body = JSON.stringify(S.design), title = (S.title || "Mijn ontwerp").trim() || "Mijn ontwerp";
    S.saveBtn.disabled = true;
    var p = S.id && !asNew ? API.updateDesign(S.id, title, body) : API.createDesign(title, body);
    return p.then(function (r) {
      S.id = r.design.id;
      S.title = r.design.title;
      S.dirty = false;
      return reloadList();
    }).then(function () {
      renderTop();
      if (S.tab === "designs") renderLeft();
      toast("Ontwerp opgeslagen.");
    }).catch(function (e) { toast(e.message || "Opslaan is niet gelukt.", "err"); throw e; })
      .then(function () { S.saveBtn.disabled = false; }, function (e) { S.saveBtn.disabled = false; throw e; });
  }
  function open(id) {
    if (S.dirty && !window.confirm("Dit ontwerp is niet opgeslagen. Toch een ander ontwerp openen?")) return;
    API.design(id).then(function (r) {
      var d = null;
      try { d = JSON.parse(r.design); } catch (e) { d = null; }
      if (!d) { toast("Dit ontwerp kon niet worden gelezen.", "err"); return; }
      S.id = r.id;
      S.title = r.title;
      S.dirty = false;
      setDesign(d);
      if (S.tab === "designs") renderLeft();
      toast("Ontwerp geopend.");
    }).catch(function (e) { toast(e.message, "err"); });
  }
  function remove(d) {
    if (!window.confirm("Ontwerp \"" + d.title + "\" verwijderen?")) return;
    API.deleteDesign(d.id).then(function () {
      if (S.id === d.id) { S.id = null; S.title = "Mijn ontwerp"; S.dirty = true; }
      return reloadList();
    }).then(function () { renderTop(); renderLeft(); toast("Ontwerp verwijderd."); }).catch(function (e) { toast(e.message, "err"); });
  }
  function fresh(t) {
    if (S.dirty && !window.confirm("Dit ontwerp is niet opgeslagen. Toch opnieuw beginnen?")) return;
    S.id = null;
    S.title = t ? t.name : "Mijn ontwerp";
    S.dirty = true;
    setDesign(t ? t.make() : { v: 1, objects: [] });
    if (S.tab === "designs") renderLeft();
  }
  function send() {
    var tvId = S.tvSel.value;
    if (!tvId) { toast("Kies eerst een TV.", "err"); return; }
    var tv = S.tvs.filter(function (t) { return t.id === tvId; })[0];
    S.sendBtn.disabled = true;
    var go = S.dirty || !S.id ? save() : Promise.resolve();
    go.then(function () { return API.send(tvId, S.id); }).then(function (r) {
      S.sendBtn.disabled = false;
      renderTop();
      toast("Verzonden naar " + (tv ? tv.name : "de TV") + ". De TV haalt het op zodra hij wakker wordt of als je daar op \u201cNieuw ontwerp ophalen\u201d drukt.");
      S.lastSend = r.send;
      renderNotes();
    }).catch(function (e) { S.sendBtn.disabled = false; toast(e.message, "err"); });
  }

  // The design as a file for the phone: the TV's own page (http://<tv-ip>:5400/send, "Send a design") takes
  // such a file straight from the phone, with no account and no computer in between. The household's details
  // are never in it: they go to a linked TV on their own (docs/CLOUD.md, GET /v1/tv/home).
  function fileName() {
    return ((S.title || "ontwerp").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)) || "ontwerp";
  }
  function download() {
    if (!S.design) return;
    var name = fileName();
    var url = URL.createObjectURL(new Blob([JSON.stringify({ design: S.design })], { type: "application/json" }));
    var a = document.createElement("a");
    a.href = url;
    a.download = name + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    toast("Gedownload als " + name + ".json. Open op je telefoon de pagina van je tv en kies dit bestand bij \u201cStuur een ontwerp\u201d.");
  }
  // for the tests: what Download would put in the file
  function downloadFile() { return S && S.design ? { name: fileName() + ".json", text: JSON.stringify({ design: S.design }) } : null; }

  // ---------- building the designer's own page ----------
  function build() {
    S.titleEl = h("input", "dz-title", { type: "text", maxlength: 60, value: S.title, "aria-label": "Naam van het ontwerp", oninput: function () { S.title = S.titleEl.value; S.dirty = true; S.stateEl.textContent = "Niet opgeslagen"; S.stateEl.className = "dz-state dirty"; } });
    S.stateEl = h("span", "dz-state");
    S.undoBtn = button("Ongedaan maken", "undo", { title: "Ctrl+Z" });
    S.redoBtn = button("Opnieuw", "redo", { title: "Ctrl+Y" });
    S.saveBtn = button("Opslaan", "save", null, "primary");
    S.tvSel = h("select", "dz-tvsel", { "aria-label": "TV" });
    S.sendBtn = button("Stuur naar TV", "send", null, "accent");
    var top = h("div", "dz-top", null, [S.titleEl, S.stateEl, h("span", "dz-grow"), S.undoBtn, S.redoBtn, S.saveBtn, S.tvSel, S.sendBtn,
      button("Download", "download", { title: "Bewaar het ontwerp als bestand voor de pagina van je tv" }),
      button("Afstandsbediening testen", "remote")]);
    top.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-act]") : null;
      if (!b) return;
      var act = b.getAttribute("data-act");
      if (act === "undo") undo();
      else if (act === "redo") redo();
      else if (act === "save") save(false).catch(function () {});
      else if (act === "send") send();
      else if (act === "download") download();
      else if (act === "remote") setRemote(!S.remote);
    });
    S.left = h("aside", "dz-left");
    S.right = h("aside", "dz-right");
    S.overlay = h("div", "dz-overlay");
    S.overlay.addEventListener("pointerdown", onDown);
    S.overlay.addEventListener("pointermove", onMove);
    S.overlay.addEventListener("pointerup", onUp);
    S.overlay.addEventListener("pointercancel", onUp);
    S.frame = h("iframe", "dz-frame", { src: "../tv-home/web/index.html?mock=1&designer=1", title: "Voorbeeld van de TV", loading: "eager" });
    S.veil = h("div", "dz-veil", null, [h("span", null, { text: "Voorbeeld laden…" })]);
    S.screen = h("div", "dz-screen", null, [S.frame, S.overlay, S.veil]);
    S.fit = h("div", "dz-fit", null, [S.screen]);
    S.stage = h("section", "dz-stage", null, [S.fit]);
    S.remoteBar = h("div", "dz-remotebar", { hidden: true }, [h("span", null, { text: "Gebruik de pijltjestoetsen en Enter zoals op de afstandsbediening. Klik in het voorbeeld om het te bedienen." }),
      h("button", "dz-mini", { type: "button", text: "Klaar", onclick: function () { setRemote(false); } })]);
    S.notesEl = h("div", "dz-notesbox");
    root.appendChild(top);
    root.appendChild(h("div", "dz-main", null, [S.left, h("div", "dz-center", null, [S.stage, S.remoteBar, S.notesEl]), S.right]));
    root.appendChild(h("datalist", null, { id: "dz-zones" }, INFO.zones.map(function (z) { return h("option", null, { value: z }); })));
    renderLeft();
    renderTop();
  }
  function onKey(e) {
    if (!S || !root || !root.isConnected) return;
    var tag = (e.target && e.target.tagName) || "", typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable);
    var inFrame = e.target === S.frame;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !typing) { e.preventDefault(); redo(); return; }
    if (typing || inFrame || S.remote) return;
    if (e.key === "Escape") { pick(null); return; }
    if (!S.sel) return;
    var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d) { e.preventDefault(); nudge(d[0], d[1]); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeWidget(S.sel); }
  }

  function mount(el) {
    unmount();
    root = el;
    S = { designs: [], id: null, title: "Mijn ontwerp", design: null, sel: null, undo: [], redo: [], dirty: false, ready: false, win: null, tvs: [], notes: [], cost: null,
      tab: "widgets", remote: false, seq: 0, scale: 1, filter: "", bgMissing: false, videoNote: "", town: "" };
    clear(root);
    root.classList.add("designer");
    build();
    keyHandler = onKey;
    msgHandler = onMsg;
    resizeHandler = fit;
    document.addEventListener("keydown", keyHandler);
    window.addEventListener("message", msgHandler);
    window.addEventListener("resize", resizeHandler);
    fit();
    setDesign(TEMPLATES[0].make());
    Promise.all([reloadList(), reloadTvs(), reloadTown()]).then(function () {
      if (!root || !root.isConnected) return;
      renderTop();
      renderLeft();
      // open the design the account used last
      if (S.designs.length && !S.dirty) open(S.designs[0].id);
    });
  }
  function unmount() {
    if (keyHandler) document.removeEventListener("keydown", keyHandler);
    if (msgHandler) window.removeEventListener("message", msgHandler);
    if (resizeHandler) window.removeEventListener("resize", resizeHandler);
    keyHandler = msgHandler = resizeHandler = null;
    var m = document.querySelector(".dz-modal");
    if (m) m.remove();
    root = null;
    S = null;
  }
  // asked by the app when the TV list changed (a TV linked, removed or renamed)
  function tvsChanged() { if (S) reloadTvs().then(function () { if (S) renderTop(); }); }

  // what is on screen now, for the tests (a copy; nothing here changes the design)
  function state() {
    if (!S) return null;
    return { id: S.id, title: S.title, dirty: S.dirty, sel: S.sel, ready: S.ready, notes: S.notes.slice(), bgMissing: S.bgMissing,
      background: clone(S.design.background || null), look: clone(S.design.look || null),
      widgets: widgets().map(function (w) { return { id: w.id, kind: w.kind, x: w.x, y: w.y, w: w.w, h: w.h, size: w.size, opts: clone(w.opts || {}), style: clone(w.style || {}) }; }) };
  }

  window.CouchDesigner = { mount: mount, unmount: unmount, tvsChanged: tvsChanged, toast: toast, state: state, downloadFile: downloadFile };
})();
