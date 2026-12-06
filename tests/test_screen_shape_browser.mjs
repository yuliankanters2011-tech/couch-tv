// A design on a screen that is not 16:9, on the TV's own home page in a real browser (a 16:10 tablet
// is the one this was written for: its dock sat a tenth of the screen above the bottom).
// The design's 1920 x 1080 is fitted inside the screen, never cut off: the spare height is left at the
// top, so a dock at the bottom of the design is at the bottom of the screen, and the spare width of a
// very wide screen is split left and right. The hold OK menu and a widget's page cover the whole screen.
//  1. 1920 x 1080: drawn exactly as made.
//  2. 1920 x 1200 and 1280 x 800: the dock stands on the bottom of the screen.
//  3. 2560 x 1080: the whole design is on the screen, in the middle.
//  4. The size of the window changing moves it, without a new start.
//  5. A design of words only (the TV's own dock stays): its words stay off the dock.
//  6. The hold OK menu covers the whole screen, and a widget's page is in the middle of it.
// Needs Playwright (Chromium); without it the test says so and passes:
//   COUCHTV_PLAYWRIGHT=<a folder whose node_modules has playwright> node tests/test_screen_shape_browser.mjs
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

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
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
const near = (a, b, m) => ok(Math.abs(a - b) <= 1.5, m + " (got " + Math.round(a * 10) / 10 + ", wanted " + Math.round(b * 10) / 10 + ")");

// the Avond template's boxes: a clock, the weather, a line of words and the dock at the bottom
const CW = 1920 / 36, CH = 1080 / 20;
const box = (id, kind, x, y, w, hgt, extra) => Object.assign({ id, type: "widget", kind, x, y, w, h: hgt, size: Math.round(w / CW) + "x" + Math.round(hgt / CH) }, extra || {});
const WIDGETS = { v: 1, background: { colour: "#16202e", colour2: "#2b3a55", angle: 160 }, look: { ink: "#f4f1ea", accent: "#ffb454", icons: "line" }, objects: [
  box("klok", "tallclock", 107, 60, 853, 432, { style: { panel: "none" } }),
  box("weer", "weather", 1387, 60, 427, 432, { style: { panel: "glass" }, opts: { place: true } }),
  box("zin", "quote", 107, 594, 853, 216, { opts: { text: "Gezelligheid kent geen tijd" } }),
  box("dock", "dock", 80, 864, 1760, 160, { opts: { apps: ["netflix", "youtube", "spotify", "tvsettings"] } })
] };
// words only: the TV's own home stays under them, with its own dock
const WORDS = { v: 1, background: { colour: "#16202e" }, objects: [
  { id: "boven", type: "text", text: "Boven", x: 200, y: 200, size: 60 },
  { id: "onder", type: "text", text: "Onder", x: 200, y: 900, size: 60 }
] };

