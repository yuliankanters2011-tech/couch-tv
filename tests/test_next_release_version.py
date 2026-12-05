"""scripts/next-release-version.py: the version of a fork's next couch-tv-home.apk release.

The launcher on a TV only offers a release whose tag is newer than its own version name
(ReleaseChannel.kt) and only installs an APK with a higher versionCode (Updater.kt), so the rules
here decide whether a tablet ever sees an update. The comparisons are the app's own.

Run: python3 tests/test_next_release_version.py"""
import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location("next_release_version", ROOT / "scripts/next-release-version.py")
nrv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nrv)


def run(*args):
    return subprocess.run([sys.executable, str(ROOT / "scripts/next-release-version.py"), *args],
                          capture_output=True, text=True)


class Compare(unittest.TestCase):
    """The app's rule, ReleaseChannel.compare."""

    def test_numbers_compare_as_numbers(self):
        self.assertGreater(nrv.compare("0.13.25", "0.13.24"), 0)
        self.assertGreater(nrv.compare("0.10", "0.9"), 0)
        self.assertGreater(nrv.compare("0.13.24.1", "0.13.24"), 0)
        self.assertEqual(nrv.compare("v0.13.24", "0.13.24"), 0)

    def test_a_test_build_comes_before_its_version(self):
        self.assertLess(nrv.compare("0.13-beta.1", "0.13"), 0)
        self.assertLess(nrv.compare("0.13.24-tablet.1", "0.13.24.1"), 0)
        self.assertGreater(nrv.compare("0.13.24.1", "0.13.24-tablet.1"), 0)
        self.assertGreater(nrv.compare("0.13.24.2", "0.13.24.1"), 0)

    def test_the_app_never_takes_a_tag_with_a_dash(self):
        self.assertTrue(nrv.plain("v0.13.24.1"))
        self.assertFalse(nrv.plain("v0.13.24-tablet.1"))
        self.assertFalse(nrv.plain("v0.13-beta.1"))


class NextVersion(unittest.TestCase):
    """The script's answers. Every case has its own build.gradle.kts, so these do not change when
    the version in the repository's own file goes up with a merge from the original project."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.tags = Path(self.dir.name) / "tags.txt"
        self.gradle = Path(self.dir.name) / "build.gradle.kts"

    def out(self, tags, *args, base=("0.13.24", 40)):
        """The script with these releases out, and build.gradle.kts at base (versionName, versionCode)."""
        self.tags.write_text("".join(t + "\n" for t in tags))
        self.gradle.write_text(f'android {{\n    defaultConfig {{\n        versionCode = {base[1]}\n'
                               f'        versionName = "{base[0]}"\n    }}\n}}\n')
        return run("--tags", str(self.tags), "--gradle", str(self.gradle), *args)

    def test_first_release_after_a_test_tag(self):
        # the fork has v0.13.24-tablet.1 (a test build, versionCode 40): the next is 0.13.24.1, code 41
        self.assertEqual(nrv.next_version(["v0.13.24-tablet.1"], "0.13.24"), "0.13.24.1")
        r = self.out(["v0.13.24-tablet.1"], "--previous-tag", "v0.13.24-tablet.1", "--previous-code", "40")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["version=0.13.24.1", "code=41"])

    def test_every_release_goes_up_by_one(self):
        self.assertEqual(nrv.next_version(["v0.13.24.1", "v0.13.24-tablet.1"], "0.13.24"), "0.13.24.2")
        self.assertEqual(nrv.next_version(["v0.13.24.9", "v0.13.24.2"], "0.13.24"), "0.13.24.10")
        r = self.out(["v0.13.24.1", "v0.13.24-tablet.1"], "--previous-tag", "v0.13.24.1", "--previous-code", "41")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["version=0.13.24.2", "code=42"])

    def test_after_a_merge_from_the_original_project(self):
        # the original is at 0.13.33 (versionCode 49) and this fork has 0.13.24.2 (versionCode 42) out:
        # the next is named after the original's version, and its versionCode follows this fork's own
        self.assertEqual(nrv.next_version(["v0.13.24.1", "v0.13.24.2"], "0.13.33"), "0.13.33.1")
        r = self.out(["v0.13.24.1", "v0.13.24.2"], "--previous-tag", "v0.13.24.2", "--previous-code", "42",
                     base=("0.13.33", 49))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["version=0.13.33.1", "code=43"])
        # and the next release of the original starts a new line of this fork's own
        r = self.out(["v0.13.24.1", "v0.13.24.2", "v0.13.33.1"], "--previous-tag", "v0.13.33.1", "--previous-code", "43",
                     base=("0.13.34", 50))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["version=0.13.34.1", "code=44"])

    def test_no_release_yet(self):
        r = self.out([])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.split(), ["version=0.13.24.1", "code=41"])
        r = self.out([], base=("0.13.33", 49))
        self.assertEqual(r.stdout.split(), ["version=0.13.33.1", "code=50"])

    def test_wanted_must_be_newer_and_plain(self):
        ok = self.out(["v0.13.24.2", "v0.13.24-tablet.1"], "--previous-code", "42", "--wanted", "0.14")
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertEqual(ok.stdout.split(), ["version=0.14", "code=43"])
        for bad, why in (("0.13.24.2", "not newer"), ("0.13", "not newer"),
                         ("0.13.24-tablet.2", "numbers separated by dots"),
                         ("0.13.24-beta.1", "numbers separated by dots"), ("0.13.x", "numbers separated by dots")):
            r = self.out(["v0.13.24.2", "v0.13.24-tablet.1"], "--wanted", bad)
            self.assertEqual(r.returncode, 1, bad)
            self.assertIn(why, r.stderr)

    def test_auto_never_publishes_an_older_version(self):
        r = self.out(["v0.14-beta.1", "v0.13.24.2"])
        self.assertEqual(r.returncode, 1)
        self.assertIn("not newer than the release v0.14-beta.1", r.stderr)

    def test_previous_code_must_be_a_number(self):
        r = self.out(["v0.13.24.1"], "--previous-tag", "v0.13.24.1", "--previous-code", "")
        self.assertEqual(r.returncode, 1)

    def test_the_repositorys_own_build_file_has_a_version(self):
        code, name = nrv.gradle_version(ROOT / "tv-home/android/app/build.gradle.kts")
        self.assertGreater(code, 0)
        self.assertRegex(name, r"^[0-9]+(\.[0-9]+)+$")


if __name__ == "__main__":
    unittest.main()
