"""scripts/sync-upstream.py: the merge with the original project, and what it refuses to do.

Every test makes two real git repositories in a temporary directory: the original project (a few
files and a release tag) and this fork (a clone with this fork's own lines in it).

Run: python3 tests/test_sync_upstream.py"""
import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location("sync_upstream", ROOT / "scripts/sync-upstream.py")
su = importlib.util.module_from_spec(spec)
spec.loader.exec_module(su)

GRADLE = "tv-home/android/app/build.gradle.kts"
APP_JS = "tv-home/web/app.js"
FORK_ONLY = ("scripts/next-release-version.py", "scripts/sync-upstream.py",
             ".github/workflows/release.yml", ".github/workflows/upstream-sync.yml",
             ".github/workflows/pages.yml", ".github/workflows/cloud.yml", "site/index.html",
             # the app on the site and its own server (docs/CLOUD.md)
             "site/server.json", "site/app/index.html", "site/app/app.js", "site/app/api.js", "site/app/designer.js",
             "site/app/household.js", "site/app/tvs.js", "site/app/ui.js", "site/app/widget-info.js",
             "site/app/config.js", "site/app/app.css", "scripts/build-site.sh", "cloud/src/index.js",
             "cloud/schema.sql", "cloud/wrangler.toml", "cloud/test/api.test.mjs", "docs/CLOUD.md",
             "tests/test_app_browser.mjs", "tests/test_tv_link_browser.mjs", "tests/test_tv_apps_browser.mjs",
             # the phone's remote, the page that sends a design, and a screen that is not 16:9
             "on-tv/web/remote.html", "on-tv/web/send.html", "on-tv/web/setup.html",
             "tests/test_phone_remote_send_browser.mjs", "tests/test_screen_shape_browser.mjs",
             "tv-home/web/design.js", "tv-home/web/widget-detail.js", "tv-home/web/phone-words.js",
             "tv-home/android/app/src/main/java/app/couchtv/launcher/PhoneServer.kt",
             # files the original project has too, with this fork's own lines in them
             "tv-home/web/design-code.js", "tv-home/web/i18n.js",
             "tv-home/android/app/src/main/java/app/couchtv/launcher/AccountLink.kt",
             "setup-app/couchtv_setup/studio.py",
             "tests/test_design_code.js", "tests/test_phone_words.mjs", "tests/test_wording_leftovers.mjs",
             "tests/test_phone_send.mjs")

# what the original project has in build.gradle.kts, and the two lines this fork added beside the version
BASE_GRADLE_LINES = r"""
        // Where the bridge might be.
        val updateRepo = (project.findProperty("updateRepo") as String? ?: "Seagey/couch-tv").trim()
""".strip("\n")
FORK_GRADLE_LINES = r"""
        // A fork's own releases (scripts/build-apk.sh passes VERSION_CODE and VERSION_NAME through):
        (project.findProperty("versionCode") as String?)?.toIntOrNull()?.takeIf { it > 0 }?.let { versionCode = it }
        (project.findProperty("versionName") as String?)?.trim()?.takeIf { Regex("[0-9]+(\\.[0-9]+)+").matches(it) }?.let { versionName = it }
""".strip("\n")
# what this fork's build copies for the phone (the real file has it in its BundleTvWeb task)
FORK_GRADLE_BUNDLE = '// for (n in listOf("setup.html", "remote.html", "send.html", "shim.js"))\n'

BASE_APP_JS = """\
// the home
function touchOn() {
  document.documentElement.classList.add("has-touch");
}
function fingerKey(key, arrow) { return key; }
var SITE_URL = "https://example.test/";
window.addEventListener("touchstart", fingerStart, { capture: true, passive: true });
window.addEventListener("touchmove", fingerMove, { capture: true, passive: false });
window.addEventListener("touchend", fingerEnd, { capture: true, passive: true });
var row = "base row";
function makeitAsked() {}
var accountLinkStart = true;
function applyAccountApps(apps) { return true; }
// this fork: the rows and the QR for the phone's pages, and a design handed over by the phone
function setupPhoneRows() {}
function phoneLinkClose() {}
function phoneDesign(text) { return true; }
"""


