#!/usr/bin/env bash
# Builds what GitHub Pages serves: the site, the app, and the TV's own home page for the designer's
# live preview (a trimmed copy of tv-home/web).
#
#   scripts/build-site.sh [outdir] [api-url]
#
# outdir   where to put the result (default: _site in the repository)
# api-url  the address of the Cloudflare Worker (default: the CLOUD_URL environment variable, else the
#          address saved in site/server.json by the Cloud workflow)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/_site}"
API="${2:-${CLOUD_URL:-}}"

if [ -z "$API" ] && [ -f "$ROOT/site/server.json" ]; then
  API="$(sed -n 's/.*"api"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$ROOT/site/server.json" | head -1)"
fi
# The address goes into the page's script and into server.json as it is, so only these shapes are taken:
# a real server is plain https with no path; a test server on this computer (tests/test_app_browser.mjs)
# may be plain http and carry a path. No quotes, backslashes or spaces can get in either way.
if [ -n "$API" ] && ! printf '%s' "$API" | grep -qE '^(https://[a-z0-9.-]+(:[0-9]{1,5})?|http://127\.0\.0\.1(:[0-9]{1,5})?(/[A-Za-z0-9._/-]*)?)$'; then
  echo "Not a server address I can use: $API" >&2
  exit 1
fi

rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$ROOT/site/." "$OUT/"

# The designer's preview is the TV's real home page, drawn in a frame next to the app. It needs the
# same origin as the app, so a copy goes into the site. The @2x backgrounds (about 16 MB) are left
# out: the preview is drawn at 1920 x 1080, where the 1x pictures are used.
rm -rf "$OUT/tv-home"
mkdir -p "$OUT/tv-home"
cp -R "$ROOT/tv-home/web" "$OUT/tv-home/web"
find "$OUT/tv-home/web/backgrounds" -name '*@2x.*' -delete

# the page asks for config.js (the launcher writes it for a TV) and for the app logos the preview's
# example apps show (remote/src/app-logos); with neither it would log a missing file for each
printf 'window.COUCH_CONFIG = {};\n' > "$OUT/tv-home/web/config.js"
mkdir -p "$OUT/remote/src"
cp -R "$ROOT/remote/src/app-logos" "$OUT/remote/src/app-logos"

# The app's server address. Without it the app says the server is not connected.
mkdir -p "$OUT/app"
printf 'window.COUCH_CLOUD = { api: "%s" };\n' "$API" > "$OUT/app/config.js"

# The same address for the TV app, which looks it up here when it starts (AccountLink.kt). The TV
# never has to be rebuilt for a new server.
printf '{\n  "api": "%s"\n}\n' "$API" > "$OUT/server.json"

echo "Built $OUT ($(du -sh "$OUT" | cut -f1)); server: ${API:-not set}"
