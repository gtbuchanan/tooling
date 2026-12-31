#!/usr/bin/env bats
#
# Tests for actions/dependency-review-config/merge-config.sh, which merges a
# caller's overlay onto the shared dependency-review policy.

setup() {
  bats_load_library bats-support
  bats_load_library bats-assert
  SCRIPT="$BATS_TEST_DIRNAME/../../../actions/dependency-review-config/merge-config.sh"
  export SHARED_CONFIG="$BATS_TEST_TMPDIR/shared.yml"
  export OVERLAY_CONFIG="$BATS_TEST_TMPDIR/overlay.yml"
  export OUTPUT_CONFIG="$BATS_TEST_TMPDIR/output.yml"
  cat >"$SHARED_CONFIG" <<'YAML'
allow-dependencies-licenses:
  - pkg:npm/renovate
allow-licenses:
  - MIT
fail-on-severity: moderate
YAML
}

overlay() {
  printf '%s\n' "$1" >"$OVERLAY_CONFIG"
}

# Prints the merged value at the yq path $1 as one line of JSON.
merged() {
  yq -o=json -I=0 "$1" "$OUTPUT_CONFIG"
}

@test "writes the shared policy when the overlay is missing" {
  run bash "$SCRIPT"
  assert_success
  run merged '.allow-licenses'
  assert_output '["MIT"]'
}

@test "writes the shared policy when the overlay is empty" {
  overlay ''
  run bash "$SCRIPT"
  assert_success
  run merged '.allow-licenses'
  assert_output '["MIT"]'
}

@test "appends the overlay's list entries after the shared ones" {
  overlay $'allow-dependencies-licenses:\n  - pkg:pypi/certifi'
  run bash "$SCRIPT"
  assert_success
  run merged '.allow-dependencies-licenses'
  assert_output '["pkg:npm/renovate","pkg:pypi/certifi"]'
}

@test "drops an overlay list entry the shared policy already holds" {
  overlay $'allow-licenses:\n  - MIT\n  - ISC'
  run bash "$SCRIPT"
  assert_success
  run merged '.allow-licenses'
  assert_output '["MIT","ISC"]'
}

@test "adds a list the shared policy lacks" {
  overlay $'allow-ghsas:\n  - GHSA-abcd-efgh-ijkl'
  run bash "$SCRIPT"
  assert_success
  run merged '.allow-ghsas'
  assert_output '["GHSA-abcd-efgh-ijkl"]'
}

@test "fails on an overlay key that is not a list" {
  overlay 'fail-on-severity: high'
  run bash "$SCRIPT"
  assert_failure
  assert_output --partial 'fail-on-severity'
}

@test "fails on an overlay list left empty" {
  overlay 'allow-licenses:'
  run bash "$SCRIPT"
  assert_failure
  assert_output --partial 'allow-licenses'
}

@test "fails without yq on PATH" {
  PATH="$BATS_TEST_TMPDIR/empty" run "$BASH" "$SCRIPT"
  assert_failure
  assert_output --partial 'yq'
}

@test "fails on an overlay that is not YAML" {
  overlay 'allow-licenses: [MIT'
  run bash "$SCRIPT"
  assert_failure
}
