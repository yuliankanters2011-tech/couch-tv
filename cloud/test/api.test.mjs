// The Worker's whole job, asked of a running copy (wrangler dev, or a deployed one):
//   cd cloud && cp .dev.vars.example .dev.vars
//   cd cloud && wrangler d1 execute couch-tv-cloud --local --file=schema.sql && wrangler dev --local
//   node cloud/test/api.test.mjs            (CLOUD_URL=http://127.0.0.1:8787 by default)
// Without a copy that answers it says SKIP and ends well, like the browser tests without Playwright.
import { randomBytes } from "node:crypto";

const BASE = (process.env.CLOUD_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
let passed = 0;
const fails = [];
const ok = (c, m) => { if (c) passed++; else { fails.push(m); console.log("FAIL " + m); } };
const eq = (a, b, m) => ok(a === b, m + " (got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b) + ")");
const key = () => randomBytes(32).toString("base64url");
// every run comes from an address of its own, so the limits a copy keeps for an address start empty
const IP = "10." + [...crypto.getRandomValues(new Uint8Array(3))].join(".");

async function call(method, path, { body, token, origin } = {}) {
  const h = { "CF-Connecting-IP": IP };
  if (body !== undefined) h["content-type"] = "application/json";
  if (token) h.authorization = "Bearer " + token;
  if (origin) h.origin = origin;
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not JSON (a design on its way) */ }
  return { status: r.status, json, text, headers: r.headers };
}

try { await fetch(BASE + "/v1/health"); } catch (e) { console.log("SKIP: no Worker at " + BASE + " (start it with: cd cloud && wrangler dev --local)"); process.exit(0); }

// ---- health and CORS
let r = await call("GET", "/v1/health");
eq(r.status, 200, "health answers");
eq(r.headers.get("access-control-allow-origin"), "*", "the store's answers may be read from anywhere");
r = await call("OPTIONS", "/v1/account/tvs", { origin: "https://yuliankanters2011-tech.github.io" });
eq(r.status, 204, "a preflight is answered");
eq(r.headers.get("access-control-allow-origin"), "https://yuliankanters2011-tech.github.io", "the site may use an account");
r = await call("OPTIONS", "/v1/account/tvs", { origin: "https://someone.else.example" });
eq(r.headers.get("access-control-allow-origin"), null, "another site may not");
r = await call("GET", "/v1/account/tvs", { origin: "https://someone.else.example" });
eq(r.status, 401, "an account needs its session");

// ---- an account
const email = "test-" + key().slice(0, 12) + "@example.com", pw = key(), name = "Test";
r = await call("POST", "/v1/auth/signup", { body: { email, password_key: pw, name } });
eq(r.status, 201, "sign up");
const token = r.json && r.json.token;
ok(token && /^[A-Za-z0-9_-]{43}$/.test(token), "sign up gives a session token");
eq(r.json.account.email, email.toLowerCase(), "the account's email (kept in small letters)");
r = await call("POST", "/v1/auth/signup", { body: { email, password_key: key(), name } });
eq(r.status, 409, "the same email cannot sign up twice");
r = await call("POST", "/v1/auth/signup", { body: { email: "not-an-email", password_key: pw } });
eq(r.status, 400, "an address that is not an email is refused");
r = await call("POST", "/v1/auth/signup", { body: { email: "x@example.com", password_key: "short" } });
eq(r.status, 400, "a password key of the wrong shape is refused");
r = await call("POST", "/v1/auth/login", { body: { email, password_key: key() } });
eq(r.status, 401, "a wrong password is refused");
r = await call("POST", "/v1/auth/login", { body: { email: "nobody-" + email, password_key: pw } });
eq(r.status, 401, "an unknown address is refused the same way");
r = await call("POST", "/v1/auth/login", { body: { email: email.toUpperCase(), password_key: pw } });
eq(r.status, 200, "log in (the address in capitals is the same account)");
const token2 = r.json.token;
r = await call("GET", "/v1/auth/me", { token: token2 });
eq(r.status, 200, "the session works");
eq(r.json.account.name, name, "the account's name");
r = await call("GET", "/v1/auth/me", { token: token2 + "x" });
eq(r.status, 401, "a made up token is refused");

