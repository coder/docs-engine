#!/usr/bin/env bash
# content-ids.sh <repository URL> <out.json> <sha>...: a JSON map from each sha to its docs/ content id.
set -euo pipefail

content_id() {
  local repo="$1" sha="$2"
  # An unfetched sha is left out of the map, so isBehind falls back to comparing shas.
  git -C "$repo" cat-file -e "${sha}^{commit}" 2>/dev/null || return 1
  if git -C "$repo" cat-file -e "${sha}:docs" 2>/dev/null; then
    # Only a top-level docs/.style/ is excluded, as upstream's push filter does.
    git -C "$repo" ls-tree -r "${sha}:docs" | awk -F'\t' '$2 !~ /^\.style\//' | sha256sum | cut -d' ' -f1
  else
    echo none
  fi
}

url="$1" out="$2"
shift 2
if [[ $# -eq 0 ]]; then
  echo '{}' > "$out"
  exit 0
fi
repo=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/content-repo.XXXXXX")
git init -q "$repo"
git -C "$repo" remote add origin "$url"
# One sha going unreachable (a force-pushed branch) must not take the others down.
for sha in "$@"; do
  git -C "$repo" fetch -q --filter=blob:none --depth=1 origin "$sha" || echo "unfetchable $sha" >&2
done
: > "$out.txt"
for sha in "$@"; do
  if id=$(content_id "$repo" "$sha"); then echo "$sha $id" >> "$out.txt"; fi
done
node -e '
  const fs = require("node:fs");
  const map = {};
  for (const line of fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean)) {
    const [sha, id] = line.split(" ");
    map[sha] = id;
  }
  fs.writeFileSync(process.argv[2], JSON.stringify(map));
' "$out.txt" "$out"
