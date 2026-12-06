// Couch TV (this fork): the small server behind the fork's own site.
//
// GitHub Pages can only hand out files, so this Worker keeps what a site cannot: accounts, the TVs
// linked to them, designs, the household's details and photo albums, and the sends (a design on its way
// to a TV).
//
//   the site    -> /v1/auth/*, /v1/account/*           (Bearer: a session token)
//   a TV        -> /v1/tv/link/start, /v1/tv/link/poll  (no token yet: it asks to be linked)
//                  /v1/tv/inbox, /v1/tv/leave, /v1/tv/report   (Bearer: the TV's own link)
//   a TV's page -> /v1/designs/fetch                    (no token: the send's CTV1 code is the secret)
//   a TV        -> /storage/v1/object/sign/tvd-photos/...  (no token: a signed link to one photo)
//
// What keeps it inside the Workers Free plan (10 ms of CPU a request, 50 queries a request): a design
// and a home pack are kept as text and never parsed here, and a password never reaches the server. The
// browser turns the password into a 32 byte key (PBKDF2-SHA256, 600,000 times, see site/app/api.js); the
// server only hashes that key once more with a salt of its own. A leaked database is then as hard to
// crack as a 600,000 round PBKDF2 hash, and a login costs the server one SHA-256.
const ALPHA = "23456789ABCDEFGHJKMNPQRSTVWXYZ";   // the letters a code on a TV uses (no 0 1 I L O U)
const SESSION_TTL = 90 * 86400, LINK_TTL = 15 * 60, SEND_TTL = 30 * 86400, PHOTO_TTL = 3 * 365 * 86400;
const CHUNK = 32000;                              // one piece of a document: never more than 96 KB of UTF-8, so a statement stays under 100 KB
const MAX_DESIGN = 512 * 1024, MAX_HOME = 600 * 1024, MAX_BODY = 1536 * 1024;
const MAX_DESIGNS = 60, MAX_TVS = 20, MAX_TITLE = 60, MAX_NAME = 60;
const MAX_ALBUMS = 10, MAX_PHOTOS = 60, MAX_PHOTO = 400 * 1024, PACK_PHOTOS = 50;
const DUMMY_HASH = "s1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const enc = new TextEncoder();

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (code, message, status = 400) => new HttpError(status, code, message);

// ---------- small helpers ----------
function b64url(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s) {
  const b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
const unb64 = (s) => unb64url(String(s).replace(/\+/g, "-").replace(/\//g, "_"));
function rand(n = 32) { const u = new Uint8Array(n); crypto.getRandomValues(u); return b64url(u); }
function hex(n) { const u = new Uint8Array(n); crypto.getRandomValues(u); return [...u].map((x) => x.toString(16).padStart(2, "0")).join(""); }
async function sha256(text) { return b64url(await crypto.subtle.digest("SHA-256", enc.encode(text))); }
function concat(a, b) { const out = new Uint8Array(a.length + b.length); out.set(a, 0); out.set(b, a.length); return out; }
function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  if (typeof crypto.subtle.timingSafeEqual === "function") return crypto.subtle.timingSafeEqual(a, b);
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
const now = () => Math.floor(Date.now() / 1000);
const newId = (prefix) => prefix + "_" + rand(12);
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...extra } });
const text = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { "content-type": "application/json; charset=utf-8", ...extra } });
const plain = (o) => o && typeof o === "object" && !Array.isArray(o);

function cleanText(v, max) {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function cleanEmail(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s.length <= 254 && /^[^\s@<>]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : "";
}
const cleanKey = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : "");
function cleanUserCode(v) {
  const c = String(v || "").toUpperCase().replace(/[\s-]/g, "");
  return c.length === 8 && [...c].every((ch) => ALPHA.includes(ch)) ? c.slice(0, 4) + "-" + c.slice(4) : "";
}
function userCode() {
  const u = new Uint8Array(8);
  crypto.getRandomValues(u);
  const c = [...u].map((x) => ALPHA[x % ALPHA.length]).join("");
  return c.slice(0, 4) + "-" + c.slice(4);
}
const PKG = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
// what a TV says about itself (design-code.js tvReport: { v, mem, profile: { platform, sdk, memMb, res, model, apps } }):
// only those plain facts are kept, as text
function cleanProfile(v) {
  if (!plain(v)) return "";
  const p = plain(v.profile) ? v.profile : {};
  const out = {};
  if (typeof v.v === "string") out.v = v.v.slice(0, 20);
  if (typeof v.mem === "number") out.mem = v.mem;
  ["platform", "model", "res"].forEach((k) => { if (typeof p[k] === "string") out[k] = p[k].slice(0, 60); });
  if (typeof p.sdk === "number") out.sdk = p.sdk;
  if (Array.isArray(p.apps)) {
    const apps = p.apps.filter((a) => typeof a === "string" && a.length <= 200 && PKG.test(a)).slice(0, 300);
    if (apps.length) out.apps = apps;
  }
  const s = JSON.stringify(out);
  return s.length <= 12000 ? s : "";
}
const APP_ID = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/;
const cleanAppList = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && APP_ID.test(x)).slice(0, max) : []);
// a TV's own settings: whether it is handed the household's details and photos, and its apps (the order
// they sit in, the ones kept out of sight). Apps are named by catalogue id ("netflix") or by package.
function cleanTvSettings(v) {
  const o = plain(v) ? v : {}, apps = plain(o.apps) ? o.apps : {};
  const out = { home: o.home !== false, photos: o.photos !== false };
  const order = cleanAppList(apps.order, 40), hidden = cleanAppList(apps.hidden, 40);
  if (order.length) out.apps = { order };
  if (hidden.length) { out.apps = out.apps || {}; out.apps.hidden = hidden; }
  return JSON.stringify(out);
}
const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; } };
// the inner text of a JSON object: it must start with { and end with } (nothing else is stored)
function isObjectText(s) {
  const t = s.trim();
  return t.length > 1 && t.charCodeAt(0) === 123 && t.charCodeAt(t.length - 1) === 125;
}
function clientIp(req) { return req.headers.get("CF-Connecting-IP") || "local"; }
function siteUrl(env) {
  const u = (env.SITE_URL || "https://yuliankanters2011-tech.github.io/couch-tv/").trim();
  return u.endsWith("/") ? u : u + "/";
}