// ---- a TV asks to be linked, the account says yes, the TV gets its link
r = await call("POST", "/v1/tv/link/start", { body: { tv: { v: "0.13.33", mem: 2048, profile: { platform: "Android TV", model: "Tablet" } } } });
eq(r.status, 200, "a TV asks to be linked");
const userCode = r.json.user_code, deviceCode = r.json.device_code;
ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(userCode), "the code on the TV looks like ABCD-EFGH (" + userCode + ")");
ok(/^[A-Za-z0-9_-]{43}$/.test(deviceCode), "the device code is long enough to be a secret");
ok(new RegExp("^https://.*/app/#link=" + userCode + "$").test(r.json.verify), "the TV is given the site's app with the code in it (" + r.json.verify + ")");
r = await call("POST", "/v1/tv/link/poll", { body: { device_code: deviceCode } });
eq(r.json.pending, true, "before the account says yes the TV waits");
r = await call("POST", "/v1/account/tvs/link", { token, body: { user_code: "ZZZZ-ZZZZ", name: "Woonkamer" } });
eq(r.status, 404, "a code that is not on a TV is refused");
r = await call("POST", "/v1/account/tvs/link", { body: { user_code: userCode, name: "Woonkamer" } });
eq(r.status, 401, "linking a TV needs a session");
r = await call("POST", "/v1/account/tvs/link", { token, body: { user_code: userCode.toLowerCase().replace("-", " "), name: "Woonkamer" } });
eq(r.status, 201, "the account links the TV (any case, with or without the dash)");
const tvId = r.json.tv.id;
r = await call("POST", "/v1/account/tvs/link", { token, body: { user_code: userCode, name: "Woonkamer" } });
eq(r.status, 404, "a code can be used once");
r = await call("POST", "/v1/tv/link/poll", { body: { device_code: deviceCode } });
eq(r.status, 200, "the TV polls again");
const link = r.json.link;
ok(/^[A-Za-z0-9_-]{43}$/.test(link), "the TV gets a link of its own");
eq(r.json.tv_id, tvId, "the link belongs to the TV the account made");
r = await call("POST", "/v1/tv/link/poll", { body: { device_code: deviceCode } });
eq(r.json.link, link, "a poll whose answer got lost gives the same link");
r = await call("POST", "/v1/tv/link/poll", { body: { device_code: key() } });
eq(r.status, 404, "an unknown device code is refused");
r = await call("GET", "/v1/tv/inbox", { token });
eq(r.status, 401, "an account's session is not a TV's link");
r = await call("GET", "/v1/tv/inbox", { token: link });
eq(r.status, 200, "the TV's inbox");
eq(JSON.stringify(r.json.items), "[]", "the inbox is empty to start with");

// ---- designs: kept as text, also when they are big or hold a letter outside the basic plane
const big = "x".repeat(300000);
const designText = JSON.stringify({ v: 1, background: { colour: "#102030" }, note: big, emoji: "😀".repeat(60000), objects: [{ id: "a", type: "text", text: "Hoi", x: 10, y: 20 }] });
ok(designText.length > 3 * 32000, "the test design spans several pieces (" + designText.length + " characters)");
r = await call("POST", "/v1/account/designs", { token, body: { title: "Avond", design: designText } });
eq(r.status, 201, "save a design");
const designId = r.json.design.id;
eq(r.json.design.size, designText.length, "its size is kept");
r = await call("GET", "/v1/account/designs", { token });
eq(r.json.designs.length, 1, "the account lists its design");
eq(r.json.designs[0].title, "Avond", "with its title");
r = await call("GET", "/v1/account/designs/" + designId, { token });
eq(r.json.design, designText, "the design comes back exactly as it went in");
r = await call("POST", "/v1/account/designs", { token, body: { title: "Kapot", design: "geen object" } });
eq(r.status, 400, "a design that is not an object is refused");
r = await call("PUT", "/v1/account/designs/" + designId, { token, body: { title: "Avond 2" } });
eq(r.status, 200, "rename a design");
r = await call("GET", "/v1/account/designs/" + designId, { token });
eq(r.json.title, "Avond 2", "the new title");
eq(r.json.design, designText, "the design itself is still whole after the rename");