def gradle(code, name, fork=False, extra=""):
    lines = ["android {", "    defaultConfig {", f"        versionCode = {code}", f'        versionName = "{name}"']
    if extra:
        lines.append(extra)
    if fork:
        lines.append(FORK_GRADLE_LINES)
    lines += [BASE_GRADLE_LINES, "    }", "}"]
    return "\n".join(lines) + "\n"


def fields(r):
    out = {}
    for line in r.stdout.splitlines():
        if "=" in line:
            k, _, v = line.partition("=")
            out[k] = v
    return out


class Sync(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.up = Path(self.tmp.name) / "original"
        self.fork = Path(self.tmp.name) / "fork"
        self.up.mkdir()
        self.g(self.up, "init", "-q", "-b", "main")
        self.identify(self.up, "Original", "original@example.com")
        (self.up / GRADLE).parent.mkdir(parents=True)
        (self.up / GRADLE).write_text(gradle(40, "0.13.24"))
        (self.up / APP_JS).parent.mkdir(parents=True)
        (self.up / APP_JS).write_text(BASE_APP_JS)
        (self.up / "tv-home/web/app.css").write_text("html.has-touch .apps { touch-action: none; }\n")
        (self.up / "tv-home/android/app/src/main/java/app/couchtv/launcher/MainActivity.kt").parent.mkdir(parents=True)
        (self.up / "tv-home/android/app/src/main/java/app/couchtv/launcher/MainActivity.kt").write_text(
            "            val touchApps = if (notTv) packageManager.queryIntentActivities(q, 0) else emptyList()\n"
            "        fun accountLinkStart(): Boolean = true\n"
            # this fork: the phone's remote, its two pages, and the household's details from the account
            "        private fun phoneKey(name: String, hold: Boolean): Boolean = true\n"
            "        private fun phoneVolume(action: String): Boolean = true\n"
            "        fun phoneRemoteLink(): String = \"null\"\n"
            "        fun phoneDesignLink(): String = \"null\"\n"
            "        fun accountHome(): Boolean = true\n")
        (self.up / "scripts").mkdir()
        (self.up / "scripts/build-apk.sh").write_text("#!/bin/sh\n# VERSION_CODE VERSION_NAME HOME_ONLY\n")
        (self.up / "README.md").write_text("the original project\n")
        self.g(self.up, "add", "-A")
        self.g(self.up, "commit", "-q", "-m", "0.13.24")
        self.g(self.up, "tag", "v0.13.24")
        self.g(Path(self.tmp.name), "clone", "-q", str(self.up), str(self.fork))
        self.identify(self.fork, "Fork", "fork@example.com")

        # what this fork added
        (self.fork / GRADLE).write_text(gradle(40, "0.13.24", fork=True) + FORK_GRADLE_BUNDLE)
        (self.fork / APP_JS).write_text(BASE_APP_JS.replace('var row = "base row";', 'var row = "fork row";'))
        for rel in FORK_ONLY:
            dst = self.fork / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(ROOT / rel, dst)
        self.g(self.fork, "add", "-A")
        self.g(self.fork, "commit", "-q", "-m", "this fork's own lines")
        self.head = self.rev(self.fork, "HEAD")

    def g(self, cwd, *args):
        return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)

    def identify(self, repo, name, mail):
        self.g(repo, "config", "user.name", name)
        self.g(repo, "config", "user.email", mail)
        self.g(repo, "config", "commit.gpgsign", "false")

    def rev(self, repo, ref):
        return self.g(repo, "rev-parse", ref).stdout.strip()

    def original_release(self, version, code, tag="v0.13.33", edit=None):
        """The original project publishes a release: its version goes up, and edit() may change more."""
        (self.up / GRADLE).write_text(gradle(code, version))
        if edit:
            edit(self.up)
        self.g(self.up, "add", "-A")
        self.g(self.up, "commit", "-q", "-m", version)
        if tag:
            self.g(self.up, "tag", tag)
        return self.rev(self.up, "HEAD")

    def sync(self, *args, env=None):
        return subprocess.run([sys.executable, str(ROOT / "scripts/sync-upstream.py"), "--url", str(self.up), *args],
                              cwd=self.fork, capture_output=True, text=True, env=env)

    def assert_untouched(self):
        self.assertEqual(self.rev(self.fork, "HEAD"), self.head)
        self.assertEqual(self.g(self.fork, "status", "--porcelain").stdout, "")

    def test_the_version_conflict_is_settled(self):
        up = self.original_release("0.13.33", 49)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 0, r.stderr)
        f = fields(r)
        self.assertEqual((f["status"], f["ref"], f["version"], f["upstream"]), ("merged", "v0.13.33", "0.13.33", "Seagey/couch-tv"))
        self.assertEqual(f["commit"], self.rev(self.fork, "HEAD"))
        self.assertEqual(self.rev(self.fork, "HEAD^1"), self.head)
        self.assertEqual(self.rev(self.fork, "HEAD^2"), up)
        text = (self.fork / GRADLE).read_text()
        self.assertIn('        versionCode = 49\n        versionName = "0.13.33"\n', text)
        self.assertNotIn("versionCode = 40", text)
        self.assertNotIn('"0.13.24"', text)
        self.assertIn('project.findProperty("versionCode")', text)      # this fork's own lines stay
        self.assertIn('project.findProperty("updateRepo")', text)
        self.assertNotIn("<<<<<<<", text)
        self.assertEqual(self.g(self.fork, "status", "--porcelain").stdout, "")
        self.assertIn("Merge Seagey/couch-tv v0.13.33 into", self.g(self.fork, "log", "-1", "--pretty=%s").stdout)

    def test_a_merge_without_a_conflict(self):
        up = self.original_release("0.13.33", 49, edit=lambda d: (d / "README.md").write_text("the original project\nmore\n"))
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(fields(r)["status"], "merged")
        self.assertEqual(self.rev(self.fork, "HEAD^2"), up)
        self.assertIn("more", (self.fork / "README.md").read_text())
        self.assertIn('var row = "fork row";', (self.fork / APP_JS).read_text())

    def test_a_branch_can_be_merged(self):
        up = self.original_release("0.13.34", 50, tag=None)
        r = self.sync("--ref", "main")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual((fields(r)["status"], fields(r)["ref"]), ("merged", "main"))
        self.assertEqual(self.rev(self.fork, "HEAD^2"), up)

    def test_nothing_to_do_when_the_release_is_already_here(self):
        self.original_release("0.13.33", 49)
        self.assertEqual(self.sync("--ref", "v0.13.33").returncode, 0)
        head = self.rev(self.fork, "HEAD")
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(fields(r)["status"], "up-to-date")
        self.assertEqual(self.rev(self.fork, "HEAD"), head)
        # and the tag the fork already has is fetched again without trouble
        self.assertEqual(self.sync("--ref", "v0.13.24").returncode, 0)

    def test_another_conflict_is_left_for_a_person(self):
        def edit(d):
            p = d / APP_JS
            p.write_text(p.read_text().replace('var row = "base row";', 'var row = "new row";'))
        self.original_release("0.13.33", 49, edit=edit)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 3, r.stderr)
        f = fields(r)
        self.assertEqual((f["status"], f["conflict"]), ("conflict", APP_JS))
        self.assert_untouched()      # the version conflict it did settle is undone too
        self.assertIn(APP_JS, r.stderr)

    def test_a_version_block_with_more_in_it_is_left_for_a_person(self):
        self.original_release("0.13.33", 49, edit=lambda d: (d / GRADLE).write_text(
            gradle(49, "0.13.33", extra='        versionNameSuffix = "-rc"')))
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 3, r.stderr)
        self.assertEqual(fields(r)["conflict"], GRADLE)
        self.assert_untouched()

    def test_a_merge_that_takes_the_touch_control_away_is_undone(self):
        def edit(d):
            p = d / APP_JS
            p.write_text(p.read_text().replace('  document.documentElement.classList.add("has-touch");\n', ""))
        self.original_release("0.13.33", 49, edit=edit)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 4, r.stderr)
        f = fields(r)
        self.assertEqual((f["status"], f["missing"]), ("missing", f'{APP_JS}: classList.add("has-touch")'))
        self.assert_untouched()

    def test_a_merge_that_takes_the_update_address_away_is_undone(self):
        def edit(d):
            p = d / GRADLE
            p.write_text(p.read_text().replace('project.findProperty("updateRepo")', 'project.findProperty("repo")'))
        self.original_release("0.13.33", 49, edit=edit)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 4, r.stderr)
        self.assertIn('project.findProperty("updateRepo")', fields(r)["missing"])
        self.assert_untouched()

    def test_a_merge_that_takes_the_site_link_away_is_undone(self):
        def edit(d):
            p = d / APP_JS
            p.write_text(p.read_text().replace('var SITE_URL = "https://example.test/";\n', ""))
        self.original_release("0.13.33", 49, edit=edit)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 4, r.stderr)
        self.assertIn("var SITE_URL =", fields(r)["missing"])
        self.assert_untouched()

    def test_the_originals_workflow_changes_are_left_out(self):
        # a workflow may not push changes to workflow files: this fork's own stay, the original's are named
        wf = self.fork / ".github/workflows/build.yml"
        wf.parent.mkdir(parents=True, exist_ok=True)
        wf.write_text("name: Build\non: push\n")
        self.g(self.fork, "add", "-A")
        self.g(self.fork, "commit", "-q", "-m", "a workflow of the original's, in this fork")
        self.head = self.rev(self.fork, "HEAD")

        def edit(d):      # the original changes it and adds another one: both sides added build.yml
            (d / ".github/workflows").mkdir(parents=True, exist_ok=True)
            (d / ".github/workflows/build.yml").write_text("name: Build\non: [push, pull_request]\n")
            (d / ".github/workflows/lint.yml").write_text("name: Lint\n")
        self.original_release("0.13.33", 49, edit=edit)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 0, r.stderr)
        f = fields(r)
        self.assertEqual((f["status"], f["workflows"]), ("merged", "2"))
        self.assertEqual(sorted(l.split("=", 1)[1] for l in r.stdout.splitlines() if l.startswith("workflow=")),
                         [".github/workflows/build.yml", ".github/workflows/lint.yml"])
        self.assertEqual(wf.read_text(), "name: Build\non: push\n")
        self.assertFalse((self.fork / ".github/workflows/lint.yml").exists())
        self.assertEqual(self.g(self.fork, "diff", "--name-only", "HEAD^1", "HEAD", "--", ".github/workflows").stdout, "")
        self.assertIn('versionName = "0.13.33"', (self.fork / GRADLE).read_text())      # the rest of the merge is there
        self.assertIn("left out", self.g(self.fork, "log", "-1", "--pretty=%b").stdout)

    def test_a_workflow_file_both_sides_changed_is_kept_as_this_fork_has_it(self):
        # a clean merge: the original changes one line of build.yml, this fork added another
        (self.up / ".github/workflows").mkdir(parents=True, exist_ok=True)
        (self.up / ".github/workflows/build.yml").write_text("name: Build\non: push\njobs: {}\n")
        self.g(self.up, "add", "-A")
        self.g(self.up, "commit", "-q", "-m", "a workflow")
        self.g(self.fork, "fetch", "-q", str(self.up), "main:refs/remotes/origin/main")
        self.g(self.fork, "merge", "-q", "--no-edit", "refs/remotes/origin/main")
        (self.fork / ".github/workflows/build.yml").write_text("name: Build\non: push\njobs: {}\n# this fork's line\n")
        self.g(self.fork, "commit", "-qam", "this fork's workflow line")
        self.head = self.rev(self.fork, "HEAD")
        self.original_release("0.13.33", 49, edit=lambda d: (d / ".github/workflows/build.yml").write_text(
            "name: Build\non: [push, pull_request]\njobs: {}\n"))
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(fields(r)["workflows"], "1")
        self.assertEqual((self.fork / ".github/workflows/build.yml").read_text(),
                         "name: Build\non: push\njobs: {}\n# this fork's line\n")

    def test_an_unknown_ref_is_an_error(self):
        r = self.sync("--ref", "v9.9.9")
        self.assertEqual(r.returncode, 1)
        self.assertIn("no tag, branch or commit called v9.9.9", r.stderr)
        self.assert_untouched()

    def test_a_computer_without_a_git_identity(self):
        # a workflow's checkout leaves no user.name and user.email; the merge must go through all the same
        self.original_release("0.13.33", 49)
        for name in ("user.name", "user.email"):
            self.g(self.fork, "config", "--unset", name)
        env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)
        r = self.sync("--ref", "v0.13.33", env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(fields(r)["status"], "merged")
        self.assertEqual(self.g(self.fork, "log", "-1", "--pretty=%cn <%ce>").stdout.strip(),
                         "couch-tv sync <couch-tv-sync@users.noreply.github.com>")

    def test_a_dirty_tree_is_an_error(self):
        (self.fork / "README.md").write_text("changed\n")
        r = self.sync("--ref", "v0.13.24")
        self.assertEqual(r.returncode, 1)
        self.assertIn("working tree has changes", r.stderr)

    def test_no_merge_on_top_of_a_merge(self):
        def edit(d):
            p = d / APP_JS
            p.write_text(p.read_text().replace('var row = "base row";', 'var row = "new row";'))
        self.original_release("0.13.33", 49, edit=edit)
        self.g(self.fork, "fetch", "-q", str(self.up), "tag", "v0.13.33")
        subprocess.run(["git", "merge", "--no-commit", "v0.13.33"], cwd=self.fork, capture_output=True, text=True)
        r = self.sync("--ref", "v0.13.33")
        self.assertEqual(r.returncode, 1)
        self.assertIn("a merge is already in progress", r.stderr)


class ResolveGradle(unittest.TestCase):
    CONFLICT = (
        "android {\n"
        "    defaultConfig {\n"
        "<<<<<<< HEAD\n"
        "        versionCode = 40\n"
        '        versionName = "0.13.24"\n'
        "        // this fork's lines\n"
        '        (project.findProperty("versionCode") as String?)?.let { versionCode = it }\n'
        "=======\n"
        "        versionCode = 49\n"
        '        versionName = "0.13.33"\n'
        ">>>>>>> v0.13.33\n"
        "    }\n"
        "}\n"
    )
    SETTLED = (
        "android {\n"
        "    defaultConfig {\n"
        "        versionCode = 49\n"
        '        versionName = "0.13.33"\n'
        "        // this fork's lines\n"
        '        (project.findProperty("versionCode") as String?)?.let { versionCode = it }\n'
        "    }\n"
        "}\n"
    )

    def test_the_originals_version_wins_and_the_fork_keeps_its_lines(self):
        self.assertEqual(su.resolve_gradle(self.CONFLICT), self.SETTLED)

    def test_two_conflicts_are_both_settled(self):
        text = self.CONFLICT + self.CONFLICT
        self.assertEqual(su.resolve_gradle(text), self.SETTLED + self.SETTLED)

    def test_a_text_without_a_conflict_is_returned_as_it_is(self):
        self.assertEqual(su.resolve_gradle(self.SETTLED), self.SETTLED)

    def test_anything_else_in_the_originals_part_is_not_settled(self):
        for theirs in ('        versionName = "0.13.33"\n        versionNameSuffix = ""\n',
                       '        targetSdk = 35\n',
                       '        versionCode = 49\n        // a note\n        versionName = "0.13.33"\n'):
            head, _, tail = self.CONFLICT.partition("=======\n")
            text = head + "=======\n" + theirs + tail
            self.assertIsNone(su.resolve_gradle(text), theirs)

    def test_a_version_line_the_fork_does_not_have_is_not_settled(self):
        head, _, tail = self.CONFLICT.partition("=======\n")
        text = head.replace("        versionCode = 40\n", "") + "=======\n" + tail
        self.assertIsNone(su.resolve_gradle(text))

    def test_a_block_that_does_not_end_is_not_settled(self):
        self.assertIsNone(su.resolve_gradle(self.CONFLICT.replace(">>>>>>> v0.13.33\n", "")))
        self.assertIsNone(su.resolve_gradle(self.CONFLICT.replace("=======\n", "")))

    def test_version_lines(self):
        self.assertEqual(su.version_lines(self.CONFLICT),
                         {"Code": "versionCode = 49", "Name": 'versionName = "0.13.33"'})   # the last one wins
        self.assertEqual(su.version_lines(self.SETTLED),
                         {"Code": "versionCode = 49", "Name": 'versionName = "0.13.33"'})


class NewestRelease(unittest.TestCase):
    """How the newest release of the original project is found."""

    LS_REMOTE = (
        "aaa\trefs/tags/v0.13.9\n"
        "bbb\trefs/tags/v0.13.33\n"
        "ccc\trefs/tags/v0.13.22-beta.1\n"
        "ddd\trefs/tags/v0.13.33^{}\n"
        "eee\trefs/tags/setup-app-1\n"
    )

    def test_the_highest_release_tag_wins(self):
        real = su.git
        su.git = lambda *args, **kw: subprocess.CompletedProcess(args, 0, self.LS_REMOTE, "")
        self.addCleanup(setattr, su, "git", real)
        self.assertEqual(su.newest_tag("https://example.test/x.git"), "v0.13.33")

    def test_no_release_tag_is_an_error(self):
        real = su.git
        su.git = lambda *args, **kw: subprocess.CompletedProcess(args, 0, "aaa\trefs/tags/v1-beta.1\n", "")
        self.addCleanup(setattr, su, "git", real)
        with self.assertRaises(RuntimeError):
            su.newest_tag("https://example.test/x.git")

    def test_githubs_answer_comes_first(self):
        calls = []

        def api(upstream, token=None):
            calls.append(token)
            if token:
                raise RuntimeError("403")
            return "v0.13.32"
        real_api, real_tags = su.release_from_api, su.newest_tag
        su.release_from_api, su.newest_tag = api, lambda url: self.fail("git should not be asked")
        self.addCleanup(setattr, su, "release_from_api", real_api)
        self.addCleanup(setattr, su, "newest_tag", real_tags)
        os.environ["GH_TOKEN"] = "ghs_test"
        self.addCleanup(os.environ.pop, "GH_TOKEN", None)
        self.assertEqual(su.latest_release("Seagey/couch-tv", "https://example.test/x.git"), "v0.13.32")
        self.assertEqual(calls, ["ghs_test", None])      # with the token, then without it

    def test_git_is_asked_when_github_cannot_be(self):
        real_api, real_tags = su.release_from_api, su.newest_tag
        su.release_from_api = lambda upstream, token=None: (_ for _ in ()).throw(RuntimeError("rate limited"))
        su.newest_tag = lambda url: "v0.13.33"
        self.addCleanup(setattr, su, "release_from_api", real_api)
        self.addCleanup(setattr, su, "newest_tag", real_tags)
        os.environ.pop("GH_TOKEN", None)
        os.environ.pop("GITHUB_TOKEN", None)
        self.assertEqual(su.latest_release("Seagey/couch-tv", "https://example.test/x.git"), "v0.13.33")


class NoToken(unittest.TestCase):
    def test_this_forks_token_is_not_sent_to_the_original_project(self):
        """A workflow's checkout leaves this repository's token in git; every call to the original
        project takes it away again."""
        calls = []
        real = su.run_git

        def spy(args, cwd=None):
            calls.append(list(args))
            return subprocess.CompletedProcess(args, 1, "", "")
        su.run_git = spy
        self.addCleanup(setattr, su, "run_git", real)
        with self.assertRaises(RuntimeError):
            su.fetch("https://github.com/Seagey/couch-tv.git", "v1.2.3")
        with self.assertRaises(RuntimeError):
            su.newest_tag("https://github.com/Seagey/couch-tv.git")
        to_original = [c for c in calls if "fetch" in c or "ls-remote" in c]
        self.assertEqual(len(to_original), 3)        # the tag, the branch, the list of tags
        for c in to_original:
            at = c.index("fetch") if "fetch" in c else c.index("ls-remote")
            self.assertEqual(c[at - 2:at], su.NO_TOKEN)      # right before the git command itself


class KeepList(unittest.TestCase):
    def test_everything_the_fork_added_is_in_this_fork(self):
        """The lines the script checks after a merge are lines this fork really has."""
        self.assertEqual(su.missing_pieces(ROOT), [])


if __name__ == "__main__":
    unittest.main()