const browser = await chromium.launch();
try {
  const open = async (vw, vh, design, sel) => {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(ORIGIN + "/tv-home/web/qr.js");
    await page.evaluate((d) => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem("tvdesigner.design", JSON.stringify(d)); localStorage.setItem("couchtv.design.setupcard", "seen"); }, design);
    await page.goto(ORIGIN + "/tv-home/web/index.html?mock=1&ontv=1&design=local");
    await page.waitForFunction((s) => window.tv && window.CouchDesign && document.querySelector(s), sel, { timeout: 30000 });
    await page.waitForTimeout(900);   // the fonts, and the dock's no-go zone
    const rect = (q) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; }, q);
    return { ctx, page, errors, rect };
  };
  const inside = (r, vw, vh, m) => ok(r.x >= -1 && r.y >= -1 && r.r <= vw + 1 && r.b <= vh + 1, m + " (" + [r.x, r.y, r.r, r.b].map(Math.round).join(", ") + ")");

  // 1. a 16:9 screen
  {
    const { ctx, page, errors, rect } = await open(1920, 1080, WIDGETS, '.cd-o[data-obj="dock"]');
    const dock = await rect('.cd-o[data-obj="dock"]'), clock = await rect('.cd-o[data-obj="klok"]');
    near(dock.y, 860, "16:9: the dock where the design put it"); near(dock.b, 1020, "16:9: 60 px above the bottom");
    near(clock.y, 60, "16:9: the clock where the design put it");
    const layer = await rect("#cd-front");
    near(layer.x, 0, "16:9: the layer is not moved sideways"); near(layer.y, 0, "16:9: nor down"); near(layer.w, 1920, "16:9: and is the design's own size");
    ok(errors.length === 0, "16:9: no script error (" + errors.join(" | ") + ")");
    await ctx.close();
  }

  // 2. a 16:10 tablet: the dock stands on the bottom of the screen
  for (const [vw, vh] of [[1920, 1200], [1280, 800]]) {
    const u = vw / 1920, k = vw + "x" + vh;
    const { ctx, page, errors, rect } = await open(vw, vh, WIDGETS, '.cd-o[data-obj="dock"]');
    const dock = await rect('.cd-o[data-obj="dock"]'), clock = await rect('.cd-o[data-obj="klok"]'), quote = await rect('.cd-o[data-obj="zin"]'), weather = await rect('.cd-o[data-obj="weer"]');
    near(dock.b, vh - 60 * u, k + ": the dock's lower edge is 60 design pixels above the bottom of the screen");
    near(dock.y, vh - (1080 - 860) * u, k + ": the dock is the height the design gave it");
    near(dock.x, 80 * u, k + ": the dock starts where the design says");
    near(clock.y, (60 + (vh / u - 1080)) * u, k + ": the clock came down by the spare height");
    near(quote.y, (594 + (vh / u - 1080)) * u, k + ": the words came down by the same");
    near(weather.y, (60 + (vh / u - 1080)) * u, k + ": the weather too");
    [dock, clock, quote, weather].forEach((r, i) => inside(r, vw, vh, k + ": part " + (i + 1) + " is on the screen"));
    // the dock is not under the TV's own dock place: it sits where the TV's own dock would be
    const own = await rect("#grid");
    ok(dock.b > own.y && dock.y < own.b, k + ": the design's dock is at the height of the TV's own (" + Math.round(own.y) + " to " + Math.round(own.b) + ")");
    ok(errors.length === 0, k + ": no script error (" + errors.join(" | ") + ")");
    await ctx.close();
  }

  // 3. a very wide screen: all of it is on the screen, in the middle
  {
    const { ctx, page, errors, rect } = await open(2560, 1080, WIDGETS, '.cd-o[data-obj="dock"]');
    const dock = await rect('.cd-o[data-obj="dock"]'), clock = await rect('.cd-o[data-obj="klok"]'), weather = await rect('.cd-o[data-obj="weer"]');
    near(dock.y, 860, "wide: the dock at the height the design says"); near(dock.b, 1020, "wide: the dock is not cut off at the bottom");
    near(dock.x, 400, "wide: the dock is in the middle"); near(dock.r, 2160, "wide: the dock's right edge is on the screen");
    inside(clock, 2560, 1080, "wide: the clock is on the screen"); inside(weather, 2560, 1080, "wide: the weather is on the screen");
    ok(errors.length === 0, "wide: no script error (" + errors.join(" | ") + ")");
    await ctx.close();
  }

  // 4. the window changes shape while the design is showing
  {
    const { ctx, page, rect } = await open(1920, 1080, WIDGETS, '.cd-o[data-obj="dock"]');
    near((await rect('.cd-o[data-obj="dock"]')).b, 1020, "before: the dock 60 px above the bottom");
    await page.setViewportSize({ width: 1920, height: 1200 });
    await page.waitForTimeout(700);
    near((await rect('.cd-o[data-obj="dock"]')).b, 1140, "after: the dock moved down to the new bottom, without a new start");
    await page.setViewportSize({ width: 2560, height: 1080 });
    await page.waitForTimeout(700);
    const dock = await rect('.cd-o[data-obj="dock"]');
    near(dock.x, 400, "after: on a wide window the dock is in the middle"); near(dock.b, 1020, "after: and on the screen");
    await ctx.close();
  }

  // 5. words only, over the TV's own home and dock
  {
    const { ctx, page, errors, rect } = await open(1920, 1200, WORDS, '.cd-o[data-obj="boven"]');
    const top = await rect('.cd-o[data-obj="boven"]'), low = await rect('.cd-o[data-obj="onder"]');
    const grid = await rect("#grid"), tiles = await page.evaluate(() => { const b = [...document.querySelectorAll("#grid .app:not(.cd-free)")].map((e) => e.getBoundingClientRect()); return b.length ? { t: Math.min(...b.map((r) => r.top)) } : null; });
    near(top.y, 320, "words: one at 200 in the design is at 320 on the screen (the spare 120 is above it)");
    ok(tiles && low.b <= tiles.t + 1, "words: the one that would land on the dock is held above it (its bottom " + Math.round(low.b) + ", the dock starts at " + (tiles ? Math.round(tiles.t) : "?") + ")");
    ok(low.y >= 60 && low.b <= 1200, "words: and it is still on the screen");
    ok(grid.b > 1100 && await page.evaluate(() => getComputedStyle(document.getElementById("grid")).visibility !== "hidden"), "words: the TV's own dock is still there, at the bottom");
    ok(await page.evaluate(() => !document.documentElement.classList.contains("cd-wmode")), "words: the TV's own home was not replaced");
    ok(errors.length === 0, "words: no script error (" + errors.join(" | ") + ")");
    await ctx.close();
  }

  // 6. the hold OK menu and a widget's page, on a 16:10 screen and on a wide one
  for (const [vw, vh] of [[1920, 1200], [2560, 1080]]) {
    const k = vw + "x" + vh;
    const { ctx, page, rect } = await open(vw, vh, WIDGETS, '.cd-o[data-obj="dock"]');
    const nav = (fn, ...a) => page.evaluate(([f, args]) => window.CouchDesign.nav[f](...args), [fn, a]);
    await nav("move", 0, 1); await page.waitForTimeout(200);
    await page.keyboard.down("Enter"); await page.waitForTimeout(900); await page.keyboard.up("Enter");
    await page.waitForSelector(".cw-sheet", { timeout: 5000 });
    const sheet = await rect(".cw-sheet");
    near(sheet.x, 0, k + ": the menu starts at the left edge"); near(sheet.y, 0, k + ": and at the top");
    near(sheet.r, vw, k + ": the menu reaches the right edge"); near(sheet.b, vh, k + ": the menu reaches the bottom of the screen");
    await page.keyboard.press("Escape"); await page.waitForTimeout(500);
    ok(await page.evaluate(() => !document.querySelector(".cw-sheet")), k + ": Back closes the menu");
    await nav("move", 0, -1); await page.waitForTimeout(200);
    await nav("activate");
    await page.waitForSelector(".cwd-stage", { timeout: 5000 });
    await page.waitForTimeout(700);
    const stage = await rect(".cwd-stage"), panel = await rect(".cwd-panel");
    near(stage.x, (vw - 1920) / 2, k + ": the page's stage is in the middle"); near(stage.y, (vh - 1080) / 2, k + ": and in the middle");
    inside(panel, vw, vh, k + ": the widget's page is all on the screen");
    await ctx.close();
  }
  console.log("screen shape: " + n + " checks passed");
} finally {
  await browser.close();
  server.close();
}
