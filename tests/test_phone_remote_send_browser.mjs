// The phone's own pages of the Couch TV home app, in a real browser, against the real TV home
// (tv-home/web, ?mock=1) standing in for the TV, and a small server that answers like PhoneServer.kt:
//  1. The remote (on-tv/web/remote.html): it pairs with the code from the TV, a tap sends the key at once,
//     a held key is sent as held, the volume goes again and again while it is kept down, the apps are
//     shown with their icons and a search, and a tap opens one.
//  2. Sending a design (on-tv/web/send.html): a design file from the site app's Download goes straight to
//     the TV (tv.phoneDesign), which then asks "Use this design?"; the answers for a file that is not a
//     design, a file that is too big and a TV with no home open are shown as they are meant to.
//  3. The language of the phone: the remote and the send page follow ?lang=, and say the same in Dutch.
//  4. Home settings (on-tv/web/setup.html) leads to the remote and to the send page on this same TV.
// Needs Playwright (Chromium). Without it the test says so and passes:
//   COUCHTV_PLAYWRIGHT=<a folder whose node_modules has playwright> node tests/test_phone_remote_send_browser.mjs
// SHOTS=<folder> saves pictures.
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let chromium;
try { chromium = createRequire(path.join(process.env.COUCHTV_PLAYWRIGHT || process.cwd(), "package.json"))("playwright").chromium; }
catch (e) { console.log("SKIP: Playwright is not installed (set COUCHTV_PLAYWRIGHT to a folder that has it)"); process.exit(0); }
const SHOTS = process.env.SHOTS || "";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const TOKEN = "t0k3n", PIN = "482913";
const got = { keys: [], volume: [], launch: [], design: [], all: [] };
// what PhoneServer.kt answers (GET /api/settings of the launcher: mode "launcher", the TV's language)
const HS = { mode: "launcher", auth: "pin", lang: "en", settings: { lang: "en" }, phones: 1, port: 5400 };
let TV = null, TV_HOME_OPEN = true, DESIGN_STATUS = 200, DESIGN_ERROR = "";
const ICON = fs.readFileSync(path.join(ROOT, "remote/public/icons/icon-192.png"));
const APPS = [{ label: "Netflix", package: "com.netflix.ninja" }, { label: "YouTube", package: "com.google.android.youtube.tv" },
  { label: "Spotify", package: "com.spotify.tv.android" }, { label: "Ziggo GO", package: "com.ziggo.ziggogo" },
  { label: "NPO Start", package: "nl.uitzending.npostart" }, { label: "Videoland", package: "com.videoland.android" },
  { label: "Disney+", package: "com.disney.disneyplus" }, { label: "Prime Video", package: "com.amazon.amazonvideo.livingroom" },
  { label: "Apple TV", package: "com.apple.atve.androidtv.appletv" }, { label: "Plex", package: "com.plexapp.android" }];