// ---- the household's details
const homeInner = JSON.stringify({ people: [{ id: "p_abc123", name: "Ruby", kids: false, colour: "#ff8800", photo: null }], town: { name: "Dongen", lat: 51.62, lon: 4.94 }, wifi: { name: "Gasten", password: "geheim" } });
r = await call("GET", "/v1/account/home", { token });
eq(r.json.rev, 0, "a new account has no home details yet");
r = await call("PUT", "/v1/account/home", { token, body: { home: homeInner } });
eq(r.status, 200, "save the home details");
eq(r.json.rev, 1, "the first version is 1");
r = await call("PUT", "/v1/account/home", { token, body: { home: homeInner } });
eq(r.json.rev, 2, "every save is a new version");
r = await call("GET", "/v1/account/home", { token });
eq(r.json.home, homeInner, "the home details come back as they went in");
r = await call("PUT", "/v1/account/home", { token, body: { home: '{"rev":9,"people":[]}' } });
eq(r.status, 400, "the account cannot set the pack's version itself");
r = await call("PUT", "/v1/account/home", { token, body: { home: "geen object" } });
eq(r.status, 400, "home details that are not an object are refused");

// ---- a linked TV asks for the household's details itself (GET /v1/tv/home): no design needed
r = await call("GET", "/v1/tv/home", { token });
eq(r.status, 401, "an account's session is not a TV's link (home)");
r = await call("GET", "/v1/tv/home", { token: link });
eq(r.status, 200, "the TV asks for the household's details");
eq(r.json.rev, 2, "the version the account is at");
ok(r.json.home && r.json.home.v === 1 && r.json.home.rev === 2 && typeof r.json.home.at === "string", "the pack carries the server's own three fields");
eq(JSON.stringify(r.json.home.people), JSON.stringify([{ id: "p_abc123", name: "Ruby", kids: false, colour: "#ff8800", photo: null }]), "with the people");
eq(r.json.home.town.name, "Dongen", "the town");
eq(r.json.home.wifi.password, "geheim", "and the guest Wi-Fi");
eq(Object.keys(r.json.home).sort().join(","), "at,people,rev,town,v,wifi", "and nothing else while the account has no photos or app order");
r = await call("PUT", "/v1/account/home", { token, body: { home: homeInner } });
eq(r.json.rev, 3, "a change on the site is a new version");
r = await call("GET", "/v1/tv/home", { token: link });
eq(r.json.rev, 3, "and the TV is told the new version at its next look");

// ---- send the design to the TV; the TV's page fetches it with the code
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token, body: { design_id: designId } });
eq(r.status, 201, "send the design to the TV");
const code = r.json.send.code;
ok(/^CTV1-[A-Za-z0-9_-]{43}$/.test(code), "the send has a CTV1 code the TV understands");
r = await call("GET", "/v1/tv/inbox", { token: link });
eq(r.json.items.length, 1, "the TV's inbox holds the send");
eq(r.json.items[0].code, code, "with the code");
eq(r.json.items[0].title, "Avond 2", "and the design's title");
r = await call("POST", "/v1/designs/fetch", { body: { code, tv: { v: "0.13.33", mem: 2048 } } });
eq(r.status, 200, "the TV's page fetches the design");
ok(r.text.startsWith('{"design":') && r.text.endsWith("}"), "the answer is one JSON object");
let got = JSON.parse(r.text);
eq(JSON.stringify(got.design), designText, "the design is the one that was sent");
ok(got.home && got.home.v === 1 && got.home.rev === 3, "the home pack comes with it (version 1, rev 3)");
eq(JSON.stringify(got.home.people), JSON.stringify([{ id: "p_abc123", name: "Ruby", kids: false, colour: "#ff8800", photo: null }]), "with the people");
eq(got.home.town.name, "Dongen", "and the town");
eq(got.home.wifi.password, "geheim", "and the guest Wi-Fi");
eq(Object.keys(got.home).sort().join(","), "at,people,rev,town,v,wifi", "the pack holds the household's fields and the server's own three");
r = await call("GET", "/v1/tv/inbox", { token: link });
eq(r.json.items.length, 0, "the send is gone from the inbox once it is fetched");
r = await call("POST", "/v1/designs/fetch", { body: { code } });
eq(r.status, 200, "the code still works for the design");
got = JSON.parse(r.text);
eq(JSON.stringify(got.design), designText, "the same design");
eq(got.home, undefined, "the home pack is handed over once");
r = await call("POST", "/v1/designs/fetch", { body: { code: "CTV1-" + key() } });
eq(r.status, 404, "a made up code finds nothing");
r = await call("POST", "/v1/designs/fetch", { body: { code: "ABCDE-FGHJK" } });
eq(r.status, 404, "a short share code finds nothing here");

