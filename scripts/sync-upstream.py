#!/usr/bin/env python3
"""Brings this fork up to date with the original project, so the tablet build keeps the touch control
and gains everything the original added. .github/workflows/upstream-sync.yml runs it every hour.

  python3 scripts/sync-upstream.py                 # merge the newest release of Seagey/couch-tv
  python3 scripts/sync-upstream.py --ref v0.13.33  # merge that tag
  python3 scripts/sync-upstream.py --ref main     # merge the newest commits, released or not

It works in the repository it is run in, on the branch that is checked out, and leaves a merge
commit. It never pushes: the workflow does that, after its own checks.

What it does
  1. Asks GitHub for the newest release of the original project (or takes --ref) and fetches it.
  2. When this branch already has that commit, prints status=up-to-date and stops.
  3. Merges it without committing (git merge --no-commit --no-ff).
  4. The original's changes under .github/workflows are left out and this fork's own files there
     stay as they are: the token of a workflow may not push changes to workflow files. They are
     named in the output (workflow=...), so a person can take them over.
  5. The one conflict it settles itself is the version in tv-home/android/app/build.gradle.kts, which
     the original changes with every release and this fork changed too: the original's versionCode
     and versionName are taken, this fork's own lines beside them are kept.
  6. Any other conflict: the merge is undone and the files are named. Exit 3.
  7. Checks that this fork's own pieces are still in the merged tree (the touch control, the update
     address, the link to this fork's site, the app and its Cloudflare server, the release, site and
     cloud workflows). Exit 4 when one is gone, the merge undone.
  8. Commits the merge.

Standard output is key=value lines, one a line:
  status=merged|up-to-date|conflict|missing   what happened
  upstream=OWNER/NAME                         the original project
  ref=...                                     what was merged (a tag, a branch or a commit)
  commit=...                                  the merge commit (merged)
  version=...                                 the original's versionName in the merged build.gradle.kts
  conflict=FILE                               a file a person has to merge (conflict), one line each
  missing=FILE: WHAT                          a piece of this fork the merge took away (missing)
  workflows=N                                 how many workflow files of the original were left out
  workflow=FILE                               one of them, one line each (merged)

Exit codes: 0 merged or nothing to do, 1 could not do it (no network, unknown ref, a dirty tree),
3 a conflict needs a person, 4 the merge took away something of this fork's.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

# The repository this is run in (main() sets it from git), not the directory the script was copied from.
ROOT = Path.cwd()
GRADLE = "tv-home/android/app/build.gradle.kts"
WORKFLOWS = ".github/workflows"
UPSTREAM = "Seagey/couch-tv"
# A workflow's checkout leaves this repository's token in git, and git would send it to the original
# project as well, which does not take a token made for this repository. An empty value on the
# command line takes the header away for the calls that go there.
NO_TOKEN = ["-c", "http.https://github.com/.extraheader="]
VERSION_LINE = re.compile(r"^(\s*)version(Code|Name)\s*=\s*(\S.*?)\s*$")
SHA = re.compile(r"^[0-9a-f]{40}$")

# What this fork added and an update must never take away: a file, and the lines that must be in it
# (none: the file has to be there). tests/test_sync_upstream.py keeps this list honest.
KEEP = [
    (GRADLE, ['project.findProperty("versionCode")', 'project.findProperty("versionName")',
              'project.findProperty("updateRepo")', '"remote.html", "send.html"']),
    ("tv-home/web/app.js", ["function touchOn()", 'classList.add("has-touch")',
                            'addEventListener("touchstart", fingerStart',
                            'addEventListener("touchmove", fingerMove',
                            'addEventListener("touchend", fingerEnd', "function fingerKey(",
                            "var SITE_URL =", "function makeitAsked(", "accountLinkStart",
                            "function applyAccountApps(apps)", "function setupPhoneRows(",
                            "function phoneLinkClose(", "function phoneDesign("]),
    ("tv-home/web/app.css", ["html.has-touch"]),
    ("tv-home/web/design-code.js", ["function ownServer(", "function fromPhone("]),
    ("tv-home/web/i18n.js", ["link_tv_label", "tw_code_own_sub"]),
    # a design on a screen that is not 16:9 (a 16:10 tablet): fitted inside it, the dock on the bottom
    ("tv-home/web/design.js", ["function stage()", "function sheetStage("]),
    ("tv-home/web/widget-detail.js", ["function stageBox()"]),
    ("tv-home/web/phone-words.js", ["OURS_ATTR"]),
    ("tv-home/android/app/src/main/java/app/couchtv/launcher/MainActivity.kt", ["val touchApps = if (notTv)",
                                                                               "fun accountLinkStart(",
                                                                               "private fun phoneKey(name: String, hold: Boolean)",
                                                                               "private fun phoneVolume(action: String)",
                                                                               "fun phoneRemoteLink()", "fun phoneDesignLink()",
                                                                               "fun accountHome()"]),
    ("tv-home/android/app/src/main/java/app/couchtv/launcher/AccountLink.kt", ["const val SITE", "fun linkStart(",
                                                                              "fun linkPoll(",
                                                                              "fun readHome(status: Int, body: String?)",
                                                                              "fun home(kv: Kv)", "fun homeTaken(kv: Kv, rev: Long)"]),
    # the phone's remote and the page that sends a design to the TV, over the home network
    ("tv-home/android/app/src/main/java/app/couchtv/launcher/PhoneServer.kt", ['"POST /api/key"', 'path == "/api/design"',
                                                                              '"GET /api/apps"', '"POST /api/launch"',
                                                                              '"POST /api/volume"', 'uri == "/remote"',
                                                                              'uri == "/send"']),
    ("on-tv/web/remote.html", []),
    ("on-tv/web/send.html", []),
    ("on-tv/web/setup.html", ["to-remote", "to-send"]),
    ("setup-app/couchtv_setup/studio.py", ['DEFAULT_STUDIO = ""']),
    ("scripts/build-apk.sh", ["VERSION_CODE", "VERSION_NAME", "HOME_ONLY"]),
    ("scripts/next-release-version.py", []),
    ("scripts/sync-upstream.py", []),
    (".github/workflows/release.yml", []),
    (".github/workflows/upstream-sync.yml", []),
    (".github/workflows/pages.yml", []),
    (".github/workflows/cloud.yml", []),
    ("site/index.html", []),
    # the app on the site and its own server (docs/CLOUD.md)
    ("site/server.json", []),
    ("site/app/index.html", []),
    ("site/app/app.js", ["CouchAPI"]),
    ("site/app/api.js", []),
    ("site/app/designer.js", ["function downloadFile()"]),
    ("site/app/household.js", []),
    ("site/app/tvs.js", []),
    ("site/app/ui.js", []),
    ("site/app/widget-info.js", []),
    ("site/app/config.js", []),
    ("site/app/app.css", []),
    ("scripts/build-site.sh", []),
    ("cloud/src/index.js", ['path === "/v1/tv/link/start"', '"/v1/designs/fetch"', 'path === "/v1/tv/home"']),
    ("cloud/schema.sql", ["CREATE TABLE IF NOT EXISTS tvs"]),
    ("cloud/wrangler.toml", ['name = "couch-tv-cloud"']),
    ("cloud/test/api.test.mjs", []),
    ("docs/CLOUD.md", []),
    ("tests/test_app_browser.mjs", []),
    ("tests/test_tv_link_browser.mjs", []),
    ("tests/test_tv_apps_browser.mjs", []),
    ("tests/test_phone_remote_send_browser.mjs", []),
    ("tests/test_screen_shape_browser.mjs", []),
    # files the original project has too, with this fork's own checks in them
    ("tests/test_design_code.js", ["this fork: a design handed over by the phone on the home network"]),
    ("tests/test_phone_words.mjs", ["a translation is never translated again"]),
    ("tests/test_wording_leftovers.mjs", ["ownLink"]),
    ("tests/test_phone_send.mjs", ["the QR for the phone's pages is closed first"]),
]


def say(msg):
    print(f"sync: {msg}", file=sys.stderr, flush=True)


IDENTITY = None


def run_git(args, cwd=None):
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")


def identity():
    """The -c options that give git a committer when this computer has none: a merge wants one before
    it starts, and a workflow's checkout does not set one. A name and address of its own otherwise."""
    global IDENTITY
    if IDENTITY is None:
        has = all(run_git(["config", name]).stdout.strip() for name in ("user.name", "user.email"))
        IDENTITY = [] if has else ["-c", "user.name=couch-tv sync",
                                   "-c", "user.email=couch-tv-sync@users.noreply.github.com"]
    return IDENTITY


