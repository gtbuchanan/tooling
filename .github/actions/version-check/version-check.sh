#!/usr/bin/env bash
#
# Fails when a dependency the pull request adds or changes is one Renovate
# would update right away: it asks Renovate, under the repository's own
# config, what it would propose for the files the pull request changes.
#
# Renovate extracts the dependencies of those files at the base and looks up
# updates for them at the head, so a dependency the pull request left as it
# was isn't judged, and only manifests count as declaring anything. An update
# Renovate still holds back, such as one inside minimumReleaseAge, or one that
# only refreshes the lockfile within a declared range, doesn't fail the check.
set -euo pipefail

# HEAD^1 is the base only when HEAD is a pull_request event's merge commit,
# as in changeset-check.yml. HEAD^2 is empty on a single-parent HEAD, so the
# empty PR_HEAD_SHA has to fail too.
if [ -z "${PR_HEAD_SHA:-}" ] ||
  [ "$(git rev-parse --verify --quiet 'HEAD^2' || true)" != "$PR_HEAD_SHA" ]; then
  echo "::error::Version Check needs a pull_request merge-commit checkout (PR head: ${PR_HEAD_SHA:-none})"
  exit 1
fi

include=$(git diff --name-only 'HEAD^1' HEAD | jq -Rnc '[inputs]')
if [ "$include" = '[]' ]; then
  echo 'No files changed.'
  exit 0
fi

# The caller's own mise pin, the Renovate that validates its config, so a
# Renovate update bumps the one that judges its pull requests too. The action
# resolves it once in the workspace, since mise can't in the base's worktree,
# which sits outside its trusted paths and may pin another version.
renovate=${RENOVATE_BIN:-renovate}
if ! command -v "$renovate" >/dev/null; then
  echo '::error::Version Check runs Renovate from mise: add npm:renovate to the tools in mise.toml'
  exit 1
fi

# Runs Renovate's local platform in directory $1 at dry-run level $2 and keeps
# the record whose message is $3 in file $4. Renovate logs that record even for
# files declaring nothing, so a missing one means the run went wrong, as does
# any record at error level or above.
renovate_record() {
  local log
  log=$(
    cd "$1"
    RENOVATE_DRY_RUN=$2 RENOVATE_INCLUDE_PATHS=$include RENOVATE_PLATFORM=local \
      LOG_FORMAT=json LOG_LEVEL=debug "$renovate"
  )
  local errors
  errors=$(jq -Rr 'fromjson? | select(.level >= 50) | .msg' <<<"$log")
  if [ -n "$errors" ]; then
    while IFS= read -r error; do
      echo "::error::Renovate: $error"
    done <<<"$errors"
    exit 1
  fi
  jq -Rc --arg msg "$3" 'fromjson? | select(.msg == $msg)' <<<"$log" >"$4"
  if [ ! -s "$4" ]; then
    echo "::error::Renovate logged no '$3' record"
    exit 1
  fi
}

work=$(mktemp -d)
cleanup() {
  git worktree remove --force "$work/base" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

renovate_record . lookup 'packageFiles with updates' "$work/head.json"
# Most pull requests change no manifest, and then the base has nothing to
# compare against.
if [ "$(jq '[.config | .[][].deps[]] | length' "$work/head.json")" -eq 0 ]; then
  echo 'The changed files declare no dependencies.'
  exit 0
fi

git worktree add --detach --quiet "$work/base" 'HEAD^1'
renovate_record "$work/base" extract 'Extracted dependencies' "$work/base.json"

# One line per dependency the pull request added or changed:
# <status> <manager> <file> <name> <current value> <detail>.
report=$(jq -rn --slurpfile base "$work/base.json" --slurpfile head "$work/head.json" '
  def deps(files): files // {} | to_entries[] | .key as $manager
    | .value[] | .packageFile as $file | .deps[]
    | {manager: $manager, file: $file, dep: .};
  def key: [.manager, .file, .dep.depName, .dep.depType // ""] | tostring;
  # A file can list one dependency more than once, as two jobs pinning one
  # action can, so a key holds every value the base gives it.
  (reduce deps($base[0].packageFiles) as $d ({};
    .[$d | key] += [$d.dep.currentValue])) as $before
  | deps($head[0].config)
  | .dep.currentValue as $value
  | select(any(($before[key] // [])[]; . == $value) | not)
  | .dep as $dep
  | [($dep.updates // [])[]
      | select(.pendingChecks != true and .isLockfileUpdate != true
          and .dependencyDashboardApproval != true
          and .newValue != null and .newValue != $dep.currentValue)
      | .newValue][0] as $update
  | [if $dep.skipReason then "skipped" elif $update then "stale" else "ok" end,
     .manager, .file, $dep.depName, ($dep.currentValue // ""),
     ($dep.skipReason // $update // "")]
  | @tsv
')

stale=0
while IFS=$'\t' read -r status manager file name current detail; do
  case $status in
  stale)
    echo "::error title=Stale dependency::$manager:$name in $file is $current, and Renovate would update it to $detail"
    stale=$((stale + 1))
    ;;
  skipped) echo "::warning::Renovate skipped $manager:$name in $file: $detail" ;;
  ok) echo "OK  $manager:$name@$current in $file" ;;
  esac
done <<<"$report"

if [ "$stale" -gt 0 ]; then
  echo "::error::$stale added or changed dependencies are ones Renovate would update."
  exit 1
fi
