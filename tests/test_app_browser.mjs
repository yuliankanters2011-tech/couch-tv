// This fork's own app (site/app): an account, the designer with the TV's real home page as its live
// preview, the household's details, and the TV's. It runs against the Cloudflare Worker in cloud/
// (the same API the Worker test in cloud/test/api.test.mjs covers) and the site build that GitHub Pages
// serves (scripts/build-site.sh).
//
// Needs Playwright (Chromium) and a running Worker; without either the test says so and passes:
//   COUCHTV_PLAYWRIGHT=<a folder whose node_modules has playwright> [COUCHTV_TEST_API=http://127.0.0.1:8787] node tests/test_app_browser.mjs
// A folder for screenshots: COUCHTV_SHOTS=<folder>
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let chromium;
try { chromium = createRequire(path.join(process.env.COUCHTV_PLAYWRIGHT || process.cwd(), "package.json"))("playwright").chromium; }
catch (e) { console.log("SKIP: Playwright is not installed (set COUCHTV_PLAYWRIGHT to a folder that has it)"); process.exit(0); }

const API = (process.env.COUCHTV_TEST_API || "http://127.0.0.1:8787").replace(/\/+$/, "");
const SHOTS = process.env.COUCHTV_SHOTS || "";
try {
  const r = await fetch(API + "/v1/health", { signal: AbortSignal.timeout(4000) });
  const j = await r.json();
  if (!j.ok || !j.photos) throw new Error("health: " + JSON.stringify(j));
} catch (e) { console.log("SKIP: the Worker is not running at " + API + " (" + e.message + ")"); process.exit(0); }

