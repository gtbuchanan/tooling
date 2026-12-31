#!/usr/bin/env bats
#
# Tests for actions/version-check/version-check.sh, the Version Check job of
# dependency-review.yml.
#
# Each test builds a repository whose HEAD is a pull request's merge commit,
# as a pull_request checkout is, and serves the script canned Renovate output
# through a stub `renovate` on PATH. The stub answers extract from the
# dependencies a test lists for the base and lookup from the ones it lists for
# the head, adds any records a test writes to <mode>-extra, and records the
# include paths each run was given.

setup_file() {
  local stubs="$BATS_FILE_TMPDIR/stubs"
  mkdir -p "$stubs"
  cat >"$stubs/renovate" <<'STUB'
#!/usr/bin/env bash
mode=$RENOVATE_DRY_RUN
printf '%s\n' "$RENOVATE_INCLUDE_PATHS" >"$RESPONSES/include-$mode"
[ ! -f "$RESPONSES/fail-$mode" ] || exit 1
cat "$RESPONSES/$mode"
[ ! -f "$RESPONSES/$mode-extra" ] || cat "$RESPONSES/$mode-extra"
STUB
  chmod +x "$stubs/renovate"
  export PATH="$stubs:$PATH"
}

setup() {
  bats_load_library bats-support
  bats_load_library bats-assert
  SCRIPT="$BATS_TEST_DIRNAME/../../../actions/version-check/version-check.sh"
  export RESPONSES="$BATS_TEST_TMPDIR/responses"
  mkdir "$RESPONSES"
  BASE_DEPS=()
  HEAD_DEPS=()
}

# --- repository -------------------------------------------------------------