const send = (res, code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const raw = Buffer.concat(chunks).toString(), body = () => { try { return JSON.parse(raw || "{}"); } catch (e) { return {}; } };
    got.all.push(req.method + " " + u.pathname + " " + raw.slice(0, 300));
    const authed = (req.headers.authorization || "") === "Bearer " + TOKEN;
    if (u.pathname === "/remote" || u.pathname === "/send" || u.pathname === "/setup") {
      res.writeHead(200, { "content-type": "text/html" }); res.end(fs.readFileSync(path.join(ROOT, "on-tv/web", u.pathname.slice(1) + ".html"))); return;
    }
    if (u.pathname.startsWith("/ontv/")) { res.writeHead(200, { "content-type": "text/javascript" }); res.end(fs.readFileSync(path.join(ROOT, "on-tv/web", path.basename(u.pathname)))); return; }
    // (the TV's page is loaded under /tv-home/web/ here, as in the other phone tests)
    if (u.pathname.startsWith("/tv-home/web/")) {
      const f = path.join(ROOT, "tv-home/web", path.normalize(u.pathname.slice("/tv-home/web/".length)).replace(/^(\.\.[/\\])+/, ""));
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res); return;
    }
    if (u.pathname.startsWith("/tv/")) {
      const f = path.join(ROOT, "tv-home/web", path.normalize(u.pathname.slice(4)).replace(/^(\.\.[/\\])+/, ""));
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res); return;
    }
    if (u.pathname === "/api/health") return send(res, 200, { ok: true, mode: "launcher", auth: "pin" });
    if (u.pathname === "/api/pair") { const b = body(); return b.pin === PIN ? send(res, 200, { ok: true, token: TOKEN }) : send(res, 401, { ok: false, error: "That code is not right." }); }
    if (u.pathname.startsWith("/api/")) {
      if (!authed) return send(res, 401, { ok: false, error: "pair this phone first" });
      const route = req.method + " " + u.pathname;
      if (route === "GET /api/settings") return send(res, 200, Object.assign({ ok: true }, HS));
      if (route === "GET /api/apps") return send(res, 200, { ok: true, apps: APPS });
      if (route === "POST /api/key") { got.keys.push(body()); return send(res, 200, { ok: true }); }
      if (route === "POST /api/volume") { got.volume.push(body().action); return send(res, 200, { ok: true }); }
      if (route === "POST /api/launch") { const b = body(); got.launch.push(b.app || b.package); return send(res, 200, { ok: true }); }
      if (route === "POST /api/design") {
        const text = String(body().text || "");
        got.design.push(text);
        if (DESIGN_STATUS !== 200) return send(res, DESIGN_STATUS, { ok: false, error: DESIGN_ERROR || "no" });
        // what PhoneServer.kt does: hand the text to the TV's page (tv.phoneDesign) and answer with what it says
        const r = await TV.evaluate((t) => window.tv.phoneDesign(t), text);
        return r && r.ok ? send(res, 200, { ok: true }) : send(res, 400, { ok: false, error: (r && r.error) || "no" });
      }
      if (u.pathname.startsWith("/api/appicon/")) { res.writeHead(200, { "content-type": "image/png" }); res.end(ICON); return; }
      return send(res, 404, { ok: false, error: "no such endpoint: " + route });
    }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = "http://127.0.0.1:" + server.address().port;
const HOME = ORIGIN + "/tv-home/web/index.html";

console.log("Running the phone's remote and send pages in a browser...");
const browser = await chromium.launch();
const rect = (c, r, w, h) => ({ x: 80 + c * 100, y: 60 + r * 100, w: w * 100 - 40, h: h * 100 - 40 });
const design = { v: 1, background: { colour: "#26303f" }, look: { accent: "#ffb454" },
  objects: [["clock", 0, 0, 8, 4], ["weather", 8, 0, 8, 4], ["dock", 0, 8, 12, 2]].map((x, i) => Object.assign({ id: "w" + i, type: "widget", kind: x[0] }, rect(x[1], x[2], x[3], x[4]))) };

async function tvPage() {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.errors = []; page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.goto(HOME + "?mock=1&reset=1");
  await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); localStorage.setItem("couchtv.design.setupcard", "seen"); }, design);
  await page.goto(HOME + "?mock=1&ontv=1&design=local");
  // the TV's page asks the launcher for its own files (design-code.js config.json is served by the phone server's /tv/ path here)
  await page.waitForFunction(() => window.tv && window.tv.phoneDesign && window.tv.atHomeRead && window.CouchDesignCode && window.CouchDesignCode.fromPhone);
  await page.waitForTimeout(800);
  return page;
}
// the page's message line: wait for these exact words (the line can already hold the message before)
const said = async (page, text) => {
  try { await page.waitForFunction((t) => document.getElementById("msg").textContent === t, text, { timeout: 10000 }); }
  catch (e) {
    const st = await page.evaluate(() => ({ msg: document.getElementById("msg").textContent, cls: document.getElementById("msg").className, files: document.getElementById("file").files.length,
      size: (document.getElementById("file").files[0] || {}).size, send: document.getElementById("send").disabled, chosen: document.getElementById("chosen").textContent, lang: document.documentElement.lang }));
    throw new Error("the page says " + JSON.stringify(st) + ", not " + JSON.stringify(text));
  }
};
async function phone(page, hash, waitFor) {
  page.errors = []; page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.goto(ORIGIN + hash);
  await page.waitForFunction(waitFor, null, { timeout: 15000 });
  await page.waitForTimeout(300);
  return page;
}

// the design files the steps pick (always a new path; all are removed at the end)
const tmpFile = (i) => path.join(ROOT, "tests", "tmp-phone-design-" + i + ".json");
for (let i = 1; i <= 6; i++) { try { fs.unlinkSync(tmpFile(i)); } catch (e) { /* not there */ } }

