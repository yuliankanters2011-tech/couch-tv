// The apps of a TV as its account arranged them (this fork: docs/CLOUD.md), on the TV's own home page in a
// real browser. A design sent from the account may carry the order of the apps and the ones to hide; the TV
// puts the account's apps at the front of the dock in that order, hides the ones it hides, and leaves the
// rest as the TV arranges them. Checked both ways a TV runs: with a home computer's bridge (the ?mock
// preview) and on its own (the launcher's own copy: ?offline=1&alone=1 with a stand-in for TVOS).
//  1. A pack without an app choice leaves the dock and the hidden apps alone.
//  2. A pack with one: the account's apps first, the rest of the dock behind them, the hidden app gone.
//  3. A second start keeps it, and nothing is applied twice.
// Needs Playwright (Chromium); without it the test says so and passes:
//   COUCHTV_PLAYWRIGHT=<a folder whose node_modules has playwright> node tests/test_tv_apps_browser.mjs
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

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ttf": "font/ttf" };
const server = http.createServer((req, res) => {
  const p = path.normalize(decodeURIComponent(req.url.split("?")[0])).replace(/^(\.\.[/\\])+/, "");
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = "http://127.0.0.1:" + server.address().port;
const APPS = ["com.google.android.youtube.tv", "com.netflix.ninja", "au.net.abc.iview", "com.disney.disneyplus", "au.com.stan.and", "au.com.streamotion.ares.tv",
  "com.amazon.amazonvideo.livingroom", "com.sbs.ondemand.tv", "com.apple.atve.androidtv.appletv", "com.cbs.ca", "au.com.ninenow.ctv", "com.swm.live", "au.com.tenplay",
  "au.com.kayosports.tv", "au.com.foxtel.atv", "com.wbd.stream", "com.spotify.tv.android", "com.google.android.youtube.tvmusic", "tv.twitch.android.app", "com.android.vending"];
const DOCK = 10;   // apps in the dock before Settings and More apps (app.js DOCK_APPS)
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const browser = await chromium.launch();
try {
  for (const mode of ["bridge", "alone"]) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    if (mode === "alone") await ctx.addInitScript((apps) => {
      window.TVOS = { apps: () => JSON.stringify(apps.map((p) => ({ package: p, label: p }))), bannerUrl: () => "", version: () => "0.13.33.2", memoryMb: () => 2048, tvProfile: () => "{}",
        openUrl: () => true, accountLinked: () => false, accountServer: () => "https://couch-tv-cloud.example.workers.dev", accountLinkStart: () => true, accountLinkPoll: () => true,
        kept: (k) => localStorage.getItem("native:" + k), keep: (k, v) => { if (v === null) localStorage.removeItem("native:" + k); else localStorage.setItem("native:" + k, v); } };
    }, APPS);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const url = ORIGIN + "/tv-home/web/index.html?mock=1&place=Your+town" + (mode === "alone" ? "&offline=1&alone=1" : "");
    const ready = async () => { await page.waitForFunction(() => window.tv && window.CouchDesignCode && window.I18N); await page.waitForTimeout(900); };
    const dock = () => page.evaluate(() => [...document.querySelectorAll("#grid .app[data-pkg]")].map((e) => e.getAttribute("data-pkg")).filter((p) => p !== "more"));
    const send = async (pack) => {
      await page.evaluate((p) => { localStorage.setItem("couchtv.home.pack", JSON.stringify(p)); }, pack);
      await page.reload(); await ready();            // the pack is taken, and the home starts again with it
      await page.waitForTimeout(1500); await ready();
    };
    await page.goto(ORIGIN + "/tv-home/web/qr.js");
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.goto(url); await ready();
    const before = await dock();
    ok(before.length === DOCK + 1 && before[0] === "com.google.android.youtube.tv" && before[DOCK - 1] === "com.cbs.ca" && before[DOCK] === "com.android.tv.settings", mode + ": the dock as the TV arranges it (" + before.join(", ") + ")");

    // 1. a pack without an app choice
    await send({ v: 1, rev: 3, at: "2026-12-06T10:00:00.000Z", people: [{ id: "p_abcdef12", name: "Alex", kids: false }] });
    ok(JSON.stringify(await dock()) === JSON.stringify(before) && await page.evaluate(() => !localStorage.getItem("mock:tvhome.order.tv")), mode + ": a pack with no app choice leaves the dock alone");

    // 2. the account's choice: two apps to the front, one hidden
    await send({ v: 1, rev: 5, at: "2026-12-06T11:00:00.000Z", people: [{ id: "p_abcdef12", name: "Alex", kids: false }],
      tv: { apps: { order: ["com.cbs.ca", "au.net.abc.iview", "com.not.here"], hidden: ["com.spotify.tv.android"] } } });
    const after = await dock();
    const want = ["com.cbs.ca", "au.net.abc.iview"].concat(before.filter((p) => p !== "com.cbs.ca" && p !== "au.net.abc.iview")).slice(0, DOCK).concat(["com.android.tv.settings"]);
    ok(JSON.stringify(after) === JSON.stringify(want), mode + ": the account's apps first, the rest of the dock behind them (" + after.join(", ") + ")");
    ok(!after.includes("com.spotify.tv.android") && JSON.parse(await page.evaluate(() => localStorage.getItem("mock:tvhome.settings") || "{}")).s.hidden_apps.join() === "com.spotify.tv.android", mode + ": the hidden app is hidden");
    const keptOrder = JSON.parse(await page.evaluate(() => localStorage.getItem("mock:tvhome.order.tv") || "null"));
    ok(keptOrder && keptOrder.packages[0] === "com.cbs.ca" && keptOrder.packages[1] === "au.net.abc.iview" && keptOrder.packages[2] === "com.not.here" && keptOrder.line === 3 + DOCK, mode + ": the order is kept as the TV's own (" + JSON.stringify(keptOrder && { line: keptOrder.line, head: keptOrder.packages.slice(0, 3) }) + ")");
    ok(await page.evaluate(() => JSON.parse(localStorage.getItem("mock:tvhome.apps.account") || "null") === null && !localStorage.getItem("couchtv.home.pack")), mode + ": nothing is left waiting");

    // 3. a second start: the same, and nothing applied twice
    await page.reload(); await ready();
    ok(JSON.stringify(await dock()) === JSON.stringify(after), mode + ": a second start keeps it");
    ok(!errors.length, mode + ": no page errors: " + errors.join("; "));
    await ctx.close();
  }
  console.log("The account's apps on the TV: " + n + " checks passed");
} finally {
  await browser.close();
  server.close();
}
