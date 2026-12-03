#!/usr/bin/env python3
"""Works out the version of a fork's next couch-tv-home.apk release (.github/workflows/release.yml).

Prints two lines, "version=<name>" and "code=<versionCode>", and exits 1 with the reason when there
is none to publish.

Why it is not simply the next number: the launcher on a TV only offers a release whose tag is newer
than its own version name (ReleaseChannel.kt), and only installs an APK whose versionCode is higher
than its own (Updater.kt). So every release of a fork needs both, and the next one has to be newer
than every release that is already out.

  --tags FILE          the tags of the releases that are out, one a line (a v in front is fine)
  --previous-tag TAG   the newest release that carries couch-tv-home.apk
  --previous-code N    its versionCode: the next one is one higher
  --wanted X           publish exactly this version (numbers and dots) instead of the next one
  --gradle FILE        tv-home/android/app/build.gradle.kts, where the version of a plain build is

Without --wanted: the highest plain version that is out (a tag with a dash in it is a test build and
never counts) is raised by one in its last number; when none is newer than the version in
build.gradle.kts, that version gets ".1" (0.13.24 -> 0.13.24.1).

Versions compare the way the app compares them (ReleaseChannel.compare).
"""
import argparse
import re
import sys
from functools import cmp_to_key
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLAIN = re.compile(r"[0-9]+(\.[0-9]+)+")
NUMBER = re.compile(r"[+-]?[0-9]+")


def split(v):
    """"v0.13-beta.1+abc" -> ([0, 13], "beta.1")."""
    s = v.strip().removeprefix("v").split("+", 1)[0]
    core, _, pre = s.partition("-")
    return [int(d) if (d := re.match(r"[0-9]*", p).group(0)) else 0 for p in core.split(".")], pre


def compare(a, b):
    """The app's rule (ReleaseChannel.compare): 0.10 > 0.9, and 0.13-beta.1 comes before 0.13."""
    ca, pa = split(a)
    cb, pb = split(b)
    for i in range(max(len(ca), len(cb))):
        p = ca[i] if i < len(ca) else 0
        q = cb[i] if i < len(cb) else 0
        if p != q:
            return (p > q) - (p < q)
    # the same numbers: a version with no pre-release part is the newer one
    if not pa and not pb:
        return 0
    if not pa:
        return 1
    if not pb:
        return -1
    xa, xb = pa.split("."), pb.split(".")
    for i in range(max(len(xa), len(xb))):
        s = xa[i] if i < len(xa) else None
        t = xb[i] if i < len(xb) else None
        if s is None:
            return -1
        if t is None:
            return 1
        n = int(s) if NUMBER.fullmatch(s) else None
        m = int(t) if NUMBER.fullmatch(t) else None
        if n is not None and m is not None:
            c = (n > m) - (n < m)
        elif n is not None:
            c = -1
        elif m is not None:
            c = 1
        else:
            c = (s > t) - (s < t)
        if c != 0:
            return c
    return 0


def plain(tag):
    """A tag the app on a TV takes: nothing after a dash (v0.13-beta.1 is a test build)."""
    return "-" not in tag.strip().removeprefix("v").split("+", 1)[0]


def next_version(tags, base):
    """The version after the highest plain one that is out, or base + ".1" when there is none newer."""
    out = [t for t in tags if plain(t)]
    newest = max(out, key=cmp_to_key(compare)) if out else None
    if newest is None or compare(newest, base) <= 0:
        return base + ".1"
    parts = newest.strip().removeprefix("v").split("+", 1)[0].split(".")
    parts[-1] = str(int(parts[-1]) + 1)
    return ".".join(parts)


def gradle_version(path):
    """(versionCode, versionName) as build.gradle.kts has them for a plain build."""
    src = path.read_text()
    code = re.search(r"^[ \t]*versionCode = ([0-9]+)", src, re.M)
    name = re.search(r"^[ \t]*versionName = \"([^\"]+)\"", src, re.M)
    if not code or not name:
        sys.exit(f"{path.name} has no versionCode / versionName line")
    return int(code.group(1)), name.group(1)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--tags", default="")
    ap.add_argument("--previous-tag", default="")
    ap.add_argument("--previous-code", default="")
    ap.add_argument("--wanted", default="")
    ap.add_argument("--gradle", default=str(ROOT / "tv-home/android/app/build.gradle.kts"))
    a = ap.parse_args()

    tags = [t.strip() for t in Path(a.tags).read_text().splitlines() if t.strip()] if a.tags else []
    base_code, base_name = gradle_version(Path(a.gradle))
    if a.previous_tag and not a.previous_code.isdigit():
        sys.exit(f"--previous-code must be the versionCode of {a.previous_tag}, a whole number")
    code = int(a.previous_code) + 1 if a.previous_code else base_code + 1

    wanted = a.wanted.strip().removeprefix("v")
    if wanted:
        if not PLAIN.fullmatch(wanted):
            sys.exit(f"the version must be numbers separated by dots, with no v and no dash: {a.wanted}")
        version = wanted
    else:
        version = next_version(tags, base_name)
    for t in tags:
        if compare(version, t) <= 0:
            sys.exit(f"{version} is not newer than the release {t} that is already out"
                     + ("" if wanted else ": give the version by hand with --wanted"))
    print(f"version={version}")
    print(f"code={code}")


if __name__ == "__main__":
    main()