TV = await tvPage();

// ---- 1. the remote ----
let ph = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await phone(ph, "/remote#pin=" + PIN, () => document.querySelectorAll("#apps .app").length > 0);
{
  const v = await ph.evaluate(() => ({
    title: document.querySelector("h1").textContent, tabs: [...document.querySelectorAll(".tabs a")].map((a) => a.getAttribute("href") + "|" + a.textContent + (a.getAttribute("aria-current") ? "|on" : "")),
    keys: [...document.querySelectorAll("[data-key]")].map((b) => b.getAttribute("data-key")), vols: [...document.querySelectorAll("[data-vol]")].map((b) => b.getAttribute("data-vol")),
    apps: [...document.querySelectorAll("#apps .app .n")].map((s) => s.textContent), icons: [...document.querySelectorAll("#apps .app .ic img")].filter((i) => !i.hidden && i.complete && i.naturalWidth > 0).length,
    search: !document.getElementById("find").hidden, msg: document.getElementById("msg").textContent,
    wide: document.documentElement.scrollWidth - window.innerWidth, scale: window.visualViewport ? window.visualViewport.scale : 1 }));
  ok(v.title === "Remote" && v.tabs.join(",") === "/setup|Home settings,/send|Send a design", "the remote opens, with a link to the TV's other two pages: " + v.tabs.join(", "));
  ok(v.wide <= 0 && v.scale === 1, "nothing sticks out on a phone screen (wider by " + v.wide + " px, zoom " + v.scale + ")");
  ok(v.keys.join(",") === "up,left,ok,right,down,back,home,menu,prev,play,pause,next", "every key of the TV is on it: " + v.keys.join(","));
  ok(v.vols.join(",") === "up,mute,down", "and the volume: " + v.vols.join(","));
  ok(v.apps.length === APPS.length && v.apps[0] === "Apple TV" && v.apps[1] === "Disney+", "the TV's apps, in the order of their names: " + v.apps.join(", "));
  ok(v.icons === APPS.length, "each app shows the icon the TV gave (" + v.icons + " pictures)");
  ok(v.search && !v.msg, "with a search box, and nothing wrong to say");
  if (SHOTS) await ph.screenshot({ path: path.join(SHOTS, "phone-remote.png") });

  // a tap sends the key at once; no key was sent by just opening the page
  ok(got.keys.length === 0 && got.volume.length === 0 && got.launch.length === 0, "nothing is sent by opening the page");
  const tap = async (sel) => { const b = await ph.locator(sel).boundingBox(); await ph.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await ph.mouse.down(); await ph.waitForTimeout(60); await ph.mouse.up(); await ph.waitForTimeout(250); };
  await tap('[data-key="right"]');
  ok(got.keys.length === 1 && got.keys[0].key === "right" && got.keys[0].hold === false, "a tap sends one press: " + JSON.stringify(got.keys));
  await tap('[data-key="ok"]');
  ok(got.keys.length === 2 && got.keys[1].key === "ok" && got.keys[1].hold === false, "OK too: " + JSON.stringify(got.keys[1]));
  // kept down: held
  const b = await ph.locator('[data-key="ok"]').boundingBox();
  await ph.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await ph.mouse.down(); await ph.waitForTimeout(800); await ph.mouse.up(); await ph.waitForTimeout(250);
  ok(got.keys.length === 3 && got.keys[2].key === "ok" && got.keys[2].hold === true, "kept down it is a held key, and only one is sent: " + JSON.stringify(got.keys.slice(2)));
  // the volume: once per tap; again and again while it is kept down
  await tap('[data-vol="up"]');
  ok(got.volume.join(",") === "up", "the volume goes once per tap");
  const vb = await ph.locator('[data-vol="down"]').boundingBox();
  await ph.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2); await ph.mouse.down(); await ph.waitForTimeout(1200); await ph.mouse.up(); await ph.waitForTimeout(100);
  const downs = got.volume.filter((a) => a === "down").length;
  ok(downs >= 3 && downs <= 5, "kept down it goes again and again (" + downs + " times in 1.2 s)");
  const before = got.volume.length;
  await ph.waitForTimeout(600);
  ok(got.volume.length === before, "and stops when it is let go");
  // the apps: a tap opens one; the search finds it
  await ph.fill("#find", "net");
  const shown = await ph.evaluate(() => [...document.querySelectorAll("#apps .app .n")].map((s) => s.textContent));
  ok(shown.join(",") === "Netflix", "search finds the app by name: " + shown.join(","));
  await ph.locator("#apps .app").first().click();
  await ph.waitForTimeout(300);
  ok(got.launch.join(",") === "com.netflix.ninja", "a tap opens it on the TV: " + got.launch.join(","));
  await ph.fill("#find", "npo");
  ok((await ph.evaluate(() => [...document.querySelectorAll("#apps .app .n")].map((x) => x.textContent).join(","))) === "NPO Start", "search finds it by part of its name");
  await ph.fill("#find", "zzz");
  ok((await ph.evaluate(() => document.querySelector("#apps").textContent)) === "No apps found.", "a search with no app says so");
  await ph.fill("#find", "");
  ok(await ph.evaluate(() => document.querySelectorAll("#apps .app").length) === APPS.length, "emptying the search shows them all again");
  // a keyboard works too (Enter on a key)
  const beforeKeys = got.keys.length;
  await ph.locator('[data-key="home"]').focus();
  await ph.keyboard.press("Enter");
  await ph.waitForTimeout(250);
  ok(got.keys.length === beforeKeys + 1 && got.keys[got.keys.length - 1].key === "home", "Enter on a key sends it once");
  // the TV's own answer is shown when a key does not work
  await ph.route("**/api/launch", (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ ok: false, error: "That app is not on this TV." }) }));
  await ph.locator("#apps .app").first().click();
  await ph.waitForFunction(() => document.getElementById("msg").textContent === "That app is not on this TV.");
  ok(true, "what the TV says is shown on the phone");
  await ph.unroute("**/api/launch");
  ok(!ph.errors.length, "no page errors on the remote: " + ph.errors.join("; "));
}