// ---- the site as Pages serves it, with the app's calls to the Worker going through this server ----
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".mp4": "video/mp4", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "couchtv-site-"));
const CLIENT_IP = "10." + crypto.randomInt(1, 250) + "." + crypto.randomInt(1, 250) + "." + crypto.randomInt(1, 250);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/__api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = { "CF-Connecting-IP": CLIENT_IP };
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.headers["content-type"]) headers["content-type"] = req.headers["content-type"];
    try {
      const up = await fetch(API + url.pathname.slice(6) + url.search, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: "manual" });
      const body = Buffer.from(await up.arrayBuffer());
      res.writeHead(up.status, { "content-type": up.headers.get("content-type") || "application/octet-stream", "cache-control": "no-store" });
      res.end(body);
    } catch (e) { res.writeHead(502); res.end(String(e)); }
    return;
  }
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  let f = path.join(OUT, rel || "index.html");
  if (!f.startsWith(OUT) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  if (fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  const type = TYPES[path.extname(f).toLowerCase()] || "application/octet-stream", size = fs.statSync(f).size, range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { "content-type": type, "content-range": "bytes " + start + "-" + end + "/" + size, "accept-ranges": "bytes", "content-length": end - start + 1 });
    fs.createReadStream(f, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = "http://127.0.0.1:" + server.address().port;
execFileSync(path.join(ROOT, "scripts", "build-site.sh"), [OUT, ORIGIN + "/__api"], { stdio: "pipe" });
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const api = async (method, p, body, token) => {
  const r = await fetch(API + p, { method, headers: Object.assign({ "CF-Connecting-IP": CLIENT_IP }, body !== undefined ? { "content-type": "application/json" } : {}, token ? { authorization: "Bearer " + token } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch (e) { j = null; }
  return { status: r.status, json: j, text };
};
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + ".png") }); };
const state = (page) => page.evaluate(() => window.CouchDesigner.state());
// what a TV tells the server about itself (design-code.js tvReport)
const TV_REPORT = { v: "1", mem: 2048, profile: { platform: "android", sdk: 34, model: "Test TV", res: "1920x1080", memMb: 2048, apps: ["com.netflix.ninja", "com.google.android.youtube.tv", "com.spotify.tv.android"] } };
const EMAIL = "test-" + crypto.randomBytes(5).toString("hex") + "@example.com", PASSWORD = "geheim-wachtwoord-1";

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [], bad = [];
  page.on("pageerror", (e) => errors.push("page: " + e));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  page.on("response", (r) => { if (r.status() >= 400 && !/geocoding-api\.open-meteo\.com/.test(r.url())) bad.push(r.status() + " " + r.url()); });
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });

  // the TV's own page, on its own, for what the TV's code makes of what the server sends
  const tvPage = await ctx.newPage();
  await tvPage.goto(ORIGIN + "/tv-home/web/index.html?mock=1&designer=1");
  await tvPage.waitForFunction(() => window.CouchDesignCode && window.CouchDesignCode.readHome, null, { timeout: 30000 });

  // ---- 1. the app opens on logging in ----
  await page.goto(ORIGIN + "/app/");
  await page.waitForSelector(".auth-card");
  ok(await page.locator(".auth-card h1").textContent() === "Mijn Couch TV", "the app opens on its own login card");
  ok(await page.locator("#nav").isHidden() && await page.locator(".auth-card > .warn").count() === 0, "no tabs before logging in, and the server is connected");
  await shot(page, "1-login");

  // ---- 2. making an account: the password is turned into a key in the browser ----
  await page.getByRole("button", { name: "Account maken" }).click();
  await page.fill(".auth-form input[type=text]", "Yulian");
  await page.fill(".auth-form input[type=email]", EMAIL);
  await page.fill(".auth-form input[type=password]", "kort");
  await page.getByRole("button", { name: "Account maken" }).last().click();
  ok(await page.locator(".auth-form .warn").textContent() === "Kies een wachtwoord van minstens 8 tekens.", "a short password is refused before anything is sent");
  await page.fill(".auth-form input[type=password]", PASSWORD);
  const sent = [];
  page.on("request", (r) => { if (r.url().includes("/__api/") && r.method() === "POST") sent.push(r.postData() || ""); });
  await page.getByRole("button", { name: "Account maken" }).last().click();
  await page.waitForFunction(() => window.CouchDesigner && window.CouchDesigner.state() && window.CouchDesigner.state().ready, null, { timeout: 60000 });
  ok(sent.some((b) => b.includes('"password_key"') && !b.includes(PASSWORD) && JSON.parse(b).password_key.length === 43), "the server is sent a 43 character key, never the password");
  const token = await page.evaluate(() => localStorage.getItem("couchtv.account.token"));
  const me = await api("GET", "/v1/auth/me", undefined, token);
  ok(me.status === 200 && me.json.account.email === EMAIL && me.json.account.name === "Yulian", "the account exists on the server");
  ok(await page.locator("#who .who-name").textContent() === "Yulian" && await page.locator("#nav button.on").textContent() === "Ontwerper", "the tabs and the account's name are shown");

  // ---- 3. the designer: the TV's own page draws the design ----
  let st = await state(page);
  ok(st.widgets.length === 4 && st.widgets.map((w) => w.kind).join(",") === "tallclock,weather,quote,dock", "the designer starts with a ready made design of four widgets");
  const frame = page.frames().find((f) => /tv-home\/web\/index\.html/.test(f.url()));
  ok(!!frame, "the TV's home page is loaded in the preview frame");
  ok(await frame.locator(".cd-o").count() >= 4, "and it draws the widgets (" + (await frame.locator(".cd-o").count()) + " drawn)");
  ok(await page.locator(".dz-hit").count() === 4 && await page.locator(".dz-speed").count() === 1, "every widget has a box to grab, and the speed meter is shown");
  await shot(page, "2-designer");

  // select the clock: its settings open
  await page.locator('.dz-hit[data-id="klok"]').click();
  ok(await page.locator(".dz-whead h3").textContent() === "Lange klok", "clicking a widget opens its settings");
  // move it with the mouse: it lands on the half cell grid
  const before = (await state(page)).widgets[0];
  const bb = await page.locator('.dz-hit[data-id="klok"]').boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 60, bb.y + bb.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  st = await state(page);
  const moved = st.widgets.find((w) => w.id === "klok");
  ok(moved.x !== before.x && moved.y !== before.y, "dragging a widget moves it (" + before.x + "," + before.y + " -> " + moved.x + "," + moved.y + ")");
  ok(Math.abs(moved.x / (1920 / 36) - Math.round(moved.x / (1920 / 36))) < 0.01 && Math.abs(moved.y / 54 - Math.round(moved.y / 54)) < 0.01, "on the half cell grid");
  ok(moved.x >= 80 && moved.y >= 60, "and inside the safe area");
  // resize it by its corner
  const hb = await page.locator('.dz-hit[data-id="klok"] .dz-se').boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - 40, hb.y + hb.height / 2 - 20, { steps: 5 });
  await page.mouse.up();
  st = await state(page);
  const sized = st.widgets.find((w) => w.id === "klok");
  ok(sized.w < moved.w && sized.h < moved.h, "dragging its corner makes it smaller (" + moved.w + "x" + moved.h + " -> " + sized.w + "x" + sized.h + ")");
  ok(sized.size === Math.round(sized.w / (1920 / 36)) + "x" + Math.round(sized.h / 54), "and its size is written as cells (" + sized.size + ")");
  // the keyboard moves it one half cell
  await page.keyboard.press("ArrowRight");
  const keyed = (await state(page)).widgets.find((w) => w.id === "klok");
  ok(keyed.x === sized.x + Math.round(1920 / 36), "an arrow key moves it one half cell");
  // a size chip
  await page.getByRole("button", { name: "Middel", exact: true }).click();
  const chip = (await state(page)).widgets.find((w) => w.id === "klok");
  ok(chip.w === 853 && chip.h === 432, "a size chip gives the widget that size");
  // an option: the weather widget's place
  await page.locator('.dz-hit[data-id="weer"]').click();
  ok(await page.locator(".dz-whead h3").textContent() === "Weer", "the weather widget opens");
  await page.locator(".dz-right label.dz-check", { hasText: "Toon de plaats" }).click();
  ok((await state(page)).widgets.find((w) => w.id === "weer").opts.place === undefined, "an option is taken off the widget");
  await page.locator(".dz-right label.dz-check", { hasText: "Toon de plaats" }).click();
  ok((await state(page)).widgets.find((w) => w.id === "weer").opts.place === true, "and put back on");
  // the panel style
  await page.locator(".dz-right").getByLabel("Paneel").selectOption("solid");
  ok((await state(page)).widgets.find((w) => w.id === "weer").style.panel === "solid", "and so is the panel style");

  // add a widget, undo, redo
  await page.locator(".dz-kind", { hasText: "Agenda" }).click();
  st = await state(page);
  ok(st.widgets.length === 5 && st.widgets[4].kind === "agenda" && st.sel === st.widgets[4].id, "a widget is added from the list and selected");
  ok(st.widgets[4].x >= 80 && st.widgets[4].y >= 60 && st.widgets[4].x + st.widgets[4].w <= 1840 && st.widgets[4].y + st.widgets[4].h <= 1020, "in a free place inside the safe area");
  ok(!st.widgets.slice(0, 4).some((o) => o.x < st.widgets[4].x + st.widgets[4].w && o.x + o.w > st.widgets[4].x && o.y < st.widgets[4].y + st.widgets[4].h && o.y + o.h > st.widgets[4].y), "that does not sit on another widget");
  await page.keyboard.press("Control+z");
  ok((await state(page)).widgets.length === 4, "Ctrl+Z takes it away again");
  await page.keyboard.press("Control+y");
  ok((await state(page)).widgets.length === 5, "Ctrl+Y brings it back");
  await shot(page, "3-designer-edited");

  // the background tab and the style tab
  await page.locator(".dz-tabs button", { hasText: "Achtergrond" }).click();
  await page.locator(".dz-seg button", { hasText: "Foto" }).click();
  await page.locator(".dz-thumb", { hasText: "Strand" }).click();
  ok((await state(page)).background.image === "backgrounds/aresquiers-beach.jpg", "the background tab sets the picture");
  await page.locator(".dz-tabs button", { hasText: "Stijl" }).click();
  await page.locator(".dz-chip", { hasText: "Koel" }).click();
  ok((await state(page)).look.accent === "#7cc4ff", "the style tab sets the colours of all widgets");
  await shot(page, "4-background-style");

  // the TV's own page keeps drawing what was changed
  const drawn = await frame.evaluate(() => ({ on: !!(window.CouchDesign && window.CouchDesign.on()), objects: document.querySelectorAll(".cd-o").length }));
  ok(drawn.on && drawn.objects >= 5, "the TV's own page draws every widget after the changes (" + drawn.objects + " drawn)");

  // ---- 4. saving ----
  await page.fill(".dz-title", "Woonkamer");
  ok(await page.locator(".dz-state").textContent() === "Niet opgeslagen", "a change marks the design as not saved");
  await page.getByRole("button", { name: "Opslaan als nieuw" }).click();
  await page.waitForFunction(() => document.querySelector(".dz-state").textContent === "Opgeslagen", null, { timeout: 15000 });
  let list = await api("GET", "/v1/account/designs", undefined, token);
  ok(list.json.designs.length === 1 && list.json.designs[0].title === "Woonkamer", "the design is saved with its name");
  const designId = list.json.designs[0].id;
  const doc = await api("GET", "/v1/account/designs/" + designId, undefined, token);
  const saved = JSON.parse(doc.json.design);
  ok(saved.v === 1 && saved.objects.filter((o) => o.type === "widget").length === 5 && saved.background.image === "backgrounds/aresquiers-beach.jpg" && saved.look.accent === "#7cc4ff",
    "and holds the widgets, the background and the look");
  ok(await page.locator(".dz-tvsel option").first().textContent() === "Geen TV gekoppeld" && await page.getByRole("button", { name: "Stuur naar TV" }).isDisabled(), "without a TV nothing can be sent yet");
  // Download: the design as a file the phone can give to the TV's own page (http://<tv-ip>:5400/send), with no household details in it
  ok(await page.getByRole("button", { name: "Download", exact: true }).count() === 1, "the designer has a Download button");
  const file = await page.evaluate(() => window.CouchDesigner.downloadFile());
  ok(/^[a-z0-9-]+\.json$/.test(file.name) && file.name.length <= 45, "the file is named after the design (" + file.name + ")");
  const fileDesign = JSON.parse(file.text);
  ok(Object.keys(fileDesign).join() === "design" && fileDesign.design.v === 1 && fileDesign.design.objects.filter((o) => o.type === "widget").length === 5 && fileDesign.design.look.accent === "#7cc4ff",
    "the file holds the design on screen and nothing else");
  ok(JSON.stringify(fileDesign) === JSON.stringify({ design: saved }), "the file holds exactly what the server keeps for this design");

  // ---- 5. the household ----
  await page.locator("#nav button", { hasText: "Huishouden" }).click();
  await page.waitForSelector(".hh-search");
  ok(await page.getByText("Nog niemand toegevoegd.").count() === 1, "the household page starts without anyone");
  await page.getByRole("button", { name: "Persoon toevoegen" }).click();
  await page.waitForSelector(".hh-person");
  await page.locator(".hh-person input[type=text]").fill("Yulian");
  await page.locator(".hh-person input[type=checkbox]").check();
  await page.locator(".page summary", { hasText: "Zelf invullen" }).click();
  await page.locator(".hh-manual input").nth(0).fill("Dongen");
  await page.locator(".hh-manual input").nth(1).fill("51.63");
  await page.locator(".hh-manual input").nth(2).fill("4.94");
  await page.getByRole("button", { name: "Gebruiken" }).click();
  await page.locator(".page .field input").nth(0).fill("Gasten");
  await page.locator(".hh-pass input").fill("welkom123");
  ok(await page.locator(".hh-state").textContent() === "Niet opgeslagen", "the household page shows that it is not saved yet");
  await page.getByRole("button", { name: "Opslaan", exact: true }).click();
  await page.waitForFunction(() => /Opgeslagen \(versie 1\)/.test(document.querySelector(".hh-state").textContent), null, { timeout: 15000 });
  const home = await api("GET", "/v1/account/home", undefined, token);
  const h = JSON.parse(home.json.home);
  ok(h.people.length === 1 && h.people[0].name === "Yulian" && h.people[0].kids === true && /^p_[a-z0-9]{6,12}$/.test(h.people[0].id), "the person is saved, as a child, with an id the TV accepts");
  ok(h.town.name === "Dongen" && h.town.lat === 51.63 && h.town.lon === 4.94, "the town is saved");
  ok(h.wifi.name === "Gasten" && h.wifi.password === "welkom123", "and so is the guest Wi-Fi");
  // an album with a photo
  await page.locator(".hh-newalbum input").fill("Vakantie");
  await page.getByRole("button", { name: "Album maken" }).click();
  await page.waitForSelector(".hh-album");
  const jpeg = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 640; c.height = 480; const x = c.getContext("2d"); x.fillStyle = "#2b6cb0"; x.fillRect(0, 0, 640, 480); x.fillStyle = "#f6ad55"; x.beginPath(); x.arc(320, 240, 120, 0, 7); x.fill(); return c.toDataURL("image/jpeg", 0.9); });
  const photoFile = path.join(OUT, "test-foto.jpg");
  fs.writeFileSync(photoFile, Buffer.from(jpeg.split(",")[1], "base64"));
  await page.locator(".hh-album input[type=file]").setInputFiles(photoFile);
  await page.waitForSelector(".hh-photo img", { timeout: 20000 });
  await page.waitForFunction(() => { const i = document.querySelector(".hh-photo img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 20000 });
  ok(await page.locator(".hh-count").textContent() === "1 foto", "a photo is added to the album and its picture is shown from the server");
  await shot(page, "5-household");

  // ---- 6. the TV's: linking a TV with the code it shows, choosing the design, sending ----
  await page.locator("#nav button", { hasText: "TV's" }).click();
  await page.waitForSelector(".tv-link");
  ok(await page.getByText("Nog geen TV gekoppeld.").count() === 1, "the TV page starts without a TV");
  const start = await api("POST", "/v1/tv/link/start", { tv: TV_REPORT });
  ok(start.status === 200 && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(start.json.user_code) && start.json.verify.endsWith("/app/#link=" + start.json.user_code), "a TV asks to be linked and gets a code and a link to this app");
  await page.locator(".tv-link input").nth(0).fill(start.json.user_code.toLowerCase().replace("-", ""));
  ok(await page.locator(".tv-link input").nth(0).inputValue() === start.json.user_code, "the code is typed in any way and shown as ABCD-EFGH");
  await page.locator(".tv-link input").nth(1).fill("Woonkamer TV");
  await page.getByRole("button", { name: "Koppelen" }).click();
  await page.waitForSelector(".tv-head");
  const poll = await api("POST", "/v1/tv/link/poll", { device_code: start.json.device_code });
  ok(poll.json.link && poll.json.link.length === 43 && poll.json.name === "Woonkamer TV", "the TV sees that it is linked and gets its own key");
  const tvLink = poll.json.link, tvId = poll.json.tv_id;
  ok(await page.locator(".tv-head input").inputValue() === "Woonkamer TV" && /Test TV/.test(await page.locator(".tv-meta").textContent()), "the TV is listed with its name and what it told about itself");
  await page.locator(".tv-design select").selectOption(designId);
  await page.waitForFunction(() => /Ontwerp gekozen/.test(document.getElementById("toast").textContent), null, { timeout: 10000 });
  // the order of the apps
  await page.locator(".tv-appbox > summary").click();
  ok(await page.locator(".tv-app").count() === 3, "the apps the TV reported are listed");
  await page.locator(".tv-app", { hasText: "YouTube" }).getByRole("button", { name: "Vooraan zetten" }).click();
  await page.getByRole("button", { name: "Volgorde opslaan" }).click();
  await page.waitForFunction(() => /Volgorde opgeslagen/.test(document.getElementById("toast").textContent), null, { timeout: 10000 });
  await shot(page, "6-tvs");

  await page.getByRole("button", { name: "Nu naar deze TV sturen" }).click();
  await page.waitForSelector(".tv-pending");
  ok(/Wacht op de TV: Woonkamer/.test(await page.locator(".tv-pending").textContent()), "the send waits for the TV");
  // the TV fetches what was sent
  const inbox = await api("GET", "/v1/tv/inbox", undefined, tvLink);
  ok(inbox.json.items.length === 1 && inbox.json.items[0].title === "Woonkamer", "the TV's inbox holds the design");
  const got = await api("POST", "/v1/designs/fetch", { code: inbox.json.items[0].code, tv: TV_REPORT });
  const pack = JSON.parse(got.text);
  ok(pack.design && pack.design.objects.filter((o) => o.type === "widget").length === 5 && pack.design.background.image === "backgrounds/aresquiers-beach.jpg", "the TV gets the design");
  ok(pack.home.v === 1 && pack.home.rev === 1 && pack.home.people[0].name === "Yulian" && pack.home.town.name === "Dongen" && pack.home.wifi.name === "Gasten", "with the household's details in the same answer");
  const albums = pack.home.photos && pack.home.photos.albums;
  ok(Array.isArray(albums) && albums.length === 1 && albums[0].name === "Vakantie" && albums[0].photos.length === 1 &&
    new RegExp("^" + API.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/storage/v1/object/sign/tvd-photos/[0-9a-f-]{36}/[0-9a-f]{24}\\.jpg\\?token=[A-Za-z0-9._-]+$").test(albums[0].photos[0].url),
    "and a signed link to the photo, on the server's own address");
  // the TV's own reader of such a pack (tv-home/web/design-code.js readHome) takes it
  const read = await tvPage.evaluate((home) => { const r = window.CouchDesignCode.readHome(home); return r && { people: r.people, town: r.town, wifi: r.wifi }; }, pack.home);
  ok(read && read.people.length === 1 && read.people[0].name === "Yulian" && read.people[0].kids === true && read.people[0].id === h.people[0].id &&
    read.town.name === "Dongen" && read.town.lat === 51.63 && read.wifi.name === "Gasten" && read.wifi.password === "welkom123", "the TV's own reader accepts the pack: the person, the town and the Wi-Fi");
  ok(pack.home.tv && pack.home.tv.apps && pack.home.tv.apps.order[0] === "youtube", "and this TV's own app order (YouTube first)");
  const again = await api("POST", "/v1/designs/fetch", { code: inbox.json.items[0].code, tv: {} });
  ok(JSON.parse(again.text).home === undefined, "the household's details go with the first fetch only");
  const tvs = await api("GET", "/v1/account/tvs", undefined, token);
  ok(tvs.json.tvs[0].id === tvId && tvs.json.tvs[0].last_send && tvs.json.tvs[0].last_send.fetched_at > 0 && tvs.json.tvs[0].pending.length === 0, "the account sees that the TV picked it up");
  ok((await api("GET", "/v1/tv/inbox", undefined, tvLink)).json.items.length === 0, "and the TV's inbox is empty again");

  // from the designer: the TV is there to send to
  await page.locator("#nav button", { hasText: "Ontwerper" }).click();
  await page.waitForFunction(() => window.CouchDesigner && window.CouchDesigner.state() && window.CouchDesigner.state().ready, null, { timeout: 60000 });
  ok(await page.locator(".dz-tvsel option").nth(1).textContent() === "Woonkamer TV", "the designer lists the TV");
  await page.fill(".dz-title", "Woonkamer 2");
  await page.getByRole("button", { name: "Stuur naar TV" }).click();
  await page.waitForFunction(() => /Verzonden naar Woonkamer TV/.test(document.getElementById("toast").textContent), null, { timeout: 15000 });
  list = await api("GET", "/v1/account/designs", undefined, token);
  ok(list.json.designs.length === 1 && list.json.designs[0].title === "Woonkamer 2" && (await state(page)).dirty === false, "sending with unsaved changes saves them first (under the new name)");
  ok(await page.locator(".dz-state").textContent() === "Opgeslagen", "and the designer says so");
  const sends = await api("GET", "/v1/account/sends", undefined, token);
  ok(sends.json.sends.length === 2 && sends.json.sends[0].title === "Woonkamer 2", "and the TV has a second design waiting");
  await shot(page, "7-designer-sent");

  // ---- 7. the account page, logging out, and the link a TV shows ----
  await page.locator("#nav button", { hasText: "Account" }).click();
  await page.waitForSelector(".facts");
  ok((await page.locator(".facts dd").nth(1).textContent()) === EMAIL, "the account page shows the e-mail address");
  await shot(page, "8-account");
  await page.locator(".page").getByRole("button", { name: "Uitloggen" }).click();
  await page.waitForSelector(".auth-card");
  ok((await api("GET", "/v1/auth/me", undefined, token)).status === 401, "logging out ends the session on the server too");
  // the link a TV shows (its QR code): on a phone, with nothing logged in yet, it brings the code along
  const second = await api("POST", "/v1/tv/link/start", { tv: { v: "1", profile: { platform: "android", model: "Tweede TV", res: "1920x1080" } } });
  const phone = await browser.newContext({ viewport: { width: 412, height: 860 } });
  const onPhone = await phone.newPage();
  onPhone.on("pageerror", (e) => errors.push("phone page: " + e));
  await onPhone.goto(ORIGIN + "/app/#link=" + second.json.user_code);
  await onPhone.waitForSelector(".notice");
  ok(new RegExp("om de TV met code " + second.json.user_code + " te koppelen").test(await onPhone.locator(".notice").textContent()), "the link a TV shows brings its code to the login page");
  await onPhone.fill(".auth-form input[type=email]", EMAIL);
  await onPhone.fill(".auth-form input[type=password]", PASSWORD);
  await onPhone.getByRole("button", { name: "Inloggen" }).last().click();
  await onPhone.waitForSelector(".tv-link input");
  ok(await onPhone.locator(".tv-link input").nth(0).inputValue() === second.json.user_code, "and after logging in the code is already filled in");
  await onPhone.getByRole("button", { name: "Koppelen" }).click();
  await onPhone.waitForFunction(() => document.querySelectorAll(".tv-head").length === 2, null, { timeout: 15000 });
  ok((await api("POST", "/v1/tv/link/poll", { device_code: second.json.device_code })).json.name === "Mijn TV", "the second TV is linked as well");
  ok((await onPhone.locator(".tv-head input").nth(1).inputValue()) === "Mijn TV" && /Tweede TV/.test(await onPhone.locator(".tv-meta").nth(1).textContent()), "and the phone shows both TV's");
  await shot(onPhone, "9-two-tvs-phone");
  await phone.close();

  // ---- 8. nothing went wrong on the way ----
  ok(errors.length === 0, "no script errors: " + errors.join(" | "));
  ok(bad.length === 0, "no failed requests: " + bad.join(" | "));
  ok(dialogs.length === 0, "no questions were left hanging: " + dialogs.join(" | "));
} finally {
  await browser.close();
  server.close();
  fs.rmSync(OUT, { recursive: true, force: true });
}
console.log("ok: " + n + " checks");
