package app.couchtv.launcher

import android.content.Context
import android.content.Intent

/**
 * This TV's link to an account on its owner's own server, and the design code Couch TV Setup brought with it
 * (setup-app/couchtv_setup/steps.py link_account: `am broadcast -n .../.SetupLink --es account_link <token> --es
 * design_code CTV1-...`, FromComputer.kt; DREAM-SETUP-BUILD.md, "TV side").
 *
 *  - account_link: a token for this TV only (32 to 128 of A-Z a-z 0-9 _ -). It is a password: kept in its
 *    own private preferences file "account", which backup_rules.xml and data_extraction_rules.xml leave out
 *    of every backup and device transfer; never logged, never handed to the page (the page only asks
 *    whether there is one), never in a design, a share or an export.
 *  - design_code: the account's CTV1 send code for this TV (CTV1- plus 43 of the same letters). Held until
 *    the page has fetched it (design-code.js fromSetup, the same path as a typed code), at most a day.
 * Anything of another shape is ignored and leaves what is kept as it was.
 *
 * This fork (docs/CLOUD.md): the server is the owner's own Cloudflare Worker, never Couch TV Studio. Its
 * address is not built into the app: the site (SITE) names it in server.json and the app looks it up
 * there when it starts, so a new server needs no new APK. The TV links itself: it asks the server for a
 * code, shows it on the screen (the page draws it; linkStart), and polls until the owner has entered the
 * code on the site (linkPoll). The device code and the link never reach the page.
 */
object AccountLink {
    private val LINK = Regex("^[A-Za-z0-9_-]{32,128}$")
    private val CODE = Regex("^CTV1-[A-Za-z0-9_-]{43}$")
    const val CODE_KEEP_MS = 24L * 60 * 60 * 1000
    private const val K_LINK = "link"
    private const val K_CODE = "setup_code"
    private const val K_CODE_AT = "setup_code_at"

    /** A key and value store: the preferences file on a TV, a map in the tests. */
    interface Kv {
        fun get(k: String): String?
        fun put(k: String, v: String?)
    }

    fun kv(ctx: Context): Kv {
        val sp = ctx.getSharedPreferences("account", Context.MODE_PRIVATE)
        return object : Kv {
            override fun get(k: String): String? = sp.getString(k, null)
            override fun put(k: String, v: String?) { sp.edit().apply { if (v == null) remove(k) else putString(k, v) }.commit() }
        }
    }

    fun cleanLink(s: String?): String? = s?.takeIf { it.length <= 128 && LINK.matches(it) }
    fun cleanCode(s: String?): String? = s?.takeIf { it.length == 48 && CODE.matches(it) }

    /** Reads the two extras. Answers whether either was taken. */
    fun readExtras(kv: Kv, link: String?, code: String?, now: Long): Boolean {
        var took = false
        cleanLink(link)?.let { kv.put(K_LINK, it); took = true }
        cleanCode(code)?.let { kv.put(K_CODE, it); kv.put(K_CODE_AT, now.toString()); took = true }
        return took
    }

    fun readExtras(ctx: Context, i: Intent?): Boolean {
        if (i == null || !(i.hasExtra("account_link") || i.hasExtra("design_code"))) return false
        val kv = kv(ctx)
        val had = token(kv)
        val took = readExtras(kv, i.getStringExtra("account_link")?.trim(), i.getStringExtra("design_code")?.trim(), System.currentTimeMillis())
        if (had != null && had != token(kv)) letGo(kv, had)
        return took
    }

    fun sha(s: String): String = java.security.MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    /** What the TV shows Setup so it knows this link is kept, without saying the link itself. */
    fun proof(link: String): String = sha(link).take(16)

    /** Tells the server this TV no longer holds [token] (unlinked here, or another link took its place), so the account
     *  does not go on showing it as linked. Once, in the background (the server lookup may take a moment); nothing
     *  depends on the answer. */
    fun letGo(kv: Kv, token: String) {
        Thread {
            val base = base(kv)
            if (base.isNotEmpty()) call("POST", "$base/v1/tv/leave", "", token, 4096)
        }.start()
    }