function corsHeaders(env, origin, path) {
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Vary": "Origin"
  };
  // asked by a TV's page from wherever it runs, or by a page showing a photo: the code or the signature
  // in the request is the whole secret
  if (path === "/v1/designs/fetch" || path === "/v1/health" || path.startsWith("/storage/")) { h["Access-Control-Allow-Origin"] = "*"; return h; }
  const o = origin.toLowerCase();
  if (env.DEV === "1" && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o)) { h["Access-Control-Allow-Origin"] = origin; return h; }
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (o && allowed.includes(o)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

async function body(req, max = 64 * 1024) {
  const t = await req.text();
  if (t.length > max) throw bad("too_large", "Dat is te groot.", 413);
  if (!t) return {};
  let j;
  try { j = JSON.parse(t); } catch (e) { throw bad("bad_json", "Het verzoek is niet goed gevormd."); }
  if (!plain(j)) throw bad("bad_json", "Het verzoek is niet goed gevormd.");
  return j;
}

// ---------- the database ----------
const one = (db, sql, ...p) => db.prepare(sql).bind(...p).first();
const all = (db, sql, ...p) => db.prepare(sql).bind(...p).all().then((r) => r.results || []);
const run = (db, sql, ...p) => db.prepare(sql).bind(...p).run();
// D1 takes at most 100 bound values a statement and a batch is one request: send it in pieces
async function inPieces(db, st) { for (let i = 0; i < st.length; i += 40) await db.batch(st.slice(i, i + 40)); }

// true when this key may make its request now; count: also count this one
async function throttle(db, key, limit, windowSecs, count = true) {
  const t = now();
  const row = await one(db, "SELECT n, reset_at FROM throttle WHERE key = ?", key);
  if (!row || row.reset_at <= t) {
    if (count) await run(db, "INSERT INTO throttle (key, n, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = 1, reset_at = excluded.reset_at", key, t + windowSecs);
    return true;
  }
  if (row.n >= limit) return false;
  if (count) await run(db, "UPDATE throttle SET n = n + 1 WHERE key = ?", key);
  return true;
}

function chunkText(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    let e = Math.min(s.length, i + CHUNK);
    if (e < s.length) { const c = s.charCodeAt(e - 1); if (c >= 0xd800 && c <= 0xdbff) e--; }   // never cut a letter in two
    out.push(s.slice(i, e));
    i = e;
  }
  return out.length ? out : [""];
}
async function putDoc(db, userId, kind, s) {
  const id = newId("doc"), parts = chunkText(s), t = now();
  const st = [db.prepare("INSERT INTO docs (id, user_id, kind, n, size, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, userId, kind, parts.length, s.length, t)];
  parts.forEach((p, i) => st.push(db.prepare("INSERT INTO doc_chunks (doc_id, i, body) VALUES (?, ?, ?)").bind(id, i, p)));
  await db.batch(st);
  return id;
}
async function getDoc(db, id) {
  const rows = await all(db, "SELECT body FROM doc_chunks WHERE doc_id = ? ORDER BY i", id);
  return rows.map((r) => r.body).join("");
}
function delDocSt(db, id) {
  if (!id) return [];
  return [db.prepare("DELETE FROM doc_chunks WHERE doc_id = ?").bind(id), db.prepare("DELETE FROM docs WHERE id = ?").bind(id)];
}
async function delDoc(db, id) { const st = delDocSt(db, id); if (st.length) await db.batch(st); }
async function copyDoc(db, from, userId, kind) {
  const to = newId("doc");
  await db.batch([
    db.prepare("INSERT INTO docs (id, user_id, kind, n, size, created_at) SELECT ?, ?, ?, n, size, ? FROM docs WHERE id = ?").bind(to, userId, kind, now(), from),
    db.prepare("INSERT INTO doc_chunks (doc_id, i, body) SELECT ?, i, body FROM doc_chunks WHERE doc_id = ?").bind(to, from)
  ]);
  return to;
}
function delSendSt(db, s) {
  return [
    db.prepare("DELETE FROM inbox WHERE send_id = ?").bind(s.id),
    ...delDocSt(db, s.design_doc),
    ...delDocSt(db, s.home_doc),
    db.prepare("DELETE FROM sends WHERE id = ?").bind(s.id)
  ];
}

// ---------- who is asking ----------
function bearer(req) {
  const m = /^Bearer ([A-Za-z0-9_-]{16,200})$/.exec((req.headers.get("Authorization") || "").trim());
  return m ? m[1] : "";
}
async function needUser(req, env) {
  const t = bearer(req);
  if (!t) throw bad("no_session", "Log eerst in.", 401);
  const u = await one(env.DB, "SELECT u.id, u.email, u.name, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?", await sha256(t), now());
  if (!u) throw bad("no_session", "Je bent uitgelogd. Log opnieuw in.", 401);
  return u;
}
async function needTv(req, env) {
  const t = bearer(req);
  if (!t) throw bad("unlinked", "Deze TV is niet gekoppeld.", 401);
  const tv = await one(env.DB, "SELECT * FROM tvs WHERE link_hash = ?", await sha256(t));
  if (!tv) throw bad("unlinked", "Deze TV is niet gekoppeld.", 401);
  return tv;
}
async function hashKey(key) {
  const salt = rand(16);
  const d = await crypto.subtle.digest("SHA-256", concat(unb64url(salt), unb64url(key)));
  return "s1$" + salt + "$" + b64url(d);
}
async function checkKey(stored, key) {
  const p = String(stored || "").split("$");
  if (p.length !== 3 || p[0] !== "s1") return false;
  let d;
  try { d = new Uint8Array(await crypto.subtle.digest("SHA-256", concat(unb64url(p[1]), unb64url(key)))); } catch (e) { return false; }
  return equalBytes(d, unb64url(p[2]));
}
async function newSession(db, userId) {
  const token = rand(32), t = now();
  await run(db, "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", await sha256(token), userId, t, t + SESSION_TTL);
  return token;
}
const accountOf = (u) => ({ id: u.id, email: u.email, name: u.name, created_at: u.created_at });

// ---------- an account ----------
async function signup(req, env) {
  const db = env.DB, t = now();
  if (!(await throttle(db, "signup:" + clientIp(req), 10, 3600))) throw bad("slow", "Te veel pogingen. Probeer het later opnieuw.", 429);
  const b = await body(req, 16 * 1024);
  const email = cleanEmail(b.email);
  if (!email) throw bad("bad_email", "Vul een geldig e-mailadres in.");
  const key = cleanKey(b.password_key);
  if (!key) throw bad("bad_password", "Het wachtwoord kon niet worden verwerkt. Probeer het opnieuw.");
  const name = cleanText(b.name, MAX_NAME);
  if (await one(db, "SELECT id FROM users WHERE email = ?", email)) throw bad("email_taken", "Dit e-mailadres heeft al een account. Log in.", 409);
  const uid = newId("u");
  try { await run(db, "INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)", uid, email, name, await hashKey(key), t); }
  catch (e) { throw bad("email_taken", "Dit e-mailadres heeft al een account. Log in.", 409); }
  return json({ token: await newSession(db, uid), account: { id: uid, email, name, created_at: t } }, 201);
}

async function login(req, env) {
  const db = env.DB;
  const b = await body(req, 16 * 1024);
  const email = cleanEmail(b.email), key = cleanKey(b.password_key);
  if (!(await throttle(db, "loginip:" + clientIp(req), 60, 900, false))) throw bad("slow", "Te veel pogingen. Probeer het later opnieuw.", 429);
  if (!email || !key || !(await throttle(db, "login:" + email, 8, 900, false))) throw bad("bad_login", "E-mailadres of wachtwoord klopt niet.", 401);
  const u = await one(db, "SELECT * FROM users WHERE email = ?", email);
  const ok = u ? await checkKey(u.password_hash, key) : (await checkKey(DUMMY_HASH, key), false);
  if (!ok) {
    await throttle(db, "loginip:" + clientIp(req), 60, 900);
    await throttle(db, "login:" + email, 8, 900);
    throw bad("bad_login", "E-mailadres of wachtwoord klopt niet.", 401);
  }
  await run(db, "DELETE FROM sessions WHERE expires_at <= ?", now());
  return json({ token: await newSession(db, u.id), account: accountOf(u) });
}

async function logout(req, env) {
  const t = bearer(req);
  if (t) await run(env.DB, "DELETE FROM sessions WHERE token_hash = ?", await sha256(t));
  return json({ ok: true });
}

async function changePassword(req, env) {
  const u = await needUser(req, env), db = env.DB;
  const b = await body(req, 16 * 1024);
  const oldKey = cleanKey(b.old_key), newKey = cleanKey(b.new_key);
  if (!oldKey || !newKey) throw bad("bad_password", "Het wachtwoord kon niet worden verwerkt. Probeer het opnieuw.");
  const row = await one(db, "SELECT password_hash FROM users WHERE id = ?", u.id);
  if (!(await checkKey(row && row.password_hash, oldKey))) throw bad("bad_login", "Je huidige wachtwoord klopt niet.", 401);
  await run(db, "UPDATE users SET password_hash = ? WHERE id = ?", await hashKey(newKey), u.id);
  return json({ ok: true });
}

async function deleteAccount(req, env) {
  const u = await needUser(req, env), db = env.DB;
  const st = [];
  for (const s of await all(db, "SELECT * FROM sends WHERE user_id = ?", u.id)) st.push(...delSendSt(db, s));
  for (const d of await all(db, "SELECT doc_id FROM designs WHERE user_id = ?", u.id)) st.push(...delDocSt(db, d.doc_id));
  for (const d of await all(db, "SELECT doc_id FROM photos WHERE user_id = ?", u.id)) st.push(...delDocSt(db, d.doc_id));
  const h = await one(db, "SELECT doc_id FROM homes WHERE user_id = ?", u.id);
  if (h) st.push(...delDocSt(db, h.doc_id));
  for (const d of await all(db, "SELECT id FROM docs WHERE user_id = ?", u.id)) st.push(...delDocSt(db, d.id));
  st.push(
    db.prepare("DELETE FROM photos WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM albums WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM designs WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM homes WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM inbox WHERE tv_id IN (SELECT id FROM tvs WHERE user_id = ?)").bind(u.id),
    db.prepare("DELETE FROM tvs WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM link_requests WHERE user_id = ?").bind(u.id),
    db.prepare("DELETE FROM users WHERE id = ?").bind(u.id)
  );
  await inPieces(db, st);
  return json({ ok: true });
}

// ---------- the account's TVs ----------
async function tvsList(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const rows = await all(db, "SELECT id, name, created_at, last_seen_at, profile, design_id, settings FROM tvs WHERE user_id = ? ORDER BY created_at", u.id);
  const pending = await all(db, "SELECT i.tv_id, i.id, i.title, i.created_at, s.code FROM inbox i JOIN sends s ON s.id = i.send_id JOIN tvs t ON t.id = i.tv_id WHERE t.user_id = ? AND s.expires_at > ? ORDER BY i.created_at DESC", u.id, t);
  const sent = await all(db, "SELECT tv_id, title, created_at, fetched_at FROM sends WHERE user_id = ? AND tv_id IS NOT NULL ORDER BY created_at DESC", u.id);
  const tvs = rows.map((r) => {
    const mine = sent.filter((s) => s.tv_id === r.id);
    return {
      id: r.id, name: r.name, created_at: r.created_at, last_seen_at: r.last_seen_at, profile: parseJson(r.profile, null),
      design_id: r.design_id || null, settings: parseJson(r.settings, { home: true, photos: true }),
      pending: pending.filter((p) => p.tv_id === r.id).map((p) => ({ id: p.id, title: p.title, created_at: p.created_at, code: p.code })),
      last_send: mine.length ? { title: mine[0].title, created_at: mine[0].created_at, fetched_at: mine[0].fetched_at } : null,
      sent_count: mine.length
    };
  });
  return json({ tvs });
}

async function tvLinkApprove(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const b = await body(req, 4096);
  const code = cleanUserCode(b.user_code);
  if (!code) throw bad("no_such_code", "Deze code bestaat niet. Kijk nog eens op de TV.", 404);
  const n = await one(db, "SELECT COUNT(*) AS n FROM tvs WHERE user_id = ?", u.id);
  if (n && n.n >= MAX_TVS) throw bad("too_many", "Je account heeft het maximale aantal TV's bereikt.", 409);
  const r = await one(db, "SELECT * FROM link_requests WHERE user_code = ?", code);
  if (!r || r.expires_at <= t || r.status !== "pending") throw bad("no_such_code", "Deze code bestaat niet of is verlopen. Vraag een nieuwe code op de TV.", 404);
  const name = cleanText(b.name, 40) || "Mijn TV";
  const link = rand(32), tvId = newId("tv");
  const res = await run(db, "UPDATE link_requests SET status = 'approved', user_id = ?, tv_id = ?, link = ? WHERE id = ? AND status = 'pending'", u.id, tvId, link, r.id);
  if (!res.meta || res.meta.changes !== 1) throw bad("no_such_code", "Deze code is net gebruikt. Vraag een nieuwe code op de TV.", 404);
  await run(db, "INSERT INTO tvs (id, user_id, name, link_hash, profile, settings, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", tvId, u.id, name, await sha256(link), r.profile, cleanTvSettings({}), t);
  return json({ tv: { id: tvId, name, created_at: t } }, 201);
}

// rename a TV, choose the design it gets, and its own settings
async function tvPatch(req, env, tvId) {
  const u = await needUser(req, env), db = env.DB;
  const tv = await one(db, "SELECT * FROM tvs WHERE id = ? AND user_id = ?", tvId, u.id);
  if (!tv) throw bad("no_tv", "Deze TV bestaat niet.", 404);
  const b = await body(req, 16 * 1024);
  let name = tv.name, designId = tv.design_id, settings = tv.settings;
  if (b.name !== undefined) {
    name = cleanText(b.name, 40);
    if (!name) throw bad("bad_name", "Geef de TV een naam.");
  }
  if (b.design_id !== undefined) {
    designId = b.design_id === null ? null : String(b.design_id || "");
    if (designId && !(await one(db, "SELECT id FROM designs WHERE id = ? AND user_id = ?", designId, u.id))) throw bad("no_design", "Dit ontwerp bestaat niet.", 404);
  }
  if (b.settings !== undefined) settings = cleanTvSettings(b.settings);
  await run(db, "UPDATE tvs SET name = ?, design_id = ?, settings = ? WHERE id = ? AND user_id = ?", name, designId, settings, tv.id, u.id);
  return json({ ok: true, name, design_id: designId, settings: parseJson(settings, {}) });
}

async function tvRemove(req, env, tvId) {
  const u = await needUser(req, env), db = env.DB;
  const tv = await one(db, "SELECT * FROM tvs WHERE id = ? AND user_id = ?", tvId, u.id);
  if (!tv) throw bad("no_tv", "Deze TV bestaat niet.", 404);
  const st = [];
  for (const s of await all(db, "SELECT * FROM sends WHERE tv_id = ? AND user_id = ?", tv.id, u.id)) st.push(...delSendSt(db, s));
  st.push(db.prepare("DELETE FROM inbox WHERE tv_id = ?").bind(tv.id), db.prepare("DELETE FROM tvs WHERE id = ?").bind(tv.id));
  await inPieces(db, st);
  return json({ ok: true });
}

// ---------- designs ----------
const designMeta = (d) => ({ id: d.id, title: d.title, size: d.size, created_at: d.created_at, updated_at: d.updated_at });
function cleanDesign(v) {
  if (typeof v !== "string" || v.length > MAX_DESIGN) throw bad("too_large", "Dit ontwerp is te groot (meer dan 512 kB).", 413);
  if (!isObjectText(v)) throw bad("bad_design", "Dit ontwerp is niet goed gevormd.");
  return v;
}

async function designsList(req, env) {
  const u = await needUser(req, env);
  return json({ designs: (await all(env.DB, "SELECT * FROM designs WHERE user_id = ? ORDER BY updated_at DESC", u.id)).map(designMeta) });
}

async function designCreate(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const b = await body(req, MAX_BODY);
  const title = cleanText(b.title, MAX_TITLE) || "Mijn ontwerp";
  const s = cleanDesign(b.design);
  const n = await one(db, "SELECT COUNT(*) AS n FROM designs WHERE user_id = ?", u.id);
  if (n && n.n >= MAX_DESIGNS) throw bad("too_many", "Je account heeft het maximale aantal ontwerpen bereikt. Verwijder er eerst een.", 409);
  const docId = await putDoc(db, u.id, "design", s), did = newId("d");
  await run(db, "INSERT INTO designs (id, user_id, title, doc_id, size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", did, u.id, title, docId, s.length, t, t);
  return json({ design: { id: did, title, size: s.length, created_at: t, updated_at: t } }, 201);
}

async function designGet(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const d = await one(db, "SELECT * FROM designs WHERE id = ? AND user_id = ?", id, u.id);
  if (!d) throw bad("no_design", "Dit ontwerp bestaat niet.", 404);
  return json({ ...designMeta(d), design: await getDoc(db, d.doc_id) });
}

async function designUpdate(req, env, id) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const d = await one(db, "SELECT * FROM designs WHERE id = ? AND user_id = ?", id, u.id);
  if (!d) throw bad("no_design", "Dit ontwerp bestaat niet.", 404);
  const b = await body(req, MAX_BODY);
  const title = b.title === undefined ? d.title : (cleanText(b.title, MAX_TITLE) || d.title);
  let docId = d.doc_id, size = d.size;
  if (b.design !== undefined) {
    const s = cleanDesign(b.design);
    docId = await putDoc(db, u.id, "design", s);
    size = s.length;
    await run(db, "UPDATE designs SET title = ?, doc_id = ?, size = ?, updated_at = ? WHERE id = ? AND user_id = ?", title, docId, size, t, d.id, u.id);
    await delDoc(db, d.doc_id);
  } else {
    await run(db, "UPDATE designs SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?", title, t, d.id, u.id);
  }
  return json({ design: { id: d.id, title, size, created_at: d.created_at, updated_at: t } });
}

async function designDelete(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const d = await one(db, "SELECT * FROM designs WHERE id = ? AND user_id = ?", id, u.id);
  if (!d) throw bad("no_design", "Dit ontwerp bestaat niet.", 404);
  await run(db, "DELETE FROM designs WHERE id = ? AND user_id = ?", d.id, u.id);
  await delDoc(db, d.doc_id);
  return json({ ok: true });
}

// ---------- the household's details (the home pack the TV reads) ----------
async function homeGet(req, env) {
  const u = await needUser(req, env), db = env.DB;
  const h = await one(db, "SELECT * FROM homes WHERE user_id = ?", u.id);
  if (!h) return json({ rev: 0, wipe: false, home: null, updated_at: null });
  return json({ rev: h.rev, wipe: !!h.wipe, home: h.doc_id ? await getDoc(db, h.doc_id) : null, updated_at: h.updated_at });
}

// The household's details as one JSON object (people, town, wifi, ...), without v, rev, at or wipe: the
// server owns those four and adds them when a TV fetches the pack. The photo albums are not part of it
// either: the server adds their links when a design is sent.
async function homePut(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const b = await body(req, MAX_BODY);
  if (typeof b.home !== "string" || b.home.length > MAX_HOME) throw bad("too_large", "Deze gegevens zijn te groot.", 413);
  let home;
  try { home = JSON.parse(b.home); } catch (e) { throw bad("bad_home", "Deze gegevens zijn niet goed gevormd."); }
  if (!plain(home)) throw bad("bad_home", "Deze gegevens zijn niet goed gevormd.");
  if (["v", "rev", "at", "wipe", "photos", "tv"].some((k) => Object.prototype.hasOwnProperty.call(home, k))) throw bad("bad_home", "Deze gegevens zijn niet goed gevormd.");
  const old = await one(db, "SELECT * FROM homes WHERE user_id = ?", u.id);
  const docId = await putDoc(db, u.id, "home", b.home);
  const rev = (old ? old.rev : 0) + 1;
  await run(db, "INSERT INTO homes (user_id, doc_id, rev, wipe, updated_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(user_id) DO UPDATE SET doc_id = excluded.doc_id, rev = excluded.rev, wipe = 0, updated_at = excluded.updated_at", u.id, docId, rev, t);
  if (old && old.doc_id) await delDoc(db, old.doc_id);
  return json({ rev, updated_at: t });
}

async function homeWipe(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const old = await one(db, "SELECT * FROM homes WHERE user_id = ?", u.id);
  const rev = (old ? old.rev : 0) + 1;
  await run(db, "INSERT INTO homes (user_id, doc_id, rev, wipe, updated_at) VALUES (?, NULL, ?, 1, ?) ON CONFLICT(user_id) DO UPDATE SET doc_id = NULL, rev = excluded.rev, wipe = 1, updated_at = excluded.updated_at", u.id, rev, t);
  if (old && old.doc_id) await delDoc(db, old.doc_id);
  return json({ rev, updated_at: t });
}

// ---------- photo albums ----------
// A link to one photo: the Worker's own address, the album and the photo, and a signature over them
// with an end date. The secret (PHOTO_SECRET) never leaves the server.
async function hmac(secret, s) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(s)));
}
async function photoToken(env, album, id, exp) {
  if (!env.PHOTO_SECRET) return "";
  return exp + "." + (await hmac(env.PHOTO_SECRET, album + "/" + id + "/" + exp)).slice(0, 32);
}
async function photoUrl(origin, env, album, id, exp) {
  const token = await photoToken(env, album, id, exp);
  return token ? origin + "/storage/v1/object/sign/tvd-photos/" + album + "/" + id + ".jpg?token=" + token : "";
}

