#!/usr/bin/env bash
# Explicitly run in WSL as your own user; never use sudo.
set -euo pipefail
src="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
config="$HOME/.gemini/config"
plugins="$config/plugins"
backup_dir="$config/neon-engineering-backups"
dest="$plugins/neon-engineering"
if ! command -v node >/dev/null; then echo 'Node.js 20+ required in WSL.' >&2; exit 1; fi
if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)'; then echo 'Node.js 20+ required.' >&2; exit 1; fi
if [[ ! -f "$src/plugin.json" ]]; then echo "Missing plugin manifest." >&2; exit 1; fi
if [[ -d "$dest" && "$src" == "$(cd "$dest" && pwd -P)" ]]; then echo "Run this installer from the newly extracted archive, outside the installed plugin folder."; exit 1; fi
# Corpus acquisition is explicit. Never execute files from the upstream repository.
# The same checksum-pinned snapshot is used on every machine.
case "${1:-}" in
  --fetch-corpus|--corpus|"") ;;
  *) echo 'Usage: bash install-wsl.sh [--fetch-corpus | --corpus /path/to/checkout]' >&2; exit 2 ;;
esac
if [[ "${1:-}" == '--corpus' && ( "$#" != 2 || ! -d "$2" ) ]] || [[ "${1:-}" != '--corpus' && "$#" -gt 1 ]]; then
  echo 'Invalid corpus arguments.' >&2; exit 2
fi
test_cache="$(mktemp -d)"
trap 'rm -rf -- "$test_cache"' EXIT
NEON_NATIVE_SELECTION=0 NEON_TEST_CORPUS="" NEON_KNOWLEDGE_DIR="$test_cache/absent" NEON_PROFILE=deep NEON_PROMPT_MODE=compact node --test --test-concurrency=1 "$src"/tests/*.test.mjs
if [[ "${1:-}" == '--fetch-corpus' || "${1:-}" == '--corpus' ]]; then
  if node "$src/scripts/knowledge.mjs" --verify >/dev/null 2>&1; then
    echo 'Existing pinned knowledge corpus verified.'
  elif [[ "${1:-}" == '--corpus' ]]; then
    node "$src/scripts/knowledge.mjs" --import "$2"
  else
    command -v git >/dev/null || { echo 'Git is required for --fetch-corpus. Or use --corpus with a local checkout.' >&2; exit 1; }
    snapshot="$test_cache/snapshot"
    # Read the pin from our bundled catalog, not from remote text.
    pin="$(node -e 'console.log(require(process.argv[1]).report.commit)' "$src/catalog/index.json")"
    [[ "$pin" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid corpus pin.' >&2; exit 1; }
    git init -q "$snapshot"
    git -C "$snapshot" -c core.hooksPath=/dev/null fetch --depth 1 https://github.com/Piebald-AI/claude-code-system-prompts.git "$pin"
    git -C "$snapshot" -c core.hooksPath=/dev/null checkout --detach -q FETCH_HEAD
    [[ "$(git -C "$snapshot" rev-parse HEAD)" == "$pin" ]] || { echo 'Corpus revision mismatch.' >&2; exit 1; }
    node "$src/scripts/knowledge.mjs" --import "$snapshot"
  fi
  node "$src/scripts/knowledge.mjs" --verify
else
  if ! node "$src/scripts/knowledge.mjs" --status >/dev/null 2>&1; then
    echo 'Knowledge corpus not installed. Run with --fetch-corpus, or --corpus /path/to/pinned/checkout, to enable full-text retrieval.' >&2
  fi
fi

mkdir -p "$plugins" "$backup_dir"
if [[ -L "$dest" ]]; then echo "Refusing to replace a symlink; inspect it first: $dest" >&2; exit 1; fi
stage="$(mktemp -d "$config/.neon-stage.XXXXXXXX")"
trap 'rm -rf -- "$stage" "$test_cache"' EXIT
cp -a "$src/." "$stage/"
# Files extracted on a Windows mount can appear world-writable under WSL.
chmod -R go-w "$stage"
# Generate the verified, complete always-on source pages locally only.
# Do not install an unverified partial baseline if the corpus is missing.
if node "$src/scripts/full-prompt.mjs" --baseline > "$test_cache/native-baseline.md"; then
  cp "$test_cache/native-baseline.md" "$stage/rules/neon-full-baseline.md"
  echo 'Verified full baseline generated (always_on).'
else
  echo 'Full baseline unavailable; no unverified source was injected.' >&2
fi
backup=""
if [[ -e "$dest" ]]; then
  backup="$(mktemp -d "$backup_dir/previous.XXXXXXXX")"
  rmdir "$backup"
  mv -- "$dest" "$backup"
fi
if ! mv -- "$stage" "$dest"; then
  if [[ -n "$backup" && ! -e "$dest" ]]; then mv -- "$backup" "$dest"; fi
  echo "Installation failed; previous plugin retained if possible." >&2
  exit 1
fi
echo "Installed: $dest"
if [[ -n "$backup" ]]; then echo "Previous copy: $backup"; fi
echo 'Open Plugins > Installed in Antigravity App, check version 0.20.0 (guided.3-native.2), start a new local conversation.'