def git(*args, check=True, cwd=None):
    r = run_git([*identity(), *args], cwd)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed ({r.returncode}): {(r.stderr or r.stdout).strip()[:400]}")
    return r


def out(**kw):
    for k, v in kw.items():
        print(f"{k}={v}")


def release_from_api(upstream, token=None):
    """The tag of the newest release of the original project (not a draft, not a pre-release), as
    GitHub's API says. Raises RuntimeError when it cannot be had."""
    req = urllib.request.Request(f"https://api.github.com/repos/{upstream}/releases/latest",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "couch-tv-fork-sync"})
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.load(r)
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise RuntimeError(f"could not ask GitHub for the newest release of {upstream}: {e}") from e
    tag = data.get("tag_name") if isinstance(data, dict) else None
    if not isinstance(tag, str) or not tag:
        raise RuntimeError(f"GitHub's answer for {upstream} has no tag_name")
    return tag


def newest_tag(url):
    """The highest release tag of the original project that git itself knows (v1.2.3: numbers and
    dots, so no pre-release). For when GitHub's API cannot be asked."""
    r = git(*NO_TOKEN, "ls-remote", "--tags", "--refs", url, check=False)
    if r.returncode != 0:
        raise RuntimeError(f"could not list the tags of {upstream_url(url)}: {(r.stderr or r.stdout).strip()[:300]}")
    tags = [line.split("refs/tags/", 1)[1] for line in r.stdout.splitlines() if "refs/tags/" in line]
    plain = [t for t in tags if re.fullmatch(r"v?[0-9]+(\.[0-9]+)+", t)]
    if not plain:
        raise RuntimeError(f"{upstream_url(url)} has no release tag")
    return max(plain, key=lambda t: [int(x) for x in t.removeprefix("v").split(".")])