async function albumsOf(db, userId) {
  const albums = await all(db, "SELECT id, name, created_at FROM albums WHERE user_id = ? ORDER BY created_at", userId);
  const photos = await all(db, "SELECT id, album_id, taken, size, created_at FROM photos WHERE user_id = ? ORDER BY created_at", userId);
  return albums.map((a) => ({ id: a.id, name: a.name, created_at: a.created_at, photos: photos.filter((p) => p.album_id === a.id).map((p) => ({ id: p.id, taken: p.taken, size: p.size, created_at: p.created_at })) }));
}

async function photosList(req, env) {
  const u = await needUser(req, env);
  const origin = new URL(req.url).origin, exp = now() + PHOTO_TTL;
  const albums = await albumsOf(env.DB, u.id);
  for (const a of albums) for (const p of a.photos) p.url = await photoUrl(origin, env, a.id, p.id, exp);
  return json({ albums, photos: MAX_PHOTOS, secret: !!env.PHOTO_SECRET });
}

async function albumCreate(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const b = await body(req, 4096);
  const name = cleanText(b.name, 40);
  if (!name) throw bad("bad_name", "Geef het album een naam.");
  const n = await one(db, "SELECT COUNT(*) AS n FROM albums WHERE user_id = ?", u.id);
  if (n && n.n >= MAX_ALBUMS) throw bad("too_many", "Je account heeft het maximale aantal albums bereikt.", 409);
  const id = crypto.randomUUID();
  await run(db, "INSERT INTO albums (id, user_id, name, created_at) VALUES (?, ?, ?, ?)", id, u.id, name, t);
  return json({ album: { id, name, created_at: t, photos: [] } }, 201);
}

