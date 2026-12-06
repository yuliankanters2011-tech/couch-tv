// Linking a TV to the account on its owner's own site, on the TV's own home page in a real browser
// (this fork: docs/CLOUD.md). The launcher is stood in for by a window.TVOS that answers like
// AccountLink.kt does: accountServer() names the server, accountLinkStart() and accountLinkPoll() answer
// through tv.accountLinkStarted and tv.accountLinkPolled, accountLinked() says whether a link is kept.
//  1. Home settings, More, Designs on a TV that is not linked: a "Link this TV to your account" row, no
//     row that would send the home to Couch TV Studio and no phone inbox; OK shows a code and a QR for the
//     owner's own site; the TV polls until the code is entered, says it is linked, and the rows change.
//  2. The "Open the designer" row shows the address of this fork's own site, as a card with a QR.
//  3. A TV that was never set up: the welcome's first choice is linking, and it opens the same screen.
//  4. What the page is told is never the device code or the link.
// Needs Playwright (Chromium); without it the test says so and passes:
//   COUCHTV_PLAYWRIGHT=<a folder whose node_modules has playwright> node tests/test_tv_link_browser.mjs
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
const SHOTS = process.env.COUCHTV_SHOTS || "";
const SERVER = "https://couch-tv-cloud.example.workers.dev";
const VERIFY = "https://yuliankanters2011-tech.github.io/couch-tv/app/#link=ABCD-EFGH";
const DEVICE = "d".repeat(43), LINK_TOKEN = "L".repeat(43);
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// the launcher, as AccountLink.kt answers (never the device code or the link: the page only gets what it is told)
const tvOs = () => {
  const S = (window.__tv = { linked: false, server: "https://couch-tv-cloud.example.workers.dev", starts: 0, polls: 0,
    start: [{ ok: true, user_code: "ABCD-EFGH", verify: "https://yuliankanters2011-tech.github.io/couch-tv/app/#link=ABCD-EFGH", interval: 2, expires_in: 900 }],
    poll: [{ state: "pending" }, { state: "linked", name: "Woonkamer" }], seen: [] });
  const later = (fn, arg) => setTimeout(() => { S.seen.push(arg); fn(arg); }, 40);
  window.TVOS = {
    apps: () => "[]", bannerUrl: () => "", version: () => "0.13.33.2", memoryMb: () => 2048,
    tvProfile: () => JSON.stringify({ platform: "Google TV", sdk: 34, memMb: 2048, res: "1920x1080", model: "Test TV" }),
    openUrl: () => true,
    accountLinked: () => S.linked,
    accountServer: () => S.server,
    accountLinkStart: () => { S.starts++; later((a) => window.tv.accountLinkStarted(JSON.stringify(a)), S.start.shift() || { ok: false, error: "error" }); return true; },
    accountLinkPoll: () => { S.polls++; const a = S.poll.shift() || { state: "pending" }; if (a.state === "linked") S.linked = true; later((b) => window.tv.accountLinkPolled(JSON.stringify(b)), a); return true; },
  };
};

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addInitScript(tvOs);
  const errors = [];
  const press = async (page, k, wait) => { await page.keyboard.press(k); await page.waitForTimeout(wait || 150); };
  const secs = (page) => page.evaluate(() => { window.tv.settingsMore(); return [...document.querySelectorAll("#set-secs .ssec")].map((e) => e.textContent.replace(/\s*▾\s*$/, "").replace(/\(Updates, help, reset\)$/, "").trim()); });
  const rows = (page) => page.evaluate(() => [...document.querySelectorAll("#set-rows .srow")].map((e) => e.textContent.trim()));
  const focused = (page) => page.evaluate(() => ((document.querySelector("#set-rows .srow.focus") || {}).textContent || "").trim());
  async function openSettings(page) { await page.evaluate(() => window.tv.settingsKey()); await page.waitForTimeout(250); await press(page, "Enter", 500); }
  async function goSec(page, name) {
    const list = await secs(page), i = list.indexOf(name);
    assert.ok(i >= 0, "section " + name + " in " + list.join(", "));
    for (let k = 0; k < 4 && await page.evaluate(() => !document.querySelector("#set-secs .ssec.focus")); k++) await press(page, "ArrowLeft", 120);
    const at = await page.evaluate(() => [...document.querySelectorAll("#set-secs .ssec")].findIndex((e) => e.classList.contains("focus")));
    for (let k = 0; k < Math.abs(i - at); k++) await press(page, i > at ? "ArrowDown" : "ArrowUp", 80);
    await page.waitForTimeout(150);
    await press(page, "ArrowRight", 250);   // into the rows
  }
  async function toRow(page, re) {
    for (let i = 0; i < 80; i++) { if (re.test(await focused(page))) return true; await press(page, "ArrowDown", 60); }
    return false;
  }
  const linkText = (page) => page.evaluate(() => { const b = document.querySelector(".link-tv"); return b ? b.textContent : ""; });
  const linkUp = (page) => page.evaluate(() => !!document.querySelector(".link-tv"));

  // ---- 1. Home settings, More, Designs ----
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(ORIGIN + "/tv-home/web/index.html?mock=1&reset=1");
  await page.waitForFunction(() => window.tv && window.CouchDesignCode && document.getElementById("settings"));
  await page.waitForTimeout(500);
  await openSettings(page);
  await goSec(page, "Designs");
  let list = await rows(page);
  ok(list.some((r) => /^Link this TV to your account/.test(r)), "a TV that is not linked has the row Link this TV to your account (" + list.join(" | ") + ")");
  ok(list.some((r) => /^Open the designer/.test(r) && /yuliankanters2011-tech\.github\.io\/couch-tv\/app\//.test(r)), "and Open the designer, with the address of this fork's own site");
  ok(!list.some((r) => /Couch TV Studio|Get a design from your phone|Open this home/.test(r)), "no row sends anything to Couch TV Studio and there is no phone inbox");
  ok(!(await linkUp(page)), "no link screen before it is asked for");
  ok(await toRow(page, /^Link this TV to your account/), "the remote reaches the row");
  await press(page, "Enter", 100);
  ok(await linkUp(page), "OK opens the link screen");
  await page.waitForFunction(() => /ABCD-EFGH/.test((document.querySelector(".link-tv") || {}).textContent || ""), null, { timeout: 5000 });
  let text = await linkText(page);
  ok(/Link this TV/.test(text) && /yuliankanters2011-tech\.github\.io\/couch-tv\/app\//.test(text) && /ABCD-EFGH/.test(text), "it shows the code and where to enter it (" + text + ")");
  ok(/Waiting for the code/.test(text) && /Press Back or OK to close/.test(text), "and says it is waiting");
  ok(await page.evaluate(() => !!document.querySelector(".link-tv svg")), "with a QR for the phone");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "1-link-code.png") });
  ok(await page.evaluate(() => window.__tv.starts) === 1, "the launcher was asked for a code once");
  // the code is entered on the site: the next looks say so
  await page.waitForFunction(() => window.__tv.polls >= 2, null, { timeout: 9000 });
  await page.waitForFunction(() => /now linked to Woonkamer/.test((document.querySelector(".link-tv") || {}).textContent || ""), null, { timeout: 5000 });
  ok(true, "after the code is entered the screen says the TV is linked to Woonkamer");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "2-link-done.png") });
  const seen = await page.evaluate(() => JSON.stringify(window.__tv.seen));
  ok(!seen.includes(DEVICE) && !seen.includes(LINK_TOKEN), "the page is never told the device code or the link");
  await press(page, "Enter", 400);
  ok(!(await linkUp(page)), "OK closes it");
  list = await rows(page);
  ok(list.some((r) => /^Unlink this TV from your account/.test(r)) && !list.some((r) => /^Link this TV/.test(r)), "the rows now offer Unlink, not Link (" + list.join(" | ") + ")");

  // ---- 2. Open the designer ----
  ok(await toRow(page, /^Open the designer/), "the remote reaches Open the designer");
  await press(page, "Enter", 600);
  const card = await page.evaluate(() => { const m = document.getElementById("makeit"); return m ? m.textContent : ""; });
  ok(/yuliankanters2011-tech\.github\.io\/couch-tv\/app\//.test(card) && /Scan with your phone/.test(card), "the card shows this fork's own address and a QR (" + card + ")");
  ok(await page.evaluate(() => !!document.querySelector("#makeit-qr svg")), "the QR is drawn");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "3-designer-card.png") });
  ok(!/joshuaseage|underseage/.test(await page.evaluate(() => document.body.innerHTML)), "nothing on the page points at Couch TV Studio's site");
  await press(page, "Escape", 400);
  ok(!(await page.evaluate(() => !!document.getElementById("makeit"))), "Back closes the card");

  // ---- 3. a TV that was never set up: the welcome's first choice ----
  const fresh = await ctx.newPage();
  fresh.on("pageerror", (e) => errors.push(String(e)));
  await fresh.goto(ORIGIN + "/tv-home/web/qr.js");
  await fresh.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await fresh.goto(ORIGIN + "/tv-home/web/index.html?mock=1&ontv=1&firstrun=1&makeitcalm=600&designstore=" + encodeURIComponent(SERVER));
  await fresh.waitForFunction(() => window.tv && document.getElementById("welcome") && document.getElementById("welcome").classList.contains("on"), null, { timeout: 8000 });
  const picks = await fresh.evaluate(() => [...document.querySelectorAll("#welcome-picks .wpick b")].map((e) => e.textContent));
  ok(picks[0] === "Link this TV to your account" && picks[1] === "Use Couch original", "the welcome offers linking first (" + picks.join(" | ") + ")");
  ok(/yuliankanters2011-tech\.github\.io\/couch-tv\/app/.test(await fresh.evaluate(() => document.getElementById("welcome-studio-text").textContent)), "and names this fork's own site");
  await press(fresh, "Enter", 150);
  ok(await linkUp(fresh), "OK on it opens the link screen");
  await fresh.waitForFunction(() => /ABCD-EFGH/.test((document.querySelector(".link-tv") || {}).textContent || ""), null, { timeout: 5000 });
  ok(true, "which shows the code");
  // the launcher has no server to ask: a plain answer, never a code that goes nowhere
  await press(fresh, "Escape", 300);
  ok(!(await linkUp(fresh)) && await fresh.evaluate(() => JSON.parse(localStorage.getItem("mock:tvhome.welcome") || "null")) === "link", "Back closes it, and the welcome stays answered");
  const nl = await ctx.newPage();
  nl.on("pageerror", (e) => errors.push(String(e)));
  await nl.goto(ORIGIN + "/tv-home/web/index.html?mock=1&reset=1&designstore=" + encodeURIComponent(SERVER));
  await nl.waitForFunction(() => window.tv && window.CouchDesignCode && document.getElementById("settings"));
  await nl.evaluate(() => { try { localStorage.setItem("mock:tvhome.settings", JSON.stringify({ s: { lang: "nl" } })); } catch (e) {} });
  await nl.goto(ORIGIN + "/tv-home/web/index.html?mock=1&designstore=" + encodeURIComponent(SERVER));
  await nl.waitForFunction(() => window.tv && window.CouchDesignCode && document.getElementById("settings"));
  await nl.waitForTimeout(500);
  ok(await nl.evaluate(() => window.I18N.lang()) === "nl", "a Dutch TV speaks Dutch");
  await openSettings(nl);
  await goSec(nl, "Designs");
  list = await rows(nl);
  ok(list.some((r) => /^Deze TV koppelen aan je account/.test(r)), "the link row is in Dutch (" + list.join(" | ") + ")");
  ok(list.some((r) => /^Ontwerper openen/.test(r)), "and so is the designer row");
  await toRow(nl, /^Deze TV koppelen/);
  await press(nl, "Enter", 100);
  await nl.waitForFunction(() => /ABCD-EFGH/.test((document.querySelector(".link-tv") || {}).textContent || ""), null, { timeout: 5000 });
  text = await linkText(nl);
  ok(/Deze TV koppelen/.test(text) && /Wachten tot de code is ingevoerd/.test(text) && /Druk op Terug of OK om te sluiten/.test(text), "the link screen is in Dutch (" + text + ")");
  if (SHOTS) await nl.screenshot({ path: path.join(SHOTS, "4-link-code-nl.png") });
  await press(nl, "Escape", 300);
  ok(!errors.length, "no page errors: " + errors.join("; "));
  await ctx.close();
  console.log("TV linking in the browser: " + n + " checks passed");
} finally {
  await browser.close();
  server.close();
}