// ---- what the account sees
r = await call("GET", "/v1/account/tvs", { token });
eq(r.json.tvs.length, 1, "the account has one TV");
eq(r.json.tvs[0].name, "Woonkamer", "with its name");
eq(r.json.tvs[0].pending.length, 0, "nothing waits for it");
ok(r.json.tvs[0].last_send && r.json.tvs[0].last_send.fetched_at > 0, "the last send shows that the TV fetched it");
ok(r.json.tvs[0].profile && r.json.tvs[0].profile.model === "Tablet" && r.json.tvs[0].profile.mem === 2048 && r.json.tvs[0].profile.sdk === undefined,
  "what the TV says about itself is kept (the model and the memory, nothing else)");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { name: "Tablet in de keuken", settings: { apps: { order: ["netflix", "youtube", "com.example.app"], hidden: ["prime"] } } } });
eq(r.status, 200, "the TV's own settings: the order of its apps and the ones kept out of sight");
eq(JSON.stringify(r.json.settings), '{"home":true,"photos":true,"apps":{"order":["netflix","youtube","com.example.app"],"hidden":["prime"]}}', "kept as given");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { settings: { apps: { order: ["netflix", "bad id!"] }, home: false, junk: 1 } } });
eq(JSON.stringify(r.json.settings), '{"home":false,"photos":true,"apps":{"order":["netflix"]}}', "what is not an app name is left out");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { settings: { home: true } } });
eq(JSON.stringify(r.json.settings), '{"home":true,"photos":true}', "and the apps can be taken off again");
r = await call("GET", "/v1/account/tvs", { token });
eq(r.json.tvs[0].name, "Tablet in de keuken", "the new name");
eq(r.status, 200, "rename the TV");
r = await call("GET", "/v1/account/tvs", { token });
eq(r.json.tvs[0].name, "Tablet in de keuken", "the new name");

// ---- photo albums: a link that carries a signature, the picture itself
const JPEG = "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
r = await call("GET", "/v1/account/photos", { token });
eq(JSON.stringify(r.json.albums), "[]", "a new account has no albums");
r = await call("POST", "/v1/account/albums", { token, body: { name: "Vakantie" } });
eq(r.status, 201, "make an album");
const album = r.json.album.id;
ok(/^[0-9a-f-]{36}$/.test(album), "an album has a UUID");
r = await call("POST", "/v1/account/photos", { token, body: { album, taken: "2026-07-14", image: JPEG } });
eq(r.status, 201, "add a photo");
const photo = r.json.photo.id;
ok(/^[0-9a-f]{24}$/.test(photo), "a photo has a 24 character id");
r = await call("POST", "/v1/account/photos", { token, body: { album, image: "data:image/jpeg;base64," + JPEG } });
eq(r.status, 201, "the same picture with its data: prefix");
r = await call("POST", "/v1/account/photos", { token, body: { album, image: "R0lGODlhAQABAAAAACw=" } });
eq(r.status, 415, "a picture that is not a JPEG is refused");
r = await call("POST", "/v1/account/photos", { token, body: { album: "00000000-0000-0000-0000-000000000000", image: JPEG } });
eq(r.status, 404, "a photo needs an album of the account");
r = await call("GET", "/v1/account/photos", { token });
eq(r.json.albums.length, 1, "one album");
eq(r.json.albums[0].photos.length, 2, "with two photos");
const photoUrl = r.json.albums[0].photos[0].url;
ok(/^https?:\/\/[^/]+\/storage\/v1\/object\/sign\/tvd-photos\/[0-9a-f-]{36}\/[0-9a-f]{24}\.jpg\?token=[A-Za-z0-9._-]+$/.test(photoUrl), "a photo's link has the shape a TV accepts: " + photoUrl);
let img = await fetch(photoUrl);
eq(img.status, 200, "the link gives the picture");
eq(img.headers.get("content-type"), "image/jpeg", "as a JPEG");
eq(img.headers.get("access-control-allow-origin"), "*", "that a page may show");
const bytes = new Uint8Array(await img.arrayBuffer());
ok(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff, "and it is the JPEG that was put in");
img = await fetch(photoUrl.replace(/token=([A-Za-z0-9._-]+)/, (m, t) => "token=" + t.slice(0, -1) + (t.slice(-1) === "A" ? "B" : "A")));
eq(img.status, 404, "a link with a changed signature gives nothing");
img = await fetch(photoUrl.replace(/\/[0-9a-f]{24}\.jpg/, "/" + "0".repeat(24) + ".jpg"));
eq(img.status, 404, "nor a link to another picture");
img = await fetch(photoUrl.split("?")[0]);
eq(img.status, 404, "nor the link without its signature");
r = await call("PATCH", "/v1/account/photos/" + photo, { token, body: { taken: "2026-07-15" } });
eq(r.status, 200, "the day a photo was taken can be set");