// ---- 3. the language of the phone (the remote): it follows the TV's Home settings language ----
{
  HS.settings.lang = "nl";   // the TV's Home settings language
  await phone(ph, "/remote", () => document.querySelectorAll("#apps .app").length > 0);
  await ph.waitForFunction(() => document.documentElement.lang === "nl", null, { timeout: 10000 });
  const nl = await ph.evaluate(() => ({ title: document.querySelector("h1").textContent, tabs: [...document.querySelectorAll(".tabs a")].map((a) => a.textContent),
    back: document.querySelector('[data-key="back"]').textContent, vol: document.querySelector('[data-vol="mute"]').textContent, h2: document.querySelector("h2").textContent,
    up: document.querySelector('[data-key="up"]').getAttribute("aria-label"), find: document.getElementById("find").getAttribute("placeholder"),
    intro: document.querySelector("main > p").textContent,
    html: document.documentElement.lang, dir: document.documentElement.dir,
    wide: document.documentElement.scrollWidth - window.innerWidth, bar: document.querySelector(".tabs").offsetHeight,
    under: (function () { const a = document.querySelector("#apps .app"); a.scrollIntoView({ block: "nearest" }); const r = a.getBoundingClientRect(), t = document.querySelector(".tabs").getBoundingClientRect(); return r.top >= t.bottom - 1; })() }));
  ok(nl.title === "Afstandsbediening" && nl.tabs.join(",") === "Startinstellingen,Stuur een ontwerp", "in Dutch: " + nl.title + " / " + nl.tabs.join(", "));
  ok(nl.wide <= 0 && nl.bar <= 110, "the bar still fits (wider by " + nl.wide + " px, " + nl.bar + " px high)");
  ok(nl.under, "and an app scrolled to the top of the screen is never under the bar");
  ok(nl.back === "Terug" && nl.vol === "Geluid uit" && nl.h2 === "Apps" && nl.up === "Omhoog" && nl.find === "Zoeken" && nl.html === "nl" && nl.dir === "ltr", "the keys and their names too: " + nl.back + ", " + nl.vol + ", " + nl.up);
  ok(nl.intro === "De pijltjes, OK en terug werken op de startpagina van de tv. In een andere app doen ze niets: druk op Home om terug te komen. Het volume en de afspeeltoetsen werken overal.",
    "and the whole line above the keys, translated once: " + nl.intro);
  if (SHOTS) await ph.screenshot({ path: path.join(SHOTS, "phone-remote-nl.png") });
  // the page keeps it for the next visit
  ok(await ph.evaluate(() => localStorage.getItem("couchtv.phone.lang")) === "nl", "and keeps the language for the next visit");
  // a message the code writes later is in that language too
  await ph.route("**/api/launch", (r) => r.abort());
  await ph.locator("#apps .app").first().click();
  await ph.waitForFunction(() => /bereikt de tv niet/.test(document.getElementById("msg").textContent), null, { timeout: 8000 });
  ok(true, "a message written later is Dutch as well: " + await ph.textContent("#msg"));
  await ph.unroute("**/api/launch");
  // the TV's language changes: the page starts again in the new one
  HS.settings.lang = "ar";
  await ph.goto(ORIGIN + "/remote");
  await ph.waitForFunction(() => document.documentElement.lang === "ar" && document.querySelectorAll("#apps .app").length > 0, null, { timeout: 15000 });
  const ar = await ph.evaluate(() => { const at = (k) => { const r = document.querySelector('[data-key="' + k + '"]').getBoundingClientRect(); return { x: r.x, y: r.y }; };
    return { title: document.querySelector("h1").textContent, dir: document.documentElement.dir, html: document.documentElement.lang, pad: getComputedStyle(document.querySelector(".pad")).direction,
      left: at("left").x, right: at("right").x, prev: at("prev").x, next: at("next").x, up: at("up").y, down: at("down").y, wide: document.documentElement.scrollWidth - window.innerWidth }; });
  ok(ar.title === "جهاز التحكم عن بُعد" && ar.dir === "rtl" && ar.html === "ar", "in Arabic, right to left: " + ar.title);
  ok(ar.pad === "ltr" && ar.left < ar.right && ar.prev < ar.next && ar.up < ar.down, "but the keys stay where a remote has them: left is left of right, previous left of next, up above down");
  ok(ar.wide <= 0, "and nothing sticks out there either (wider by " + ar.wide + " px)");
  if (SHOTS) await ph.screenshot({ path: path.join(SHOTS, "phone-remote-ar.png") });
  ok(!ph.errors.length, "no page errors: " + ph.errors.join("; "));
}
await ph.close();