async function albumPatch(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const b = await body(req, 4096);
  const name = cleanText(b.name, 40);
  if (!name) throw bad("bad_name", "Geef het album een naam.");
  const res = await run(db, "UPDATE albums SET name = ? WHERE id = ? AND user_id = ?", name, id, u.id);
  if (!res.meta || res.meta.changes !== 1) throw bad("no_album", "Dit album bestaat niet.", 404);
  return json({ ok: true, name });
}

async function albumDelete(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const a = await one(db, "SELECT * FROM albums WHERE id = ? AND user_id = ?", id, u.id);
  if (!a) throw bad("no_album", "Dit album bestaat niet.", 404);
  const st = [];
  for (const p of await all(db, "SELECT doc_id FROM photos WHERE album_id = ? AND user_id = ?", id, u.id)) st.push(...delDocSt(db, p.doc_id));
  st.push(db.prepare("DELETE FROM photos WHERE album_id = ? AND user_id = ?").bind(id, u.id), db.prepare("DELETE FROM albums WHERE id = ? AND user_id = ?").bind(id, u.id));
  await inPieces(db, st);
  return json({ ok: true });
}

async function photoAdd(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const b = await body(req, MAX_PHOTO + 64 * 1024);
  const album = String(b.album || "");
  if (!(await one(db, "SELECT id FROM albums WHERE id = ? AND user_id = ?", album, u.id))) throw bad("no_album", "Dit album bestaat niet.", 404);
  const image = String(b.image || "").replace(/^data:image\/jpeg;base64,/, "");
  if (!image || image.length > MAX_PHOTO || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw bad("bad_photo", "Dit is geen JPEG-foto van maximaal 300 kB.", 413);
  const head = unb64(image.slice(0, 8));
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) throw bad("bad_photo", "Dit is geen JPEG-foto.", 415);
  const n = await one(db, "SELECT COUNT(*) AS n FROM photos WHERE user_id = ?", u.id);
  if (n && n.n >= MAX_PHOTOS) throw bad("too_many", "Je account heeft het maximale aantal foto's bereikt. Verwijder er eerst een.", 409);
  const taken = typeof b.taken === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.taken) ? b.taken : "";
  const id = hex(12), docId = await putDoc(db, u.id, "photo", image);
  await run(db, "INSERT INTO photos (id, user_id, album_id, taken, doc_id, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", id, u.id, album, taken, docId, image.length, t);
  return json({ photo: { id, album, taken, size: image.length, created_at: t } }, 201);
}

