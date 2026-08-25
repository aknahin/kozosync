#!/usr/bin/env bash
# Bump the patch version and open a new CHANGELOG section for it.
#   ./bump.sh            -> 0.1.2 becomes 0.1.3
#   ./bump.sh 0.2.0      -> set explicitly
set -euo pipefail
cd "$(dirname "$0")"

CURRENT=$(python3 -c 'import json;print(json.load(open("manifest.json"))["version"])')

if [ $# -ge 1 ]; then
  NEXT="$1"
else
  NEXT=$(python3 -c "
major, minor, patch = '$CURRENT'.split('.')
print(f'{major}.{minor}.{int(patch) + 1}')
")
fi

python3 - "$NEXT" <<'PY'
import json, sys
version = sys.argv[1]
manifest = json.load(open("manifest.json"))
manifest["version"] = version
open("manifest.json", "w").write(json.dumps(manifest, indent=2) + "\n")
PY

DATE=$(date +%Y-%m-%d)
python3 - "$NEXT" "$DATE" <<'PY'
import sys
version, date = sys.argv[1], sys.argv[2]
text = open("CHANGELOG.md").read()
marker = "---\n\n## "
entry = f"---\n\n## {version} — {date}\n\n### Fixed\n\n- \n\n"
open("CHANGELOG.md", "w").write(text.replace(marker, entry + marker, 1))
PY

echo "$CURRENT -> $NEXT"
echo "Describe the change under the new heading in CHANGELOG.md, then run ./build.sh"