// ---- which design a TV gets, and what comes with it
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { design_id: designId } });
eq(r.status, 200, "choose the design for the TV");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { design_id: "d_nothing" } });
eq(r.status, 404, "a design that is not the account's cannot be chosen");
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token, body: {} });
eq(r.status, 201, "send the TV its design (no need to name it again)");
eq(r.json.send.home, true, "the household's details come with it");
const code3 = r.json.send.code;
r = await call("POST", "/v1/designs/fetch", { body: { code: code3 } });
got = JSON.parse(r.text);
ok(got.home && got.home.photos && got.home.photos.albums.length === 1, "the pack holds the photo album");
eq(got.home.photos.albums[0].name, "Vakantie", "with its name");
eq(got.home.photos.albums[0].photos.length, 2, "and both photos");
ok(/^https:\/\//.test(got.home.photos.albums[0].photos[0].url) || /^http:\/\/127/.test(got.home.photos.albums[0].photos[0].url), "each with a signed link");
r = await call("GET", "/v1/account/tvs", { token });
eq(r.json.tvs[0].design_id, designId, "the TV remembers which design it gets");
r = await call("GET", "/v1/tv/home", { token: link });
eq(r.status, 200, "the TV asks for the household's details again");
ok(r.json.home && r.json.home.photos && r.json.home.photos.albums.length === 1 && r.json.home.photos.albums[0].photos.length === 2, "the pack it gets holds the photo album");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { settings: { photos: false, apps: { order: ["netflix", "youtube"] } } } });
eq(r.status, 200, "this TV gets no photos, and its apps in a set order");
r = await call("GET", "/v1/tv/home", { token: link });
eq(r.json.home.photos, undefined, "the pack for that TV has no photos");
ok(r.json.home.people && r.json.home.town, "but the people and the town");
eq(JSON.stringify(r.json.home.tv), '{"apps":{"order":["netflix","youtube"]}}', "and this TV's own app order");
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token, body: {} });
const code4 = r.json.send.code;
r = await call("POST", "/v1/designs/fetch", { body: { code: code4 } });
got = JSON.parse(r.text);
eq(got.home.photos, undefined, "the pack for that TV has no photos");
ok(got.home.people && got.home.town, "but the people and the town");
eq(JSON.stringify(got.home.tv), '{"apps":{"order":["netflix","youtube"]}}', "and this TV's own app order");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { settings: { home: false } } });
r = await call("GET", "/v1/tv/home", { token: link });
eq(r.json.home, null, "a TV that gets no household details is given none when it asks");
eq(r.json.rev, 3, "but is told which version the account is at");
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token, body: {} });
const code5 = r.json.send.code;
r = await call("POST", "/v1/designs/fetch", { body: { code: code5 } });
got = JSON.parse(r.text);
eq(got.home, undefined, "a TV that gets no household details is sent the design alone");
r = await call("PATCH", "/v1/account/tvs/" + tvId, { token, body: { settings: { home: true, photos: true }, design_id: null } });
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token, body: {} });
eq(r.status, 404, "a TV with no design chosen is not sent anything");
r = await call("GET", "/v1/account/sends", { token });
ok(r.json.sends.length === 4 && r.json.sends.every((x) => x.tv_name === "Tablet in de keuken" && x.title === "Avond 2" && x.fetched_at > 0),
  "the account's sends, each with the TV's name and the time the TV fetched it");
const takenBack = r.json.sends[0].id;
r = await call("DELETE", "/v1/account/sends/" + takenBack, { token });
eq(r.status, 200, "a send can be taken back");
r = await call("POST", "/v1/designs/fetch", { body: { code: "CTV1-" + takenBack } });
eq(r.status, 404, "and then its code finds nothing");