# Builds a repository at $REPO whose HEAD merges a pull request writing each
# <path> <content> pair, and exports PR_HEAD_SHA as the pull request's head.
pull_request() {
  REPO="$BATS_TEST_TMPDIR/repo"
  git init -q -b main "$REPO"
  git -C "$REPO" -c user.name=t -c user.email=t@t commit -q --allow-empty -m base
  git -C "$REPO" switch -q -c pr
  while [ $# -gt 0 ]; do
    mkdir -p "$(dirname "$REPO/$1")"
    printf '%s\n' "$2" >"$REPO/$1"
    shift 2
  done
  git -C "$REPO" add -A
  git -C "$REPO" -c user.name=t -c user.email=t@t commit -q --allow-empty -m pr
  PR_HEAD_SHA=$(git -C "$REPO" rev-parse HEAD)
  export PR_HEAD_SHA
  git -C "$REPO" switch -q main
  git -C "$REPO" -c user.name=t -c user.email=t@t merge -q --no-ff -m merge pr
}

# --- renovate output --------------------------------------------------------

# Lists a dependency extract finds at the base: <manager> <file> <name> <value>.
base_dep() {
  BASE_DEPS+=("$(printf '%s\t%s\t%s\t%s' "$@")")
}

# Lists a dependency lookup finds at the head: <manager> <file> <name> <value>
# <updates JSON> [<skip reason>].
head_dep() {
  HEAD_DEPS+=("$(printf '%s\t%s\t%s\t%s\t%s\t%s' "$1" "$2" "$3" "$4" "${5:-[]}" "${6:-}")")
}

# Prints a JSON array holding one update to <new value> of <update type>,
# plus any further JSON members given.
update() {
  printf '[{"updateType": "%s", "newValue": "%s"%s}]' "$1" "$2" "${3:+, $3}"
}

run_check() {
  printf '%s\n' "${BASE_DEPS[@]}" | jq -cRn '
    [inputs | select(. != "") | split("\t")
      | {m: .[0], f: .[1], dep: {depName: .[2], currentValue: .[3]}}]
    | {msg: "Extracted dependencies", packageFiles: (group_by(.m) | map({key: .[0].m,
        value: (group_by(.f) | map({packageFile: .[0].f, deps: map(.dep)}))}) | from_entries)}
  ' >"$RESPONSES/extract"
  printf '%s\n' "${HEAD_DEPS[@]}" | jq -cRn '
    [inputs | select(. != "") | split("\t")
      | {m: .[0], f: .[1], dep: ({depName: .[2], currentValue: .[3], updates: (.[4] | fromjson)}
          + (if .[5] == "" then {} else {skipReason: .[5]} end))}]
    | {msg: "packageFiles with updates", config: (group_by(.m) | map({key: .[0].m,
        value: (group_by(.f) | map({packageFile: .[0].f, deps: map(.dep)}))}) | from_entries)}
  ' >"$RESPONSES/lookup"
  [ -z "${LOOKUP_RECORD_MISSING:-}" ] || : >"$RESPONSES/lookup"
  cd "$REPO" || return
  run bash "$SCRIPT"
}

# --- context ----------------------------------------------------------------

@test "fails outside a pull request merge commit" {
  pull_request package.json '{}'
  unset PR_HEAD_SHA
  run_check
  assert_failure
  assert_output --partial 'pull_request merge-commit checkout'
}

@test "passes when the pull request changes no files" {
  pull_request
  run_check
  assert_success
  assert_line 'No files changed.'
}

@test "fails when Renovate fails" {
  pull_request package.json '{}'
  touch "$RESPONSES/fail-lookup"
  run_check
  assert_failure
}

@test "fails without renovate on PATH" {
  pull_request package.json '{}'
  cd "$REPO" || return
  PATH="$(dirname "$(command -v git)"):$(dirname "$(command -v jq)")" run "$BASH" "$SCRIPT"
  assert_failure
  assert_output --partial 'npm:renovate'
}

@test "fails when Renovate logs no lookup record" {
  pull_request package.json '{}'
  LOOKUP_RECORD_MISSING=1 run_check
  assert_failure
  assert_output --partial 'packageFiles with updates'
}

@test "fails when Renovate logs an error" {
  pull_request package.json '{}'
  echo '{"level": 50, "msg": "Repository has unknown error"}' >"$RESPONSES/lookup-extra"
  run_check
  assert_failure
  assert_output --partial 'Repository has unknown error'
}

@test "runs both Renovate passes with the binary RENOVATE_BIN names" {
  pull_request package.json '{}'
  base_dep npm package.json left-pad 0.9.0
  head_dep npm package.json left-pad 1.0.0
  mkdir "$BATS_TEST_TMPDIR/bin"
  mv "$BATS_FILE_TMPDIR/stubs/renovate" "$BATS_TEST_TMPDIR/bin/renovate"
  RENOVATE_BIN="$BATS_TEST_TMPDIR/bin/renovate" run_check
  mv "$BATS_TEST_TMPDIR/bin/renovate" "$BATS_FILE_TMPDIR/stubs/renovate"
  assert_success
  assert [ -e "$RESPONSES/include-extract" ]
}

@test "restricts Renovate to the files the pull request changes" {
  pull_request package.json '{}' docs/notes.md 'which'
  run_check
  assert_success
  run cat "$RESPONSES/include-lookup"
  assert_output '["docs/notes.md","package.json"]'
}

@test "skips the base when the changed files declare no dependencies" {
  pull_request docs/notes.md 'which'
  run_check
  assert_success
  assert_line 'The changed files declare no dependencies.'
  assert [ ! -e "$RESPONSES/include-extract" ]
}

# --- dependencies -----------------------------------------------------------

@test "fails a dependency the pull request adds behind Renovate's update" {
  pull_request package.json '{}'
  head_dep npm package.json left-pad 1.0.0 "$(update minor 1.2.0)"
  run_check
  assert_failure 1
  assert_line '::error title=Stale dependency::npm:left-pad in package.json is 1.0.0, and Renovate would update it to 1.2.0'
}

@test "passes a dependency the pull request adds with no update" {
  pull_request package.json '{}'
  head_dep npm package.json left-pad 1.2.0
  run_check
  assert_success
  assert_line 'OK  npm:left-pad@1.2.0 in package.json'
}

@test "passes a dependency whose update is still pending" {
  pull_request package.json '{}'
  head_dep npm package.json left-pad 1.0.0 "$(update minor 1.2.0 '"pendingChecks": true')"
  run_check
  assert_success
  assert_line 'OK  npm:left-pad@1.0.0 in package.json'
}

@test "passes a dependency whose only update is to the lockfile" {
  pull_request package.json '{}'
  head_dep npm package.json left-pad '^1.0.0' "$(update patch '^1.0.0' '"isLockfileUpdate": true')"
  run_check
  assert_success
  assert_line 'OK  npm:left-pad@^1.0.0 in package.json'
}

@test "skips a dependency the pull request leaves unchanged" {
  pull_request package.json '{}'
  base_dep npm package.json left-pad 1.0.0
  head_dep npm package.json left-pad 1.0.0 "$(update minor 1.2.0)"
  run_check
  assert_success
  refute_output --partial 'left-pad'
}

@test "skips an unchanged dependency a file lists twice at different values" {
  pull_request .github/workflows/ci.yml 'on: push'
  base_dep github-actions .github/workflows/ci.yml actions/checkout v6
  base_dep github-actions .github/workflows/ci.yml actions/checkout v5
  head_dep github-actions .github/workflows/ci.yml actions/checkout v6 "$(update major v7)"
  head_dep github-actions .github/workflows/ci.yml actions/checkout v5 "$(update major v7)"
  run_check
  assert_success
  refute_output --partial 'actions/checkout'
}

@test "passes a dependency whose update awaits dashboard approval" {
  pull_request package.json '{}'
  head_dep npm package.json left-pad 1.0.0 "$(update major 2.0.0 '"dependencyDashboardApproval": true')"
  run_check
  assert_success
  assert_line 'OK  npm:left-pad@1.0.0 in package.json'
}

@test "fails a dependency the pull request changes to a stale version" {
  pull_request package.json '{}'
  base_dep npm package.json left-pad 0.9.0
  head_dep npm package.json left-pad 1.0.0 "$(update minor 1.2.0)"
  run_check
  assert_failure 1
  assert_line '::error title=Stale dependency::npm:left-pad in package.json is 1.0.0, and Renovate would update it to 1.2.0'
}

@test "warns about a dependency Renovate skipped" {
  pull_request package.json '{}'
  head_dep npm package.json left-pad 1.0.0 '[]' invalid-value
  run_check
  assert_success
  assert_line '::warning::Renovate skipped npm:left-pad in package.json: invalid-value'
}