async function photoPatch(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const p = await one(db, "SELECT * FROM photos WHERE id = ? AND user_id = ?", id, u.id);
  if (!p) throw bad("no_photo", "Deze foto bestaat niet.", 404);
  const b = await body(req, 4096);
  let album = p.album_id, taken = p.taken;
  if (b.album !== undefined) {
    album = String(b.album || "");
    if (!(await one(db, "SELECT id FROM albums WHERE id = ? AND user_id = ?", album, u.id))) throw bad("no_album", "Dit album bestaat niet.", 404);
  }
  if (b.taken !== undefined) taken = typeof b.taken === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.taken) ? b.taken : "";
  await run(db, "UPDATE photos SET album_id = ?, taken = ? WHERE id = ? AND user_id = ?", album, taken, id, u.id);
  return json({ ok: true, album, taken });
}

async function photoDelete(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const p = await one(db, "SELECT * FROM photos WHERE id = ? AND user_id = ?", id, u.id);
  if (!p) throw bad("no_photo", "Deze foto bestaat niet.", 404);
  await run(db, "DELETE FROM photos WHERE id = ? AND user_id = ?", id, u.id);
  await delDoc(db, p.doc_id);
  return json({ ok: true });
}

// one photo, asked for by its signed link (a TV, or the site showing the album)
async function photoServe(req, env, album, id, token) {
  const db = env.DB, t = now();
  const m = /^(\d{9,12})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m || !env.PHOTO_SECRET) throw bad("not_found", "Deze foto bestaat niet.", 404);
  const exp = Number(m[1]);
  if (exp <= t) throw bad("expired", "Deze link is verlopen.", 410);
  const want = unb64url(m[2]), got = unb64url((await hmac(env.PHOTO_SECRET, album + "/" + id + "/" + exp)).slice(0, 32));
  if (!equalBytes(want, got)) throw bad("not_found", "Deze foto bestaat niet.", 404);
  const p = await one(db, "SELECT doc_id FROM photos WHERE id = ? AND album_id = ?", id, album);
  if (!p) throw bad("not_found", "Deze foto bestaat niet.", 404);
  const bytes = unb64(await getDoc(db, p.doc_id));
  return new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(bytes.length), "cache-control": "private, max-age=86400", "Access-Control-Allow-Origin": "*" } });
}

