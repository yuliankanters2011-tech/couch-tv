// A finger on the home (the tablet build), in a real browser with touch emulation at 1280x800 (mock.js
// stands in for the TV and its installed apps):
//  1. the dock: a held finger opens the app's menu (Move, Hide from home, ...) while the finger is still
//     down, the menu stays when it lifts, Move picks the app up and a tap on another tile puts it down
//     there, a tap beside the menu closes it, and the hint is for a finger;
//  2. a tap opens the app and never opens the menu; a finger that wanders while it is held still opens the
//     menu; a tap that slides further than the browser's own idea of a tap is still a tap; the tile looks
//     pressed while the finger is down; a held finger on Settings says it stays put;
//  3. the Classic look: a held finger opens the menu too;
//  4. a design from Couch TV Studio: a tap opens the app under the finger (not the one the remote was on),
//     a held finger opens that widget's Hold OK menu, a tap on a row of the menu does that row, a tap in
//     the picker that follows picks that app, and a swipe moves the remote's focus.
// COUCHTV_PLAYWRIGHT=<folder with Playwright> node tests/test_touch_hold_browser.mjs
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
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
const BASE = "http://127.0.0.1:" + server.address().port + "/tv-home/web/index.html";
let n = 0;
const fails = [];
const ok = (c, m) => { if (c) n++; else { fails.push(m); console.log("FAIL " + m); } };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
// the launcher (window.TVOS) with the mock's apps, and a note of what a finger opens
await ctx.addInitScript(() => {
  window.TVOS = {
    apps: () => JSON.stringify((window.MOCK_APPS || []).map((a) => ({ label: a.name, package: a.package }))),
    bannerUrl: () => "",
    launch: (p) => { (window.launched = window.launched || []).push(p); return true; },
  };
});