// ---- 2. sending a design ----
HS.settings.lang = "en";   // the TV's language is English again
ph = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await phone(ph, "/send#pin=" + PIN, () => document.getElementById("send") && document.getElementById("send").disabled);
{
  const v = await ph.evaluate(() => ({ title: document.querySelector("h1").textContent, disabled: document.getElementById("send").disabled, pick: document.querySelector(".pick").textContent.trim(), send: document.getElementById("send").textContent,
    link: (document.querySelector("main > p a") || {}).href, accept: document.getElementById("file").getAttribute("accept"),
    tabs: [...document.querySelectorAll(".tabs a")].map((a) => a.getAttribute("href") + "|" + a.textContent), wide: document.documentElement.scrollWidth - window.innerWidth }));
  ok(v.title === "Send a design" && v.disabled, "the send page opens with nothing to send yet");
  ok(v.tabs.join(",") === "/setup|Home settings,/remote|Remote" && v.wide <= 0, "with a link to the TV's other two pages, and nothing sticking out: " + v.tabs.join(", "));
  ok(v.pick === "Choose a design file" && v.send === "Send to the TV" && /\/couch-tv\/app\/$/.test(v.link || ""), "choose a file, send it to the TV, and a way to the app where the file comes from");
  ok(v.accept === ".json,application/json", "it takes the design file the app's Download gives (.json)");
  // (every step picks a file of its own: a browser fires no change event when the same path is set again)
  let file = tmpFile(1);
  fs.writeFileSync(file, JSON.stringify({ design: design }));
  await ph.setInputFiles("#file", file);
  await ph.waitForFunction(() => !document.getElementById("send").disabled);
  ok(/^tmp-phone-design-1\.json \(\d+ kB\)$/.test(await ph.textContent("#chosen")), "the chosen file is named: " + await ph.textContent("#chosen"));
  if (SHOTS) await ph.screenshot({ path: path.join(SHOTS, "phone-send.png") });
  await ph.click("#send");
  await said(ph, "Sent. On the TV, pick Use this design, then press OK.");
  ok(true, "sent: the phone says what to do on the TV");
  ok(await ph.evaluate(() => document.getElementById("send").disabled && document.getElementById("file").value === ""), "and the file is cleared, so it cannot be sent twice by accident");
  ok(got.design.length === 1 && JSON.parse(got.design[0]).design.objects.length === 3, "the TV got the design as it was in the file");
  // the TV asks first, and what was answered before does not skip the question
  const asked = await TV.evaluate(() => ({ ok: !!localStorage.getItem("couchtv.design.ok"), no: !!localStorage.getItem("couchtv.design.no"), off: !!localStorage.getItem("couchtv.design.off"),
    kept: !!localStorage.getItem("couchtv.design.fetched") }));
  ok(!asked.ok && !asked.no && !asked.off && asked.kept, "the TV holds the design and has not used it yet: " + JSON.stringify(asked));
  // the TV's home restarts (600 ms) and shows "Use this design?"
  await TV.waitForFunction(() => /Use this design/.test(document.body.innerText), null, { timeout: 20000 });
  const q = await TV.evaluate(() => ({ text: document.body.innerText, ok: !!localStorage.getItem("couchtv.design.ok") }));
  ok(/Use this design/.test(q.text) && /Keep my home/.test(q.text) && !q.ok, "the TV asks: Use this design? / Keep my home");
  if (SHOTS) await TV.screenshot({ path: path.join(SHOTS, "tv-use-this-design.png") });
  // say yes with the remote's keys (the question answers to keys, as on a TV): from Keep my home to Use this design
  await TV.bringToFront();
  await TV.keyboard.press("ArrowDown"); await TV.waitForTimeout(200);
  await TV.keyboard.press("Enter");
  await TV.waitForFunction(() => !!localStorage.getItem("couchtv.design.ok") && !document.querySelector(".cd-ask") && window.CouchDesign && window.CouchDesign.on(), null, { timeout: 20000 });
  const used = await TV.evaluate(() => ({ ok: !!localStorage.getItem("couchtv.design.ok"), on: window.CouchDesign && window.CouchDesign.on(), widgets: [...document.querySelectorAll(".cd-o, .cw-o")].filter((x) => x.querySelector(".cw")).length }));
  ok(used.ok && used.on && used.widgets === 3, "after Yes the design from the phone is on: " + JSON.stringify(used));
  fs.unlinkSync(file);

  // a file that is not a design: the TV's own words
  file = tmpFile(2);
  fs.writeFileSync(file, JSON.stringify({ design: "geen ontwerp" }));
  await ph.setInputFiles("#file", file);
  await ph.waitForFunction(() => !document.getElementById("send").disabled);
  await ph.click("#send");
  await said(ph, "That design could not be read. Check that it is a design from your account.");
  ok(true, "a file that is not a design: the TV's own words");
  ok(await ph.evaluate(() => !document.getElementById("send").disabled), "the file stays chosen, so another try needs no new pick");
  fs.unlinkSync(file);
  // a file that is too big is refused on the phone, nothing is sent
  const before = got.design.length;
  file = tmpFile(3);
  fs.writeFileSync(file, "x".repeat(1400001));
  await ph.setInputFiles("#file", file);
  await said(ph, "That design is too big.");
  ok(got.design.length === before, "a file over 1,400,000 bytes is refused on the phone, nothing is sent");
  fs.unlinkSync(file);
  // the TV answers 413 for a design it will not take
  DESIGN_STATUS = 413;
  file = tmpFile(4);
  fs.writeFileSync(file, JSON.stringify({ design: design }));
  await ph.setInputFiles("#file", file);
  await ph.waitForFunction(() => !document.getElementById("send").disabled);
  await ph.click("#send");
  await said(ph, "That design is too big.");
  ok(true, "413 from the TV: the same words");
  // no home open on the TV
  DESIGN_STATUS = 503; DESIGN_ERROR = "";
  await ph.click("#send");
  await said(ph, "Open the Couch TV home on the TV first, then send the design again.");
  ok(true, "503: no home open on the TV");
  DESIGN_STATUS = 200;
  fs.unlinkSync(file);
  // the phone cannot reach the TV any more
  await ph.route("**/api/design", (r) => r.abort());
  await ph.click("#send");
  await ph.waitForFunction(() => /not reaching the TV/.test(document.getElementById("msg").textContent), null, { timeout: 10000 });
  ok(true, "no connection: " + await ph.textContent("#msg"));
  await ph.unroute("**/api/design");

  // ---- 3. the language of the phone (the send page): it follows the TV's Home settings language ----
  HS.settings.lang = "nl";
  await ph.evaluate(() => localStorage.removeItem("couchtv.phone.lang"));
  await phone(ph, "/send", () => document.getElementById("send") && document.getElementById("send").disabled);
  await ph.waitForFunction(() => document.documentElement.lang === "nl", null, { timeout: 10000 });
  const nl = await ph.evaluate(() => ({ title: document.querySelector("h1").textContent, tabs: [...document.querySelectorAll(".tabs a")].map((a) => a.textContent), pick: document.querySelector(".pick").textContent.trim(), send: document.getElementById("send").textContent, html: document.documentElement.lang,
    wide: document.documentElement.scrollWidth - window.innerWidth, intro: document.querySelector("main > p").textContent }));
  ok(nl.title === "Stuur een ontwerp" && nl.tabs.join(",") === "Startinstellingen,Afstandsbediening" && nl.pick === "Kies een ontwerpbestand" && nl.send === "Stuur naar de tv" && nl.html === "nl" && nl.wide <= 0,
    "in Dutch: " + nl.title + " / " + nl.pick + " / " + nl.send);
  ok(nl.intro === "Kies een ontwerpbestand dat je in de app hebt gedownload. Het gaat rechtstreeks van deze telefoon naar de tv, die daarna vraagt of je het wilt gebruiken.",
    "the line above it is translated once, word for word: " + nl.intro);
  if (SHOTS) await ph.screenshot({ path: path.join(SHOTS, "phone-send-nl.png") });
  // what the TV itself answers, and what this page answers, are in that language
  file = tmpFile(5);
  fs.writeFileSync(file, JSON.stringify({ design: "geen ontwerp" }));
  await ph.setInputFiles("#file", file);
  await ph.waitForFunction(() => !document.getElementById("send").disabled);
  await ph.click("#send");
  await said(ph, "Dat ontwerp kon niet worden gelezen. Controleer of het een ontwerp uit je account is.");
  ok(true, "the TV's own reason, in the phone's language");
  ok(got.design[got.design.length - 1] === JSON.stringify({ design: "geen ontwerp" }), "which is what the TV itself answered (tv.phoneDesign)");
  file = tmpFile(6);
  fs.writeFileSync(file, JSON.stringify({ design: design }));
  await ph.setInputFiles("#file", file);
  await ph.waitForFunction(() => !document.getElementById("send").disabled);
  DESIGN_STATUS = 503; DESIGN_ERROR = "";
  await ph.click("#send");
  await said(ph, "Open eerst de Couch TV-startpagina op de tv en stuur het ontwerp daarna opnieuw.");
  ok(true, "and this page's own reason too, in Dutch");
  DESIGN_STATUS = 200;
  fs.unlinkSync(file);
  ok(!ph.errors.length, "no page errors on the send page: " + ph.errors.join("; "));
  await ph.close();
}

// ---- 4. Home settings leads to the remote and to the send page ----
{
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.errors = []; p.on("pageerror", (e) => p.errors.push(String(e)));
  await p.goto(ORIGIN + "/setup#pin=" + PIN);
  await p.waitForFunction(() => window.couchTv && window.couchTv.paired, null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const links = await p.evaluate(() => ({ remote: document.getElementById("to-remote").getAttribute("href"), send: getComputedStyle(document.getElementById("to-send")).display !== "none" && document.getElementById("to-send").getAttribute("href") }));
  ok(links.remote === "/remote" && links.send === "/send", "on the Couch TV home app, Home settings links to the remote and to Send a design: " + JSON.stringify(links));
  ok(!p.errors.length, "no page errors: " + p.errors.join("; "));
  await p.close();
}

for (let i = 1; i <= 6; i++) { try { fs.unlinkSync(tmpFile(i)); } catch (e) { /* not there */ } }
ok(!TV.errors.length, "no page errors on the TV: " + TV.errors.join("; "));
await browser.close(); server.close();
console.log("phone remote and send: " + n + " checks passed");