def latest_release(upstream, url):
    """The newest release of the original project: GitHub's own answer when it can be had (with the
    workflow's token, then without it: a token made for this fork may not read another project),
    otherwise the highest release tag git knows."""
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    for use in ([token, None] if token else [None]):
        try:
            return release_from_api(upstream, use)
        except RuntimeError as e:
            say(str(e))
    return newest_tag(url)


def fetch(url, ref):
    """Fetches a tag, a branch or a commit of the original project; answers its commit."""
    tag = git(*NO_TOKEN, "fetch", "--quiet", "--no-tags", url, f"+refs/tags/{ref}:refs/tags/{ref}", check=False)
    if tag.returncode == 0:
        return git("rev-parse", "--verify", "--quiet", f"refs/tags/{ref}^{{commit}}").stdout.strip()
    branch = git(*NO_TOKEN, "fetch", "--quiet", "--no-tags", url, f"+refs/heads/{ref}:refs/remotes/upstream-sync/{ref}", check=False)
    if branch.returncode == 0:
        return git("rev-parse", "--verify", f"refs/remotes/upstream-sync/{ref}").stdout.strip()
    if SHA.match(ref):
        sha = git(*NO_TOKEN, "fetch", "--quiet", "--no-tags", url, ref, check=False)
        if sha.returncode == 0:
            return git("rev-parse", "--verify", "FETCH_HEAD^{commit}").stdout.strip()
    raise RuntimeError(f"{upstream_url(url)} has no tag, branch or commit called {ref}")