    fun linked(kv: Kv): Boolean = cleanLink(kv.get(K_LINK)) != null

    /** The token itself: only for the account's own calls made from Kotlin, never for the page. */
    internal fun token(kv: Kv): String? = cleanLink(kv.get(K_LINK))

    /** Setup's design code while it waits to be fetched; a day old or of a wrong shape, it is dropped. */
    fun pendingCode(kv: Kv, now: Long): String? {
        val c = cleanCode(kv.get(K_CODE))
        val at = kv.get(K_CODE_AT)?.toLongOrNull()
        if (c != null && at != null && now >= at && now - at < CODE_KEEP_MS) return c
        if (kv.get(K_CODE) != null || kv.get(K_CODE_AT) != null) codeDone(kv)
        return null
    }

    fun codeDone(kv: Kv) { kv.put(K_CODE, null); kv.put(K_CODE_AT, null) }

    /** Home settings, Designs, Unlink this TV: the link and anything waiting with it go. */
    fun unlink(kv: Kv) { kv.put(K_LINK, null); kv.put(K_HOME_REV, null); codeDone(kv) }

    // ---- This fork's own server (docs/CLOUD.md) ----
    /** This fork's site. Its server.json names the Cloudflare Worker this TV talks to. */
    const val SITE = "https://yuliankanters2011-tech.github.io/couch-tv/"
    private const val K_SERVER = "server"
    private const val K_SERVER_AT = "server_at"
    private const val SERVER_MAX = 4096
    private val SERVER = Regex("^https://[a-z0-9.-]+(:\\d{1,5})?$")
    /** How long a lookup is remembered, found or not: a TV with no internet must not wait at every start. */
    const val LOOKUP_KEEP_MS = 10L * 60 * 1000

