#!/usr/bin/env bash
# Starts the release workflow of each plugin named on the command line, one
# version past the newest release that plugin published (vX.Y.Z -> vX.Y.Z+1;
# v0.0.1 when it has none), on every platform its workflow offers.
#
#   GH_TOKEN=<token> scripts/release-plugins.sh [--prerelease] [--dry-run] logs harness ...
#
# The token needs Actions (write) and Contents (read) on the plugin
# repositories: the workflow's own GITHUB_TOKEN reaches only this repository.
# Each plugin's own workflow builds, publishes the GitHub release and, unless
# it is a prerelease, the license server entry; this script only starts it.
set -euo pipefail

owner="${PLUGINS_OWNER:-pieceofmindcloud}"
prerelease=false
dry_run=false
plugins=()
for arg in "$@"; do
  case "$arg" in
    --prerelease) prerelease=true ;;
    --dry-run) dry_run=true ;;
    -*) echo "unknown option $arg" >&2; exit 2 ;;
    *) plugins+=("$arg") ;;
  esac
done
[[ ${#plugins[@]} -gt 0 ]] || { echo "no plugin selected" >&2; exit 2; }

# The next patch version after the newest release, drafts left out.
next_version() {
  local repo=$1 latest
  latest=$(gh release list -R "$repo" --exclude-drafts -L 50 --json tagName -q '.[].tagName' \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n1 || true)
  if [[ -z "$latest" ]]; then echo v0.0.1; return; fi
  local major minor patch
  IFS=. read -r major minor patch <<<"${latest#v}"
  echo "v${major}.${minor}.$((patch + 1))"
}

# The release workflow of the repository and the inputs it declares.
workflow_of() {
  local repo=$1 path
  for path in .github/workflows/publish-release.yml .github/workflows/release.yml; do
    if gh api "repos/$repo/contents/$path" >/dev/null 2>&1; then echo "$path"; return; fi
  done
  return 1
}
# `on:` reads as the boolean true in YAML 1.1, hence both keys.
dispatch_inputs() {
  gh api "repos/$1/contents/$2" -q .content | base64 -d | python3 -c '
import sys, yaml
doc = yaml.safe_load(sys.stdin)
on = doc.get("on", doc.get(True, {})) or {}
inputs = ((on.get("workflow_dispatch") or {}).get("inputs") or {})
for name, spec in inputs.items():
    print(name, (spec or {}).get("description", "").replace("\n", " "), sep="\t")'
}

summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "| Plugin | Version | Workflow | Result |" >>"$summary"
echo "|---|---|---|---|" >>"$summary"
failed=0
for plugin in "${plugins[@]}"; do
  repo="$owner/pom-plugin-$plugin"
  if ! workflow=$(workflow_of "$repo"); then
    echo "::error::$repo has no release workflow"; echo "| $plugin | - | - | no release workflow |" >>"$summary"; failed=1; continue
  fi
  version=$(next_version "$repo")
  declared=$(dispatch_inputs "$repo" "$workflow")
  mapfile -t inputs < <(cut -f1 <<<"$declared")
  args=()
  has() { printf '%s\n' "${inputs[@]}" | grep -qx "$1"; }
  for os in linux macos windows; do
    if has "$os"; then args+=(-f "$os=true"); fi
    if has "version_$os"; then args+=(-f "version_$os=$version"); fi
  done
  if has version; then
    # A workflow that asks the version "without the v" gets the bare number.
    if grep -P '^version\t' <<<"$declared" | grep -qi 'without the v'; then args+=(-f "version=${version#v}"); else args+=(-f "version=$version"); fi
  fi
  if has prerelease; then args+=(-f "prerelease=$prerelease"); fi
  echo "$repo: $version via $workflow ${args[*]}"
  if $dry_run; then echo "| $plugin | $version | \`$workflow\` | dry run |" >>"$summary"; continue; fi
  if gh workflow run "$(basename "$workflow")" -R "$repo" "${args[@]}"; then
    echo "| $plugin | $version | \`$workflow\` | started - [runs](https://github.com/$repo/actions/workflows/$(basename "$workflow")) |" >>"$summary"
  else
    echo "::error::$repo: the release workflow did not start"; echo "| $plugin | $version | \`$workflow\` | did not start |" >>"$summary"; failed=1
  fi
done
exit $failed