// the photo links of an account, in album order, as the home pack carries them (at most 50)
async function packPhotos(db, origin, env, userId, exp) {
  const albums = await albumsOf(db, userId), out = [];
  let left = PACK_PHOTOS;
  for (const a of albums) {
    const photos = [];
    for (const p of a.photos) {
      if (!left) break;
      const url = await photoUrl(origin, env, a.id, p.id, exp);
      if (!url) return null;
      photos.push({ id: p.id, url, taken: p.taken });
      left--;
    }
    if (photos.length) out.push({ name: a.name, photos });
  }
  return out.length ? { albums: out } : null;
}

// ---------- sending a design to a TV ----------
async function sendToTv(req, env, tvId) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const b = await body(req, 4096);
  const tv = await one(db, "SELECT * FROM tvs WHERE id = ? AND user_id = ?", tvId, u.id);
  if (!tv) throw bad("no_tv", "Deze TV bestaat niet.", 404);
  const settings = parseJson(tv.settings, { home: true, photos: true });
  const wanted = b.design_id === undefined || b.design_id === null ? tv.design_id : String(b.design_id);
  const d = wanted ? await one(db, "SELECT * FROM designs WHERE id = ? AND user_id = ?", wanted, u.id) : null;
  if (!d) throw bad("no_design", "Kies eerst een ontwerp voor deze TV.", 404);
  // sends that ran out go, with their copies
  const st = [];
  for (const s of await all(db, "SELECT * FROM sends WHERE user_id = ? AND expires_at <= ?", u.id, t)) st.push(...delSendSt(db, s));
  await inPieces(db, st);
  const home = await one(db, "SELECT * FROM homes WHERE user_id = ?", u.id);
  const designDoc = await copyDoc(db, d.doc_id, u.id, "send");
  let homeDoc = null, wipe = 0;
  if (settings.home !== false && home) {
    if (home.wipe) wipe = 1;
    else if (home.doc_id) {
      // the household's own object, with the links to its photo albums
      let h = (await getDoc(db, home.doc_id)).trim();
      const photos = settings.photos !== false ? await packPhotos(db, new URL(req.url).origin, env, u.id, t + PHOTO_TTL) : null;
      if (photos && h.length + JSON.stringify(photos).length < MAX_HOME + 16000) h = h.slice(0, -1) + ',"photos":' + JSON.stringify(photos) + "}";
      homeDoc = await putDoc(db, u.id, "send", h);
    }
  }
  const tvSettings = settings.apps ? JSON.stringify({ apps: settings.apps }) : "";
  const code = "CTV1-" + rand(32), sid = newId("s");
  const title = cleanText(b.title, MAX_TITLE) || d.title;
  await db.batch([
    db.prepare("DELETE FROM inbox WHERE tv_id = ?").bind(tv.id),
    db.prepare("INSERT INTO sends (id, user_id, tv_id, code, title, design_doc, home_doc, home_rev, home_wipe, home_pending, tv_settings, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(sid, u.id, tv.id, code, title, designDoc, homeDoc, home ? home.rev : 0, wipe, homeDoc || wipe || tvSettings ? 1 : 0, tvSettings, t, t + SEND_TTL),
    db.prepare("INSERT INTO inbox (id, tv_id, send_id, title, created_at) VALUES (?, ?, ?, ?, ?)").bind(newId("in"), tv.id, sid, title, t),
    db.prepare("UPDATE tvs SET design_id = ? WHERE id = ? AND user_id = ?").bind(d.id, tv.id, u.id)
  ]);
  return json({ send: { id: sid, code, title, created_at: t, home: !!(homeDoc || wipe), tv_settings: !!tvSettings } }, 201);
}

async function sendsList(req, env) {
  const u = await needUser(req, env), db = env.DB, t = now();
  const rows = await all(db, "SELECT s.id, s.tv_id, s.title, s.created_at, s.expires_at, s.fetched_at, t.name AS tv_name FROM sends s LEFT JOIN tvs t ON t.id = s.tv_id WHERE s.user_id = ? AND s.expires_at > ? ORDER BY s.created_at DESC LIMIT 50", u.id, t);
  return json({ sends: rows.map((r) => ({ id: r.id, tv_id: r.tv_id, tv_name: r.tv_name || "", title: r.title, created_at: r.created_at, expires_at: r.expires_at, fetched_at: r.fetched_at })) });
}

async function sendCancel(req, env, id) {
  const u = await needUser(req, env), db = env.DB;
  const s = await one(db, "SELECT * FROM sends WHERE id = ? AND user_id = ?", id, u.id);
  if (!s) throw bad("no_send", "Deze verzending bestaat niet.", 404);
  await db.batch(delSendSt(db, s));
  return json({ ok: true });
}