    /** One call. Blocking: off the main thread. Answers (status, body or null); 0 when the call failed. */
    private fun call(method: String, url: String, body: String?, token: String?, max: Int, waitMs: Int = 15000): Pair<Int, String?> {
        return try {
            val c = java.net.URL(url).openConnection() as java.net.HttpURLConnection
            try {
                c.instanceFollowRedirects = false
                c.connectTimeout = waitMs
                c.readTimeout = waitMs
                c.useCaches = false
                c.requestMethod = method
                c.setRequestProperty("Accept", "application/json")
                if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
                if (body != null) {
                    c.doOutput = true
                    c.setRequestProperty("Content-Type", "application/json")
                    c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
                val code = c.responseCode
                val text = if (code == 200) c.inputStream.use { s ->
                    val buf = java.io.ByteArrayOutputStream()
                    val b = ByteArray(8192)
                    while (true) {
                        val n = s.read(b)
                        if (n < 0) break
                        buf.write(b, 0, n)
                        if (buf.size() > max) break
                    }
                    if (buf.size() > max) null else buf.toString("UTF-8")
                } else null
                code to text
            } finally { c.disconnect() }
        } catch (e: Exception) { 0 to null }
    }

    private fun json(text: String?): org.json.JSONObject? = if (text == null) null else try { org.json.JSONObject(text) } catch (e: Exception) { null }

    fun cleanServer(s: String?): String? = s?.trim()?.lowercase()?.takeIf { it.length <= 200 && SERVER.matches(it) }

    /** The address in the site's answer {"api": "https://..."}; null when there is none. */
    fun readServer(body: String?): String? = cleanServer(json(body)?.opt("api") as? String)

    /** The server already known, without a call. */
    fun serverCached(kv: Kv): String? = cleanServer(kv.get(K_SERVER))

    /** Whether the server was looked up a moment ago (found or not). */
    fun lookedUp(kv: Kv, now: Long): Boolean {
        val at = kv.get(K_SERVER_AT)?.toLongOrNull() ?: return false
        return now >= at && now - at < LOOKUP_KEEP_MS
    }

    /** Looks the server up on the site (GET <SITE>server.json: https only, no redirects, at most 4 KB). Blocking.
     *  Keeps what it finds; a failed lookup leaves what was known as it was. */
    fun findServer(kv: Kv, now: Long = System.currentTimeMillis()): String? {
        kv.put(K_SERVER_AT, now.toString())
        val (status, body) = call("GET", SITE + "server.json", null, null, SERVER_MAX, 3000)
        val url = if (status == 200) readServer(body) else null
        if (url != null) kv.put(K_SERVER, url)
        return url
    }

    /** The server to talk to: the one known, else a lookup now unless one was made a moment ago. Blocking. */
    fun server(kv: Kv, now: Long = System.currentTimeMillis()): String? {
        if (lookedUp(kv, now)) return serverCached(kv)
        return findServer(kv, now) ?: serverCached(kv)
    }

    /** Where the account's calls go: this fork's own server, or the test site of a DEBUG build made with
     *  -PstudioTestUrl=<local site> (emulator tests; a release build never reads it). "" while neither is known. */
    fun studio(kv: Kv): String = BuildConfig.STUDIO_TEST.takeIf { BuildConfig.DEBUG && testSiteOk(it) } ?: serverCached(kv).orEmpty()

    /** The same for a call the person just asked for: when nothing is known it looks now, whatever was tried before. */
    private fun baseNow(kv: Kv): String = studio(kv).ifEmpty { (serverCached(kv) ?: findServer(kv)).orEmpty() }
    /** For the calls the TV makes by itself: no second lookup straight after one that found nothing. */
    private fun base(kv: Kv): String = studio(kv).ifEmpty { server(kv).orEmpty() }

    /** A test site is accepted only as https, or as plain http to this computer's own address (127.0.0.1) with a port; the emulator
     *  tests reach their local site with adb reverse of that port. Anything else is ignored. */
    fun testSiteOk(url: String): Boolean = Regex("https://[A-Za-z0-9.:-]+|http://127\\.0\\.0\\.1:\\d{1,5}").matches(url)
    /** The line added to the TV page's config.js in a DEBUG build made with -PstudioTestUrl, after whatever config it had. */
    fun testStoreLine(base: String?): String =
        if (base == null) "" else "\nwindow.COUCH_CONFIG = Object.assign(window.COUCH_CONFIG || {}, { design_store: \"$base\" });\n"
    private const val INBOX_MAX = 64 * 1024
    // When the TV asks is the page's (design-code.js, app.js: after 30 minutes away, a press, or once a week; Studio's
    // poll only when longer). Here the numbers are only kept sane: poll 30 s to 20 days (a week when missing),
    // a 429's Retry-After 30 s to a day (15 minutes when missing or a date).
    const val POLL_MIN = 30L
    const val POLL_MAX = 1728000L
    const val POLL_DEFAULT = 604800L
    const val WAIT_MAX = 86400L
    const val WAIT_DEFAULT = 900L
    private val TITLE_DROP = Regex("[\\u0000-\\u001f\\u007f<>]")

    private fun clampSecs(v: Long?, lo: Long, hi: Long, dflt: Long): Long = if (v == null) dflt else v.coerceIn(lo, hi)

    /**
     * What the page may see of an answer: {state: "item", code, title, poll}, {state: "none", poll},
     * {state: "unlinked"}, {state: "wait", wait} or {state: "error"}. Several items: only the newest (the last).
     */
    fun readInbox(status: Int, body: String?, retryAfter: String?): org.json.JSONObject {
        val out = org.json.JSONObject()
        when {
            status == 401 -> return out.put("state", "unlinked")
            status == 429 -> return out.put("state", "wait").put("wait", clampSecs(retryAfter?.trim()?.toLongOrNull(), POLL_MIN, WAIT_MAX, WAIT_DEFAULT))
            status != 200 || body == null || body.length > INBOX_MAX -> return out.put("state", "error")
        }
        val j = try { org.json.JSONObject(body) } catch (e: Exception) { return out.put("state", "error") }
        val poll = clampSecs(j.opt("poll").let { if (it is Number) it.toLong() else null }, POLL_MIN, POLL_MAX, POLL_DEFAULT)
        // "Remove my keys" was pressed on the website while this TV held keys: the page drops them (said once by the store)
        if (j.optBoolean("drop_keys", false)) out.put("drop_keys", true)
        val items = j.optJSONArray("items") ?: return out.put("state", "error")
        for (i in items.length() - 1 downTo maxOf(0, items.length() - 5)) {
            val it = items.optJSONObject(i) ?: continue
            val code = cleanCode(it.opt("code") as? String) ?: continue
            val title = ((it.opt("title") as? String) ?: "").replace(TITLE_DROP, "").replace(Regex("\\s+"), " ").trim().take(60)
            return out.put("state", "item").put("code", code).put("title", title).put("poll", poll)
        }
        return out.put("state", "none").put("poll", poll)
    }

    /** A 401 is about the link that was asked with: a newer one written meanwhile stays. */
    fun answered(kv: Kv, asked: String, r: org.json.JSONObject) {
        if (r.optString("state") != "unlinked") return
        if (token(kv) == asked) unlink(kv) else r.put("state", "error")
    }

    /** Asks the inbox once (GET <server>/v1/tv/inbox with the link as a Bearer token: https, no redirects followed, so
     *  the token never goes anywhere else; at most 64 KB read). Blocking: off the main thread. A 401 forgets the link
     *  here and now. The page gets only what readInbox keeps: one checked CTV1 code and its title, or a state. */
    fun inbox(kv: Kv): org.json.JSONObject {
        val token = token(kv) ?: return org.json.JSONObject().put("state", "unlinked")
        val base = base(kv)
        if (base.isEmpty()) return org.json.JSONObject().put("state", "error")
        val (status, body) = call("GET", "$base/v1/tv/inbox", null, token, INBOX_MAX)
        val r = readInbox(status, body, null)
        answered(kv, token, r)
        return r
    }

    // ---- The household's details (this fork, docs/CLOUD.md GET /v1/tv/home): a linked TV asks for them itself ----
    // The town, the people and the guest Wi-Fi the owner keeps on the site, with no design in between: the TV
    // asks when its home comes to the front, so a change made on the site is on the TV within minutes.
    // Same rules as the inbox: the server's own https address, the link as a Bearer token, no redirects followed,
    // at most 700 KB read. The pack is handed to the page as it came (the page checks it, design-code.js readHome);
    // here only the version is looked at, so a TV that already has it is handed nothing and its home does not
    // start again for nothing. A 401 forgets the link here and now.
    private const val HOME_MAX = 700 * 1024
    private const val K_HOME_REV = "home_rev"

    /**
     * What the page may see of an answer: {state: "ok", rev, home, fresh} (home may be null: the account has
     * none, or this TV gets none), {state: "unlinked"}, {state: "wait"} or {state: "error"}.
     * fresh: the page has not been given this version yet (homeTaken remembers what it was given).
     */
    fun readHome(status: Int, body: String?): org.json.JSONObject {
        val out = org.json.JSONObject()
        when {
            status == 401 -> return out.put("state", "unlinked")
            status == 429 -> return out.put("state", "wait")
            status != 200 || body == null || body.length > HOME_MAX -> return out.put("state", "error")
        }
        val j = json(body) ?: return out.put("state", "error")
        val rev = j.opt("rev")
        if (rev !is Number || rev.toLong() < 0 || rev.toLong() > 1_000_000_000L) return out.put("state", "error")
        val home = j.opt("home")
        return out.put("state", "ok").put("rev", rev.toLong()).put("home", home ?: org.json.JSONObject.NULL)
    }

    /** Asks for the household's details once (GET <server>/v1/tv/home). Blocking: off the main thread. */
    fun home(kv: Kv): org.json.JSONObject {
        val token = token(kv) ?: return org.json.JSONObject().put("state", "unlinked")
        val base = base(kv)
        if (base.isEmpty()) return org.json.JSONObject().put("state", "error")
        val (status, body) = call("GET", "$base/v1/tv/home", null, token, HOME_MAX)
        val r = readHome(status, body)
        answered(kv, token, r)
        if (r.optString("state") == "ok") r.put("fresh", r.optLong("rev") != (kv.get(K_HOME_REV)?.toLongOrNull() ?: -1L))
        return r
    }

    /** The page was given version [rev] of the household's details (it answered): the next look hands over nothing
     *  more until the account's version changes. */
    fun homeTaken(kv: Kv, rev: Long) { if (rev >= 0) kv.put(K_HOME_REV, rev.toString()) }

    // ---- The pool (lane C, 28 Nov 2026): AstralPool Connect 10 through the account ----
    // POST <Studio>/v1/setup/pool with the link as a Bearer token: the server opens the pool's approval code (locked in the
    // account), asks ConnectMyPool and answers with the readings only. Same rules as the inbox: Studio's own https address,
    // no redirects, no cookies, at most 16 KB read. An action is {kind: pump|heater|light, dev, value}; nothing else is sent.
    private const val POOL_MAX = 16 * 1024
    private val POOL_KINDS = setOf("pump", "heater", "light")
    private val POOL_ID = Regex("^[a-z0-9]{1,24}$")

    /** The body sent for [arg] (the page's JSON, or "" for the readings), or null when the page asked for something else. */
    fun poolBody(arg: String?): org.json.JSONObject? {
        val out = org.json.JSONObject()
        if (arg.isNullOrBlank()) return out
        val j = try { org.json.JSONObject(arg) } catch (e: Exception) { return null }
        val kind = j.optString("kind")
        if (kind !in POOL_KINDS) return null
        val dev = j.opt("dev")
        if (dev !is Number || dev.toInt() !in 0..255) return null
        val a = org.json.JSONObject().put("kind", kind).put("dev", dev.toInt())
        val v = j.opt("value")
        if (v is Number) { if (v.toInt() !in 0..5) return null; a.put("value", v.toInt()) }
        out.put("action", a)
        return out
    }

    /** What the page may see of an answer: the server's own object, or {ok: false, error}; an action's id echoed back. */
    fun readPool(status: Int, body: String?, id: String?): org.json.JSONObject {
        val out = when {
            status == 401 -> org.json.JSONObject().put("ok", false).put("error", "unlinked")
            status == 429 -> org.json.JSONObject().put("ok", false).put("error", "throttle")
            status != 200 || body == null || body.length > POOL_MAX -> org.json.JSONObject().put("ok", false).put("error", "error")
            else -> try { org.json.JSONObject(body) } catch (e: Exception) { org.json.JSONObject().put("ok", false).put("error", "error") }
        }
        if (id != null && POOL_ID.matches(id)) out.put("id", id)
        return out
    }

    /** This fork: the server has no pool (docs/CLOUD.md), so the answer is "no" and nothing is sent. The link is
     *  left as it is: only the inbox and "leave" may forget it. */
    fun pool(kv: Kv, arg: String?): org.json.JSONObject {
        val id = try { if (arg.isNullOrBlank()) null else org.json.JSONObject(arg).optString("id").takeIf { it.isNotEmpty() } } catch (e: Exception) { null }
        if (poolBody(arg) == null) return readPool(400, null, id)
        if (token(kv) == null) return readPool(401, null, id)
        return readPool(404, null, id)
    }

    // ---- Linking this TV itself (this fork): a code on the screen, entered on the owner's own site ----
    // POST <server>/v1/tv/link/start {tv} -> {user_code, device_code, verify, interval, expires_in};
    // POST <server>/v1/tv/link/poll {device_code} -> {pending: true} or {link, tv_id, name}; 410 when the request
    // is too old. The device code is what the link is handed to, so it stays here and never goes to the page.
    private const val LINK_MAX = 16 * 1024
    private val USER_CODE = Regex("^[A-Z0-9]{4}-[A-Z0-9]{4}$")
    private val DEVICE = Regex("^[A-Za-z0-9_-]{43}$")
    private val VERIFY = Regex("^https://[a-z0-9.-]+(:\\d{1,5})?/[a-z0-9/_-]*app/#link=[A-Z0-9]{4}-[A-Z0-9]{4}$")
    @Volatile private var device: String? = null

    private fun cleanName(v: Any?): String = ((v as? String) ?: "").replace(TITLE_DROP, "").replace(Regex("\\s+"), " ").trim().take(40)

    /** What the page may see of the answer to "start": {ok: true, user_code, verify, interval, expires_in} or
     *  {ok: false, error: "error"}. Only exact shapes are taken; the device code is kept here. */
    fun readLinkStart(status: Int, body: String?): org.json.JSONObject {
        val out = org.json.JSONObject()
        val j = json(body)
        val user = j?.opt("user_code") as? String
        val dev = j?.opt("device_code") as? String
        val verify = j?.opt("verify") as? String
        if (status != 200 || j == null || user == null || !USER_CODE.matches(user) || dev == null || !DEVICE.matches(dev) ||
            verify == null || !VERIFY.matches(verify)) return out.put("ok", false).put("error", "error")
        device = dev
        out.put("ok", true).put("user_code", user).put("verify", verify)
        out.put("interval", clampSecs((j.opt("interval") as? Number)?.toLong(), 2, 10, 3))
        out.put("expires_in", clampSecs((j.opt("expires_in") as? Number)?.toLong(), 60, 3600, 900))
        return out
    }

    /** What a poll says, with the link in it: {state: "pending"} | {state: "linked", link, name} | {state: "expired"} |
     *  {state: "error"}. linkPoll takes the link out before the page sees the answer. */
    fun readLinkPoll(status: Int, body: String?): org.json.JSONObject {
        val out = org.json.JSONObject()
        if (status == 404 || status == 410) return out.put("state", "expired")
        if (status == 429) return out.put("state", "pending")
        val j = json(body)
        if (status != 200 || j == null) return out.put("state", "error")
        if (j.optBoolean("pending", false)) return out.put("state", "pending")
        val link = j.opt("link") as? String
        if (link == null || !LINK.matches(link)) return out.put("state", "error")
        return out.put("state", "linked").put("link", link).put("name", cleanName(j.opt("name")))
    }

    /** Asks the server for a code for this TV ([tv]: what this TV says about itself, TvReport.reportJson). Blocking.
     *  {ok: false, error: "noserver"} when the site could not name a server. */
    fun linkStart(kv: Kv, tv: org.json.JSONObject): org.json.JSONObject {
        val base = baseNow(kv)
        if (base.isEmpty()) { device = null; return org.json.JSONObject().put("ok", false).put("error", "noserver") }
        val (status, body) = call("POST", "$base/v1/tv/link/start", tv.toString(), null, LINK_MAX)
        val r = readLinkStart(status, body)
        if (!r.optBoolean("ok", false)) device = null   // no code was asked for: nothing of an older request may be polled
        return r
    }

    /** One look at whether the code was entered. Blocking. The page sees {state: "pending"}, {state: "linked", name},
     *  {state: "expired"} or {state: "error"}. On "linked" the link is kept here, in this TV's private store. */
    fun linkPoll(kv: Kv): org.json.JSONObject {
        val dev = device ?: return org.json.JSONObject().put("state", "expired")
        val base = baseNow(kv)
        if (base.isEmpty()) return org.json.JSONObject().put("state", "error")
        val (status, body) = call("POST", "$base/v1/tv/link/poll", org.json.JSONObject().put("device_code", dev).toString(), null, LINK_MAX)
        val r = readLinkPoll(status, body)
        if (r.optString("state") == "expired") {
            if (device == dev) device = null
        } else if (r.optString("state") == "linked") {
            val link = r.optString("link")
            r.remove("link")
            val had = token(kv)
            kv.put(K_LINK, link)
            if (had != null && had != link) letGo(kv, had)
            if (device == dev) device = null
        }
        return r
    }
}