async function open(query) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "?mock=1&reset=1");
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + query);
  await page.waitForFunction(() => window.tv && (document.querySelector("#grid .app") || document.querySelector(".cw-o .cw")));
  await page.waitForTimeout(900);
  const cdp = await ctx.newCDPSession(page);
  const down = (x, y) => cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  const move = (x, y) => cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  const up = () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const tap = async (x, y) => { await down(x, y); await page.waitForTimeout(50); await up(); await page.waitForTimeout(400); };
  const close = async () => { ok(errors.length === 0, "no page errors (" + errors.join(" | ") + ")"); await page.close(); };
  return { page, down, move, up, tap, close };
}
// the middle of the dock tile with this label
const tile = (page, label) => page.evaluate((label) => {
  const el = [...document.querySelectorAll("#grid .app")].find((e) => ((e.querySelector(".label") || {}).textContent || "") === label);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, label);
const menu = (page) => page.evaluate(() => ({
  on: document.querySelector("#app-pop").classList.contains("on"),
  items: [...document.querySelectorAll("#app-pop .grow b")].map((b) => b.textContent),
  hint: (document.querySelector("#hint") || {}).textContent || "",
  lifting: document.documentElement.classList.contains("lifting"),
  pressed: document.querySelectorAll(".touch-press").length,
}));
const item = (page, label) => page.evaluate((label) => {
  const el = [...document.querySelectorAll("#app-pop .grow")].find((e) => e.textContent.trim() === label);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, label);
const order = (page) => page.evaluate(() => [...document.querySelectorAll("#grid .app .label")].map((l) => l.textContent));
const launched = (page) => page.evaluate(() => window.launched || []);
const YT = "com.google.android.youtube.tv", NF = "com.netflix.ninja";

try {
  // ---- 1 and 2. the dock
  {
    const { page, down, move, up, tap, close } = await open("?mock=1");
    let t = await tile(page, "YouTube");
    ok(!!t, "the dock has a YouTube tile");
    await down(t.x, t.y);
    await page.waitForTimeout(150);
    ok((await menu(page)).pressed === 1, "the tile looks pressed while the finger is down");
    await page.waitForTimeout(750);
    let m = await menu(page);
    ok(m.on, "a held finger opens the app's menu while the finger is still down");
    ok(m.items[0] === "Move" && m.items.indexOf("Hide from home") > 0, "the menu is Move, Hide from home, ... (" + m.items.join(", ") + ")");
    ok(/^Tap what you want/.test(m.hint), "the hint is for a finger (" + m.hint + ")");
    ok(m.pressed === 0, "the pressed look goes when the menu opens");
    ok((await launched(page)).length === 0, "nothing opens while the finger is down");
    await up();
    await page.waitForTimeout(350);
    m = await menu(page);
    ok(m.on, "the menu stays when the finger lifts");
    ok((await launched(page)).length === 0, "lifting the finger does not open the app");

    // Move: the app is picked up, and a tap on another tile puts it down there
    let it = await item(page, "Move");
    await tap(it.x, it.y);
    m = await menu(page);
    ok(!m.on && m.lifting, "Move closes the menu and picks the app up");
    t = await tile(page, "Netflix");
    await tap(t.x, t.y);
    let o = await order(page);
    ok(o.indexOf("YouTube") === o.indexOf("Netflix") + 1, "the app is where the finger put it down (" + o.slice(0, 4).join(", ") + ")");
    ok(!(await menu(page)).lifting, "and it is put down");

    // a tap beside the menu closes it
    t = await tile(page, "YouTube");
    await down(t.x, t.y); await page.waitForTimeout(900); await up(); await page.waitForTimeout(300);
    ok((await menu(page)).on, "the menu opens again");
    await tap(640, 160);
    m = await menu(page);
    ok(!m.on && !m.lifting, "a tap beside the menu closes it");
    ok((await launched(page)).length === 0, "and opens nothing");

    // a tap opens the app
    t = await tile(page, "YouTube");
    await tap(t.x, t.y);
    ok(JSON.stringify(await launched(page)) === JSON.stringify([YT]), "a tap opens the app (" + JSON.stringify(await launched(page)) + ")");
    ok(!(await menu(page)).on, "a tap opens no menu");

    // a finger that wanders while it is held
    t = await tile(page, "Netflix");
    await down(t.x, t.y);
    await page.waitForTimeout(100); await move(t.x + 8, t.y + 5);
    await page.waitForTimeout(100); await move(t.x + 16, t.y + 9);
    await page.waitForTimeout(100); await move(t.x + 20, t.y + 12);
    await page.waitForTimeout(600);
    ok((await menu(page)).on, "a finger that wanders 20 px while it is held still opens the menu");
    await up(); await page.waitForTimeout(300);
    await tap(640, 160);
    ok(!(await menu(page)).on, "and a tap beside it closes it");

    // a tap that slides further than the browser's own idea of a tap (so it sends no click) is still a tap,
    // once. Sent from inside the page, so the touch lasts a moment however slow the machine is.
    await page.evaluate(() => { window.launched = []; });
    t = await tile(page, "YouTube");
    await page.evaluate(([x, y]) => {
      const mk = (type, cx, cy) => new PointerEvent(type, { pointerType: "touch", pointerId: 7, isPrimary: true, clientX: cx, clientY: cy, bubbles: true, cancelable: true });
      window.dispatchEvent(mk("pointerdown", x, y));
      window.dispatchEvent(mk("pointermove", x + 10, y + 4));
      window.dispatchEvent(mk("pointermove", x + 20, y + 8));
      window.dispatchEvent(mk("pointerup", x + 20, y + 8));
    }, [t.x, t.y]);
    await page.waitForTimeout(600);
    ok(JSON.stringify(await launched(page)) === JSON.stringify([YT]), "a tap that slides 20 px opens the app once (" + JSON.stringify(await launched(page)) + ")");
    ok(!(await menu(page)).on, "and opens no menu");

    // Settings stays put
    t = await tile(page, "Settings");
    await down(t.x, t.y); await page.waitForTimeout(900);
    m = await menu(page);
    ok(!m.on && !m.lifting, "a held finger on Settings opens no menu");
    await up(); await page.waitForTimeout(300);
    ok(/stays (put|where it is)/i.test((await menu(page)).hint), "and says it stays put (" + (await menu(page)).hint + ")");
    await close();
  }

  // ---- 3. the Classic look
  {
    const { page, down, up, close } = await open("?mock=1&look=classic");
    const t = await tile(page, "YouTube");
    ok(!!t, "Classic: the dock has a YouTube tile");
    if (t) {
      await down(t.x, t.y); await page.waitForTimeout(900);
      const m = await menu(page);
      ok(m.on && m.items[0] === "Move", "Classic: a held finger opens the app's menu (" + m.items.join(", ") + ")");
      await up(); await page.waitForTimeout(300);
    }
    await close();
  }

  // ---- 4. a design from Couch TV Studio
  {
    const design = { v: 1, background: { colour: "#26303f" }, objects: [
      { id: "f", type: "widget", kind: "folder", x: 1300, y: 660, w: 560, h: 360, opts: { label: "Apps", apps: ["youtube", "netflix", "stan", "iview"] } },
      { id: "c", type: "widget", kind: "clock", x: 80, y: 100, w: 800, h: 480, opts: {} }
    ] };
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(BASE + "?mock=1&reset=1");
    await page.evaluate((d) => { localStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); }, design);
    await page.goto(BASE + "?mock=1&design=local");
    await page.waitForFunction(() => document.querySelector('.cw-o[data-obj="f"] .cw') && window.CouchDesign && window.CouchDesign.nav);
    await page.waitForTimeout(800);
    const cdp = await ctx.newCDPSession(page);
    const down = (x, y) => cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    const move = (x, y) => cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    const up = () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const tap = async (x, y) => { await down(x, y); await page.waitForTimeout(50); await up(); await page.waitForTimeout(450); };
    const mid = (sel, text) => page.evaluate(([sel, text]) => {
      const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.trim() === text);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, [sel, text]);
    const sheet = () => page.evaluate(() => {
      const s = document.querySelector(".cw-sheet");
      return s ? { menu: s.classList.contains("cw-msheet"), title: (s.querySelector("h2") || {}).textContent, rows: [...s.querySelectorAll(".cw-menu > *, .cw-sheet-apps > *")].map((r) => r.textContent.trim()) } : null;
    });
    const folder = () => page.evaluate(() => [...document.querySelectorAll('.cw-o[data-obj="f"] [data-act="app"]')].map((e) => e.getAttribute("data-arg")));
    const focus = () => page.evaluate(() => window.CouchDesign.nav.current());

    // a tap opens the app under the finger, not the one the remote was on
    await page.evaluate(() => window.CouchDesign.nav.focus("c", -1));
    let a = await page.evaluate(() => { const el = document.querySelectorAll('.cw-o[data-obj="f"] [data-act="app"]')[2]; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, arg: el.getAttribute("data-arg") }; });
    await tap(a.x, a.y);
    ok(JSON.stringify(await launched(page)) === JSON.stringify([a.arg]), "a design: a tap opens the app under the finger (" + JSON.stringify(await launched(page)) + ")");
    ok(JSON.stringify(await focus()) === JSON.stringify({ id: "f", i: 2 }), "and the remote's focus goes there (" + JSON.stringify(await focus()) + ")");

    // a held finger opens that widget's Hold OK menu
    a = await page.evaluate(() => { const el = document.querySelectorAll('.cw-o[data-obj="f"] [data-act="app"]')[0]; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await down(a.x, a.y); await page.waitForTimeout(900);
    let s = await sheet();
    ok(!!s && s.menu && s.title === "YouTube", "a design: a held finger opens the Hold OK menu of the app under it (" + (s && s.title) + ")");
    ok(!!s && ["Change app", "Move", "Remove from folder", "Add apps"].every((x) => s.rows.indexOf(x) >= 0), "with its rows (" + (s && s.rows.join(", ")) + ")");
    await up(); await page.waitForTimeout(350);
    ok(!!(await sheet()), "the menu stays when the finger lifts");
    ok((await launched(page)).length === 1, "and lifting the finger opens nothing");

    // a tap on a row does that row: Change app opens the picker, and a tap there picks that app
    let r = await mid(".cw-menu > *", "Change app");
    ok(!!r, "the menu has a Change app row");
    if (r) await tap(r.x, r.y);
    s = await sheet();
    ok(!!s && !s.menu && s.title === "Change app" && s.rows.indexOf("Spotify") >= 0, "a tap on Change app opens the picker (" + (s && s.title) + ")");
    r = await page.evaluate(() => { const el = [...document.querySelectorAll(".cw-sheet-apps > *")].find((e) => e.getAttribute("data-arg") === "com.spotify.tv.android"); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    ok(!!r, "the picker lists Spotify");
    if (r) {
      await tap(r.x, r.y);
      ok((await sheet()) === null, "a tap in the picker picks and closes it");
      ok((await folder())[0] === "com.spotify.tv.android", "the folder's first app is the one the finger picked (" + (await folder()).join(", ") + ")");
    }

    // a swipe moves the remote's focus
    await page.evaluate(() => window.CouchDesign.nav.focus("f", 0));
    ok(!(await sheet()), "no sheet is left open before the swipe");
    await down(640, 700);
    for (let k = 1; k <= 6; k++) { await page.waitForTimeout(30); await move(640, 700 - k * 40); }
    await up(); await page.waitForTimeout(400);
    ok((await focus()).id !== "f", "a design: a swipe moves the remote's focus (" + JSON.stringify(await focus()) + ")");
    ok((await launched(page)).length === 1, "a swipe opens nothing");
    ok(errors.length === 0, "no page errors (" + errors.join(" | ") + ")");
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(fails.length ? "FAILED " + fails.length + ", passed " + n : "touch hold: " + n + " checks passed");
process.exit(fails.length ? 1 : 0);