// what a TV last said about itself, merged into what is kept (a report without the kind of TV only
// refreshes the version and the memory)
const SET_PROFILE = "UPDATE tvs SET last_seen_at = ?, profile = CASE WHEN ? != '' THEN json_patch(CASE WHEN profile = '' THEN '{}' ELSE profile END, ?) ELSE profile END WHERE id = ?";

// ---------- a TV linking itself ----------
async function tvLinkStart(req, env) {
  const db = env.DB, t = now();
  if (!(await throttle(db, "lstart:" + clientIp(req), 30, 600))) throw bad("slow", "Te veel verzoeken. Wacht even.", 429);
  const b = await body(req, 64 * 1024);
  const profile = cleanProfile(b.tv);
  await run(db, "DELETE FROM link_requests WHERE expires_at <= ?", t);
  let code = "";
  for (let i = 0; i < 8 && !code; i++) {
    const c = userCode();
    if (!(await one(db, "SELECT id FROM link_requests WHERE user_code = ?", c))) code = c;
  }
  if (!code) throw bad("busy", "Probeer het later opnieuw.", 503);
  const device = rand(32);
  await run(db, "INSERT INTO link_requests (id, device_hash, user_code, status, profile, created_at, expires_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)", newId("lr"), await sha256(device), code, profile, t, t + LINK_TTL);
  return json({ user_code: code, device_code: device, verify: siteUrl(env) + "app/#link=" + code, interval: 3, expires_in: LINK_TTL });
}

