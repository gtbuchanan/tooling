#!/usr/bin/env bash
#
# Merges OVERLAY_CONFIG onto SHARED_CONFIG into OUTPUT_CONFIG. Each list the
# overlay sets is appended to the shared one, without repeating an entry the
# shared one holds, so an overlay can only add to the policy.
set -euo pipefail

# Checked before the overlay is, so a runner without yq fails every caller
# rather than only the first to add an overlay.
if ! command -v yq >/dev/null; then
  echo '::error::dependency-review-config needs mikefarah yq on PATH' >&2
  exit 1
fi

if [ ! -s "$OVERLAY_CONFIG" ]; then
  cp "$SHARED_CONFIG" "$OUTPUT_CONFIG"
  exit
fi

# Only lists: any other value would replace the shared one, a null emptying a
# list. Scalar options belong in dependency-review-action's inputs, which win
# over the file anyway.
not_lists=$(yq '(. // {}) | to_entries | map(select(.value | tag != "!!seq") | .key) | join(", ")' "$OVERLAY_CONFIG")
if [ -n "$not_lists" ]; then
  echo "::error::dependency-review overlay keys must be lists: $not_lists" >&2
  exit 1
fi

# `*+` appends lists where `*` would replace them.
yq eval-all '
  . as $doc ireduce ({}; . *+ $doc)
  | (.. | select(tag == "!!seq")) |= unique
' "$SHARED_CONFIG" "$OVERLAY_CONFIG" >"$OUTPUT_CONFIG"