// ---- a second account sees nothing of the first
const email2 = "other-" + key().slice(0, 12) + "@example.com";
r = await call("POST", "/v1/auth/signup", { body: { email: email2, password_key: key(), name: "Buur" } });
const tokenB = r.json.token;
r = await call("GET", "/v1/account/designs/" + designId, { token: tokenB });
eq(r.status, 404, "another account cannot read a design");
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token: tokenB, body: { design_id: designId } });
eq(r.status, 404, "nor send to its TV");
r = await call("DELETE", "/v1/account/tvs/" + tvId, { token: tokenB });
eq(r.status, 404, "nor remove it");
r = await call("GET", "/v1/account/tvs", { token: tokenB });
eq(r.json.tvs.length, 0, "the second account has no TVs");
r = await call("GET", "/v1/account/photos", { token: tokenB });
eq(JSON.stringify(r.json.albums), "[]", "nor its photos");
r = await call("POST", "/v1/account/photos", { token: tokenB, body: { album, image: JPEG } });
eq(r.status, 404, "nor add one to its album");
r = await call("DELETE", "/v1/account/photos/" + photo, { token: tokenB });
eq(r.status, 404, "nor delete one");
r = await call("PATCH", "/v1/account/albums/" + album, { token: tokenB, body: { name: "Van mij" } });
eq(r.status, 404, "nor rename its album");
r = await call("DELETE", "/v1/account/albums/" + album, { token: tokenB });
eq(r.status, 404, "nor delete it");

// ---- wiping the home details: the next send says so
r = await call("DELETE", "/v1/account/home", { token });
eq(r.status, 200, "wipe the home details");
r = await call("POST", "/v1/account/tvs/" + tvId + "/send", { token, body: { design_id: designId } });
const code2 = r.json.send.code;
r = await call("POST", "/v1/designs/fetch", { body: { code: code2 } });
got = JSON.parse(r.text);
ok(got.home && got.home.wipe === true && got.home.rev === 4, "the next send tells the TV to forget the account's details");
r = await call("GET", "/v1/tv/home", { token: link });
ok(r.json.home && r.json.home.wipe === true && r.json.home.rev === 4 && r.json.home.people === undefined, "and a TV that asks for them is told the same");

// ---- the TV unlinks itself; the account can remove it too
r = await call("POST", "/v1/tv/leave", { token: link });
eq(r.status, 200, "the TV unlinks itself");
r = await call("GET", "/v1/tv/inbox", { token: link });
eq(r.status, 401, "the old link is dead");
r = await call("GET", "/v1/account/tvs", { token });
eq(r.json.tvs.length, 0, "the account no longer has the TV");
r = await call("POST", "/v1/tv/link/start", { body: {} });
const again = r.json;
r = await call("POST", "/v1/account/tvs/link", { token, body: { user_code: again.user_code, name: "Nieuw" } });
eq(r.status, 201, "the same TV can be linked again with a new code");
r = await call("POST", "/v1/tv/link/poll", { body: { device_code: again.device_code } });
const link2 = r.json.link;
ok(link2 && link2 !== link, "and gets a new link");
r = await call("POST", "/v1/tv/leave", { token: link2 });
eq(r.status, 200, "unlink again");

// ---- passwords and the end of an account
r = await call("POST", "/v1/auth/password", { token, body: { old_key: key(), new_key: key() } });
eq(r.status, 401, "changing the password needs the old one");
const pw2 = key();
r = await call("POST", "/v1/auth/password", { token, body: { old_key: pw, new_key: pw2 } });
eq(r.status, 200, "change the password");
r = await call("POST", "/v1/auth/login", { body: { email, password_key: pw } });
eq(r.status, 401, "the old password no longer works");
r = await call("POST", "/v1/auth/login", { body: { email, password_key: pw2 } });
eq(r.status, 200, "the new one does");
r = await call("POST", "/v1/auth/logout", { token: r.json.token });
eq(r.status, 200, "log out");
r = await call("GET", "/v1/auth/me", { token: r.json.token });
eq(r.status, 401, "the session is gone");
r = await call("DELETE", "/v1/account", { token });
eq(r.status, 200, "delete the account");
r = await call("GET", "/v1/auth/me", { token });
eq(r.status, 401, "the account is gone");
r = await call("POST", "/v1/auth/login", { body: { email, password_key: pw2 } });
eq(r.status, 401, "and cannot log in");
img = await fetch(photoUrl);
eq(img.status, 404, "the links to its photos are dead too");
r = await call("GET", "/v1/nothing-here");
eq(r.status, 404, "an unknown address");

console.log(fails.length ? "FAILED " + fails.length + ", passed " + passed : "ok: " + passed + " checks");
process.exit(fails.length ? 1 : 0);