async function tvLinkPoll(req, env) {
  const db = env.DB, t = now();
  const b = await body(req, 4096);
  const device = String(b.device_code || "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(device)) throw bad("no_request", "Onbekend verzoek.", 404);
  const hash = await sha256(device);
  if (!(await throttle(db, "lpoll:" + hash, 60, 60))) throw bad("slow", "Te veel verzoeken. Wacht even.", 429);
  const r = await one(db, "SELECT * FROM link_requests WHERE device_hash = ?", hash);
  if (!r) throw bad("no_request", "Onbekend verzoek.", 404);
  if (r.expires_at <= t) throw bad("expired", "Dit verzoek is verlopen.", 410);
  if (r.status === "pending" || !r.link) return json({ pending: true });
  const tv = await one(db, "SELECT id, name FROM tvs WHERE id = ?", r.tv_id);
  if (!tv) throw bad("expired", "Dit verzoek is verlopen.", 410);
  if (r.status !== "done") await run(db, "UPDATE link_requests SET status = 'done' WHERE id = ?", r.id);
  return json({ link: r.link, tv_id: tv.id, name: tv.name });
}

async function tvInbox(req, env) {
  const db = env.DB, tv = await needTv(req, env), t = now();
  const items = await all(db, "SELECT s.code AS code, i.title AS title FROM inbox i JOIN sends s ON s.id = i.send_id WHERE i.tv_id = ? AND s.expires_at > ? ORDER BY i.created_at", tv.id, t);
  await run(db, "UPDATE tvs SET last_seen_at = ? WHERE id = ?", t, tv.id);
  return json({ items: items.map((i) => ({ code: i.code, title: i.title })), poll: 604800 });
}

// The household's details for a linked TV, asked by the TV itself with its link (no design needed):
// what the account keeps under Huishouden, as the pack the TV reads (the server's v, rev and at in
// front, then the photo albums and this TV's own app settings). The TV asks when it wakes or comes to
// the front, so a town or a name changed on the site is on the TV within minutes.
//  - a TV whose owner switched the details off under TV's gets none;
//  - a wipe comes as {wipe: true} (the TV takes off what came from the account);
//  - rev always says which version the account is at, so a TV that already has it asks for nothing.
async function tvHome(req, env) {
  const db = env.DB, tv = await needTv(req, env), t = now();
  const h = await one(db, "SELECT * FROM homes WHERE user_id = ?", tv.user_id);
  await run(db, "UPDATE tvs SET last_seen_at = ? WHERE id = ?", t, tv.id);
  if (!h) return json({ rev: 0, home: null });
  const settings = parseJson(tv.settings, { home: true, photos: true });
  if (settings.home === false) return json({ rev: h.rev, home: null });
  const at = new Date(h.updated_at * 1000).toISOString();
  if (h.wipe) return json({ rev: h.rev, home: { v: 1, rev: h.rev, at, wipe: true } });
  if (!h.doc_id) return json({ rev: h.rev, home: null });
  const own = (await getDoc(db, h.doc_id)).trim();
  if (!own.startsWith("{") || !own.endsWith("}")) return json({ rev: h.rev, home: null });
  const parts = [];
  if (settings.photos !== false) {
    const photos = await packPhotos(db, new URL(req.url).origin, env, tv.user_id, t + PHOTO_TTL);
    if (photos && own.length + JSON.stringify(photos).length < MAX_HOME + 16000) parts.push('"photos":' + JSON.stringify(photos));
  }
  if (plain(settings.apps)) parts.push('"tv":' + JSON.stringify({ apps: settings.apps }));
  const inner = own.slice(1, -1).trim();
  return text(`{"rev":${h.rev},"home":{"v":1,"rev":${h.rev},"at":${JSON.stringify(at)}${inner ? "," + inner : ""}${parts.map((p) => "," + p).join("")}}}`);
}

async function tvLeave(req, env) {
  const db = env.DB, tv = await needTv(req, env);
  await db.batch([
    db.prepare("DELETE FROM inbox WHERE tv_id = ?").bind(tv.id),
    db.prepare("UPDATE sends SET tv_id = NULL WHERE tv_id = ?").bind(tv.id),
    db.prepare("DELETE FROM tvs WHERE id = ?").bind(tv.id)
  ]);
  return json({ ok: true });
}

async function tvReport(req, env) {
  const db = env.DB, tv = await needTv(req, env), t = now();
  const b = await body(req, 64 * 1024);
  const profile = cleanProfile(b.tv);
  await run(db, SET_PROFILE, t, profile, profile, tv.id);
  return json({ ok: true });
}

// ---------- the store: a TV's page fetches a design with the code of a send ----------
async function storeFetch(req, env) {
  const db = env.DB, t = now();
  if (!(await throttle(db, "fetch:" + clientIp(req), 120, 60))) throw bad("slow", "Te veel verzoeken. Wacht even.", 429);
  const b = await body(req, 64 * 1024);
  const code = String(b.code || "");
  if (!/^CTV1-[A-Za-z0-9_-]{43}$/.test(code)) throw bad("notfound", "Deze code bestaat niet.", 404);
  const s = await one(db, "SELECT * FROM sends WHERE code = ?", code);
  if (!s || s.expires_at <= t) throw bad("notfound", "Deze code bestaat niet of is verlopen.", 404);
  const design = await getDoc(db, s.design_doc);
  if (!design) throw bad("notfound", "Deze code bestaat niet of is verlopen.", 404);
  // the pack: the household's own object with the server's v, rev and at in front of its closing brace,
  // then this TV's own settings
  let home = "";
  if (s.home_pending) {
    const own = `"v":1,"rev":${s.home_rev},"at":${JSON.stringify(new Date(s.created_at * 1000).toISOString())}`;
    if (s.home_wipe) home = `,"home":{"v":1,"rev":${s.home_rev},"wipe":true${s.tv_settings ? ',"tv":' + s.tv_settings : ""}}`;
    else {
      const parts = [];
      if (s.home_doc) { const h = (await getDoc(db, s.home_doc)).trim(); if (h !== "{}") parts.push(h.slice(1, -1)); }
      if (s.tv_settings) parts.push('"tv":' + s.tv_settings);
      if (parts.length) home = `,"home":{${own},` + parts.join(",") + "}";
    }
  }
  const profile = cleanProfile(b.tv);
  const st = [
    db.prepare("UPDATE sends SET fetched_at = COALESCE(fetched_at, ?), home_pending = 0 WHERE id = ?").bind(t, s.id),
    db.prepare("DELETE FROM inbox WHERE send_id = ?").bind(s.id)
  ];
  if (s.tv_id) st.push(db.prepare(SET_PROFILE).bind(t, profile, profile, s.tv_id));
  await db.batch(st);
  return text('{"design":' + design + home + "}", 200, { "Access-Control-Allow-Origin": "*" });
}

// ---------- the front door ----------
async function route(req, env, method, path, url) {
  if (path === "/v1/health" && method === "GET") return json({ ok: true, photos: !!env.PHOTO_SECRET });
  let m;
  if ((m = /^\/storage\/v1\/object\/sign\/tvd-photos\/([0-9a-f-]{36})\/([0-9a-f]{24})\.jpg$/.exec(path)) && method === "GET") return photoServe(req, env, m[1], m[2], url.searchParams.get("token") || "");
  if (path === "/v1/designs/fetch" && method === "POST") return storeFetch(req, env);
  if (path === "/api/inbox") throw bad("no_inbox", "Deze winkel heeft geen telefoon-inbox.", 404);
  if (path === "/v1/tv/link/start" && method === "POST") return tvLinkStart(req, env);
  if (path === "/v1/tv/link/poll" && method === "POST") return tvLinkPoll(req, env);
  if (path === "/v1/tv/inbox" && method === "GET") return tvInbox(req, env);
  if (path === "/v1/tv/home" && method === "GET") return tvHome(req, env);
  if (path === "/v1/tv/leave" && method === "POST") return tvLeave(req, env);
  if (path === "/v1/tv/report" && method === "POST") return tvReport(req, env);
  if (path === "/v1/auth/signup" && method === "POST") return signup(req, env);
  if (path === "/v1/auth/login" && method === "POST") return login(req, env);
  if (path === "/v1/auth/logout" && method === "POST") return logout(req, env);
  if (path === "/v1/auth/me" && method === "GET") return json({ account: accountOf(await needUser(req, env)) });
  if (path === "/v1/auth/password" && method === "POST") return changePassword(req, env);
  if (path === "/v1/account" && method === "DELETE") return deleteAccount(req, env);
  if (path === "/v1/account/tvs" && method === "GET") return tvsList(req, env);
  if (path === "/v1/account/tvs/link" && method === "POST") return tvLinkApprove(req, env);
  if ((m = /^\/v1\/account\/tvs\/([A-Za-z0-9_-]{1,60})$/.exec(path))) {
    if (method === "PATCH") return tvPatch(req, env, m[1]);
    if (method === "DELETE") return tvRemove(req, env, m[1]);
  }
  if ((m = /^\/v1\/account\/tvs\/([A-Za-z0-9_-]{1,60})\/send$/.exec(path)) && method === "POST") return sendToTv(req, env, m[1]);
  if (path === "/v1/account/sends" && method === "GET") return sendsList(req, env);
  if (path === "/v1/account/designs" && method === "GET") return designsList(req, env);
  if (path === "/v1/account/designs" && method === "POST") return designCreate(req, env);
  if ((m = /^\/v1\/account\/designs\/([A-Za-z0-9_-]{1,60})$/.exec(path))) {
    if (method === "GET") return designGet(req, env, m[1]);
    if (method === "PUT") return designUpdate(req, env, m[1]);
    if (method === "DELETE") return designDelete(req, env, m[1]);
  }
  if (path === "/v1/account/home" && method === "GET") return homeGet(req, env);
  if (path === "/v1/account/home" && method === "PUT") return homePut(req, env);
  if (path === "/v1/account/home" && method === "DELETE") return homeWipe(req, env);
  if (path === "/v1/account/photos" && method === "GET") return photosList(req, env);
  if (path === "/v1/account/photos" && method === "POST") return photoAdd(req, env);
  if ((m = /^\/v1\/account\/photos\/([0-9a-f]{24})$/.exec(path))) {
    if (method === "PATCH") return photoPatch(req, env, m[1]);
    if (method === "DELETE") return photoDelete(req, env, m[1]);
  }
  if (path === "/v1/account/albums" && method === "POST") return albumCreate(req, env);
  if ((m = /^\/v1\/account\/albums\/([0-9a-f-]{36})$/.exec(path))) {
    if (method === "PATCH") return albumPatch(req, env, m[1]);
    if (method === "DELETE") return albumDelete(req, env, m[1]);
  }
  if ((m = /^\/v1\/account\/sends\/([A-Za-z0-9_-]{1,60})$/.exec(path)) && method === "DELETE") return sendCancel(req, env, m[1]);
  throw bad("not_found", "Dit adres bestaat niet.", 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const cors = corsHeaders(env, req.headers.get("Origin") || "", path);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Max-Age": "86400" } });
    let res;
    try { res = await route(req, env, req.method, path, url); }
    catch (e) {
      if (e instanceof HttpError) res = json({ error: e.code, message: e.message }, e.status);
      else { console.error("couch-tv-cloud:", e && e.stack || e); res = json({ error: "server_error", message: "Er ging iets mis op de server. Probeer het later opnieuw." }, 500); }
    }
    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
    h.set("X-Content-Type-Options", "nosniff");
    if (!h.has("Cache-Control")) h.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, headers: h });
  }
};