def upstream_url(url):
    return url[:-4] if url.endswith(".git") else url


def version_lines(text):
    """{"Code": "versionCode = 49", "Name": 'versionName = "0.13.33"'}: the plain version lines."""
    found = {}
    for line in text.split("\n"):
        m = VERSION_LINE.match(line)
        if m:
            found[m.group(2)] = line.strip()
    return found


def resolve_gradle(text):
    """The merged build.gradle.kts for a text with conflict markers, or None when a conflict is more
    than the version. In a conflict block the original's versionCode / versionName lines win and
    this fork's other lines stay; a block with anything else in the original's part is not settled."""
    lines = text.split("\n")
    merged, i = [], 0
    while i < len(lines):
        if not lines[i].startswith("<<<<<<< "):
            merged.append(lines[i])
            i += 1
            continue
        j = i + 1
        ours = []
        while j < len(lines) and lines[j] != "=======":
            ours.append(lines[j])
            j += 1
        if j >= len(lines):
            return None
        j += 1
        theirs = []
        while j < len(lines) and not lines[j].startswith(">>>>>>> "):
            theirs.append(lines[j])
            j += 1
        if j >= len(lines):
            return None
        i = j + 1
        want = {}
        for line in theirs:
            m = VERSION_LINE.match(line)
            if not line.strip():
                continue
            if not m:
                return None
            want[m.group(2)] = line
        if not want:
            return None
        got = set()
        for line in ours:
            m = VERSION_LINE.match(line)
            if m and m.group(2) in want:
                if m.group(2) in got:
                    return None
                got.add(m.group(2))
                merged.append(want[m.group(2)])
            else:
                merged.append(line)
        if got != set(want):
            return None
    return "\n".join(merged)


def merging():
    """True while a merge is in progress (a merge that git did not finish, or this script's own)."""
    return git("rev-parse", "-q", "--verify", "MERGE_HEAD", check=False).returncode == 0


def unmerged():
    return [f for f in git("diff", "--name-only", "--diff-filter=U").stdout.splitlines() if f.strip()]


def keep_own_workflows():
    """Takes the original's changes under .github/workflows out of the merge: every file there that
    HEAD has stays as HEAD has it, a file the original added goes. Answers the paths left out."""
    left_out = set()
    for line in git("-c", "diff.renames=false", "diff", "--cached", "--name-status", "HEAD", "--", WORKFLOWS).stdout.splitlines():
        status, _, path = line.partition("\t")
        if not path or path in left_out:
            continue
        left_out.add(path)
        if status == "A" or git("cat-file", "-e", f"HEAD:{path}", check=False).returncode != 0:
            git("rm", "-q", "-f", "--", path)          # the original added it: it goes
        else:
            git("checkout", "HEAD", "--", path)        # this fork's own file, changed or removed by the original: it stays
    return sorted(left_out)


def settle_conflicts(commit):
    """Settles the version conflict in build.gradle.kts. Answers the files still unmerged."""
    left = unmerged()
    if GRADLE not in left:
        return left
    path = ROOT / GRADLE
    merged = resolve_gradle(path.read_text(encoding="utf-8"))
    theirs = git("show", f"{commit}:{GRADLE}").stdout
    if merged is None or version_lines(merged) != version_lines(theirs):
        return left
    path.write_text(merged, encoding="utf-8")
    git("add", GRADLE)
    return unmerged()


