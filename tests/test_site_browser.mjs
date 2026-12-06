// This fork's own site (site/, on GitHub Pages) and the link to it in the app:
//  1. The site loads without errors: its picture and stylesheet are found, and every link that leaves the page is https.
//  2. The download button points at the newest APK when GitHub answers, and at the newest release's page
//     when it does not (and when the browser has no JavaScript at all).
//  3. Home settings, Help and reset (About) has a "My site" row that names the site, and OK on it hands that
//     address to the bridge (TVOS.openUrl), the way it works on a tablet.
// Needs Playwright (Chromium); without it the test says so and passes:
//   COUCHTV_PLAYWRIGHT=<a folder whose node_modules has playwright> node tests/test_site_browser.mjs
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

const OWNER = "yuliankanters2011-tech", REPO = OWNER + "/couch-tv";
const SITE = "https://" + OWNER + ".github.io/couch-tv/";
const NEWEST = "https://github.com/" + REPO + "/releases/latest";
const APK = "https://github.com/" + REPO + "/releases/download/v0.13.33.2/couch-tv-home.apk";
const RELEASE = { tag_name: "v0.13.33.2", published_at: "2026-12-07T10:00:00Z", assets: [
  { name: "notes.txt", browser_download_url: "https://github.com/" + REPO + "/releases/download/v0.13.33.2/notes.txt", size: 120 },
  { name: "couch-tv-home.apk", browser_download_url: APK, size: 8388608 }] };

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  const p = path.normalize(decodeURIComponent(req.url.split("?")[0])).replace(/^(\.\.[/\\])+/, "");
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = "http://127.0.0.1:" + server.address().port;
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const browser = await chromium.launch();
try {
  // ---- 1 and 2: the site ----
  const site = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await site.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("https://api.github.com/repos/" + REPO + "/releases/latest", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(RELEASE) }));
  await page.goto(ORIGIN + "/site/index.html");
  await page.waitForFunction((u) => document.getElementById("download").getAttribute("href") === u, APK, { timeout: 5000 }).catch(() => {});
  ok(await page.evaluate(() => document.getElementById("download").getAttribute("href")) === APK, "the download button points at the newest APK");
  const meta = await page.evaluate(() => document.getElementById("download-meta").textContent);
  ok(/couch-tv-home\.apk/.test(meta) && /versie 0\.13\.33\.2/.test(meta) && /8,0 MB/.test(meta) && /2026/.test(meta), "and says which file, which version, how big and when (" + meta + ")");
  const look = await page.evaluate(() => ({
    pic: document.querySelector(".hero-image img").naturalWidth,
    btn: getComputedStyle(document.querySelector(".btn.primary")).backgroundColor,
    title: document.title, lang: document.documentElement.lang,
    links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")),
    h1: document.querySelector("h1").textContent
  }));
  ok(look.pic > 0, "the picture is found (" + look.pic + " px wide)");
  ok(look.btn === "rgb(255, 180, 84)", "the stylesheet is found (the main button is amber: " + look.btn + ")");
  ok(look.lang === "nl" && /Yulian/.test(look.title) && /Yulian/.test(look.h1), "it is a Dutch page that says whose site it is (" + look.title + ")");
  const outside = look.links.filter((h) => /^[a-z]+:/i.test(h));
  ok(outside.length >= 5 && outside.every((h) => h.startsWith("https://")), "every link that leaves the page is https (" + outside.join(", ") + ")");
  ok(outside.includes("https://github.com/" + REPO + "/releases") && outside.includes("https://github.com/" + OWNER), "it links to the releases and to the GitHub account");
  ok(!errors.length, "no page errors: " + errors.join(", "));
  ok(look.links.includes("app/"), "the site leads to the app: the account, the designer and the TVs");
  await page.close();

  // the app on the site: without a server it says so and links to the owner's steps (docs/CLOUD.md)
  const app = await site.newPage();
  const appErrors = [];
  app.on("pageerror", (e) => appErrors.push(String(e)));
  await app.goto(ORIGIN + "/site/app/index.html");
  ok(/Mijn Couch TV/.test(await app.title()), "the app opens from the site (" + (await app.title()) + ")");
  ok(await app.evaluate(() => { const a = document.querySelector('.auth-card a[href*="docs/CLOUD.md"]'); return !!a && /^https:\/\/github\.com\//.test(a.href) && /server is nog niet gekoppeld/.test(a.parentNode.textContent); }),
    "with no server connected it says so and links to the steps");
  ok(!appErrors.length, "no page errors in the app: " + appErrors.join(", "));
  await app.close();

  // GitHub does not answer: the button still leads to the newest release
  const quiet = await site.newPage();
  await quiet.route("https://api.github.com/repos/" + REPO + "/releases/latest", (r) => r.abort());
  await quiet.goto(ORIGIN + "/site/index.html");
  await quiet.waitForTimeout(600);
  ok(await quiet.evaluate(() => document.getElementById("download").getAttribute("href")) === NEWEST, "GitHub does not answer: the button leads to the newest release's page");
  ok(/GitHub/.test(await quiet.evaluate(() => document.getElementById("download-meta").textContent)), "and the line under it still says where the newest version is");
  await quiet.close();

  // no JavaScript at all: the same button
  const plain = await browser.newContext({ viewport: { width: 390, height: 800 }, javaScriptEnabled: false });
  const small = await plain.newPage();
  await small.goto(ORIGIN + "/site/index.html");
  ok(await small.evaluate(() => document.getElementById("download").getAttribute("href")) === NEWEST, "without JavaScript the button leads to the newest release's page");
  const fits = await small.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, pic: document.querySelector(".hero-image img").getBoundingClientRect().width }));
  ok(fits.over <= 0 && fits.pic > 200, "on a phone screen nothing sticks out (" + JSON.stringify(fits) + ")");
  await plain.close();
  await site.close();

  // ---- 3: the app links to the site ----
  const tv = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await tv.addInitScript(() => {
    window.TVOS = { apps: () => "[]", bannerUrl: () => "", version: () => "0.13.33",
      openUrl: (u) => { (window.opened = window.opened || []).push(u); return true; } };
  });
  const home = await tv.newPage();
  const homeErrors = [];
  home.on("pageerror", (e) => homeErrors.push(String(e)));
  await home.goto(ORIGIN + "/tv-home/web/index.html?mock=1&reset=1");
  await home.waitForFunction(() => document.getElementById("date") && document.getElementById("date").textContent.length > 0);
  await home.evaluate(() => window.tv.settingsKey());
  await home.waitForTimeout(300);
  await home.keyboard.press("Enter");
  await home.waitForTimeout(400);
  for (let i = 0; i < 20 && !(await home.evaluate(() => /Help and reset/.test((document.querySelector(".ssec.focus") || {}).textContent || ""))); i++) { await home.keyboard.press("ArrowDown"); await home.waitForTimeout(120); }
  await home.keyboard.press("ArrowRight");
  await home.waitForTimeout(400);
  const rows = await home.evaluate(() => [...document.querySelectorAll("#set-rows .srow")].map((r) => ({ label: (r.querySelector("b") || {}).textContent || "", sub: (r.querySelector("small") || {}).textContent || "" })));
  const row = rows.find((r) => r.label === "My site");
  ok(!!row, "Help and reset has a My site row (" + rows.map((r) => r.label).join(", ") + ")");
  ok(row && row.sub === SITE, "it names the site (" + (row && row.sub) + ")");
  for (let i = 0; i < 40 && !(await home.evaluate(() => /^My site/.test(((document.querySelector("#set-rows .srow.focus") || {}).textContent || "").trim()))); i++) { await home.keyboard.press("ArrowDown"); await home.waitForTimeout(120); }
  await home.keyboard.press("Enter");
  await home.waitForTimeout(300);
  ok(await home.evaluate(() => JSON.stringify(window.opened || [])) === JSON.stringify([SITE]), "OK on it hands the address to the bridge (TVOS.openUrl)");
  ok(!homeErrors.length, "no page errors on the home: " + homeErrors.join(", "));
  await tv.close();

  console.log("site and its link in the app: " + n + " checks passed");
} finally {
  await browser.close();
  server.close();
}
