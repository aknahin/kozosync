#!/usr/bin/env bash
# Package the plugin as an installable .xpi, stamped with the manifest version.
set -euo pipefail
cd "$(dirname "$0")"

VERSION=$(python3 -c 'import json;print(json.load(open("manifest.json"))["version"])')

# The version in the manifest and the newest CHANGELOG heading must agree, or a
# release ships claiming to be something it is not.
LATEST=$(grep -m1 '^## ' CHANGELOG.md | sed -E 's/^## ([0-9]+\.[0-9]+\.[0-9]+).*/\1/')
if [ "$VERSION" != "$LATEST" ]; then
  echo "version mismatch: manifest.json says $VERSION, CHANGELOG.md says $LATEST" >&2
  exit 1
fi

mkdir -p dist
OUT="dist/kozosync-${VERSION}.xpi"
rm -f "$OUT"

zip -q -r -FS "$OUT" \
  manifest.json bootstrap.js prefs.js preferences.xhtml preferences.js \
  src icons \
  -x '*.DS_Store'

# Stable filename, so release links and local installs do not chase the version.
cp "$OUT" "dist/kozosync.xpi"

# Zotero polls updates.json (see update_url in the manifest) to offer auto-updates.
# It must name the version being released, or installed copies never see it.
python3 - "$VERSION" > updates.json <<'PY'
import json, sys
version = sys.argv[1]
repo = "https://github.com/aknahin/kozosync"
print(json.dumps({
    "addons": {
        "kozosync@aknahin": {
            "updates": [{
                "version": version,
                "update_link": f"{repo}/releases/download/v{version}/kozosync-{version}.xpi",
                "applications": {"zotero": {"strict_min_version": "7.0"}},
            }]
        }
    }
}, indent=2))
PY

echo "built $OUT ($(du -h "$OUT" | cut -f1))"