def missing_pieces(root=None):
    """What of this fork's own is not in the tree at root (the repository this runs in by default):
    "file: what" for each."""
    gone = []
    for rel, markers in KEEP:
        path = Path(root or ROOT) / rel
        if not path.is_file():
            gone.append(f"{rel}: the file is gone")
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        gone += [f"{rel}: {m}" for m in markers if m not in text]
    return gone


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--upstream", default=UPSTREAM, help="the original project, OWNER/NAME (default %(default)s)")
    ap.add_argument("--ref", default="", help="a tag, a branch or a commit of the original project "
                                              "(default: its newest release)")
    ap.add_argument("--url", default="", help="where to fetch it from (default: https://github.com/OWNER/NAME.git)")
    a = ap.parse_args()
    url = a.url or f"https://github.com/{a.upstream}.git"

    try:
        global ROOT
        if git("rev-parse", "--is-inside-work-tree", check=False).stdout.strip() != "true":
            sys.exit("sync: this is not a git repository")
        ROOT = Path(git("rev-parse", "--show-toplevel").stdout.strip())
        if git("rev-parse", "--is-shallow-repository").stdout.strip() == "true":
            sys.exit("sync: this is a shallow clone, which cannot merge: run git fetch --unshallow first")
        if merging():
            sys.exit("sync: a merge is already in progress; finish or undo it first (git merge --abort)")
        if git("status", "--porcelain").stdout.strip():
            sys.exit("sync: the working tree has changes; commit or stash them first")

        ref = a.ref.strip() or latest_release(a.upstream, url)
        say(f"fetching {a.upstream} {ref}")
        commit = fetch(url, ref)
        if git("merge-base", "--is-ancestor", commit, "HEAD", check=False).returncode == 0:
            say(f"this branch already has {a.upstream} {ref} ({commit[:10]})")
            out(status="up-to-date", upstream=a.upstream, ref=ref)
            return 0

        say(f"merging {commit[:10]} into {git('rev-parse', '--abbrev-ref', 'HEAD').stdout.strip()}")
        r = git("merge", "--no-commit", "--no-ff", commit, check=False)
        if r.returncode not in (0, 1):
            raise RuntimeError(f"git merge failed ({r.returncode}): {(r.stderr or r.stdout).strip()[:400]}")
        if not merging():
            say("git says there is nothing to merge")
            out(status="up-to-date", upstream=a.upstream, ref=ref)
            return 0

        left_out = keep_own_workflows()
        if left_out:
            say("the original changed " + ", ".join(left_out) + ": left out, this fork's own workflow files stay")

        left = settle_conflicts(commit)
        if left:
            git("merge", "--abort")
            say("a person has to merge " + ", ".join(left))
            out(status="conflict", upstream=a.upstream, ref=ref)
            for f in left:
                out(conflict=f)
            return 3

        gone = missing_pieces()
        if gone:
            git("merge", "--abort")
            say("the merge took away something of this fork's: " + "; ".join(gone))
            out(status="missing", upstream=a.upstream, ref=ref)
            for g in gone:
                out(missing=g)
            return 4

        what = ref if not SHA.match(ref) else commit[:10]
        note = ("" if not left_out else "\n\nThe original's changes to " + ", ".join(left_out) + " are left out: "
                "a workflow may not push changes to workflow files, so this fork's own files there stay.")
        git("commit", "-m", f"Merge {a.upstream} {what} into {git('rev-parse', '--abbrev-ref', 'HEAD').stdout.strip()}",
            "-m", f"The original project's {what} ({upstream_url(url)}), merged by scripts/sync-upstream.py "
                  "(.github/workflows/upstream-sync.yml).\n\nThis fork's own parts stay: the touch control, updates "
                  "from this fork's releases, the app with its own Cloudflare server, and the version overrides in "
                  "build.gradle.kts." + note)
        head = git("rev-parse", "HEAD").stdout.strip()
        if git("rev-parse", "HEAD^2").stdout.strip() != commit:
            raise RuntimeError("the merge commit does not have the original project's commit as its second parent")
        version = version_lines((ROOT / GRADLE).read_text(encoding="utf-8")).get("Name", "")
        say(f"merged {a.upstream} {what} as {head[:10]}")
        out(status="merged", upstream=a.upstream, ref=ref, commit=head,
            version=re.sub(r'^versionName\s*=\s*"?([^"]*)"?$', r"\1", version), workflows=len(left_out))
        for path in left_out:
            out(workflow=path)
        return 0
    except RuntimeError as e:
        sys.exit(f"sync: {e}")


if __name__ == "__main__":
    sys.exit(main())
