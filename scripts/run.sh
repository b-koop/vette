#!/usr/bin/env bash
set -euo pipefail

# This script is invoked by action.yml with its own repo (the action's
# installation) as the working directory, but the review must run `git
# diff`/`gh` against the CONSUMING repo's checkout, so we cd into that
# workspace before invoking the built CLI (whose absolute dist path we
# still know via $ACTION_DIR).
ACTION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

: "${VETTE_WORKSPACE:?VETTE_WORKSPACE must be set to the consuming repo checkout path}"
: "${VETTE_REPOSITORY:?VETTE_REPOSITORY must be set to owner/repo}"
: "${VETTE_BASE_SHA:?VETTE_BASE_SHA must be set (github.event.pull_request.base.sha)}"
: "${VETTE_HEAD_SHA:?VETTE_HEAD_SHA must be set (github.event.pull_request.head.sha)}"

cd "$VETTE_WORKSPACE"

# Ensure enough history exists to diff base..head even on a shallow checkout.
if [[ "$(git rev-parse --is-shallow-repository)" == "true" ]]; then
  git fetch --no-tags --prune --depth=200 origin "$VETTE_BASE_SHA" "$VETTE_HEAD_SHA" || true
fi

args=(--repository "$VETTE_REPOSITORY" --baseSha "$VETTE_BASE_SHA" --headSha "$VETTE_HEAD_SHA")
if [[ -n "${VETTE_PR_NUMBER:-}" ]]; then
  args+=(--pr "$VETTE_PR_NUMBER")
fi
if [[ -n "${VETTE_THINKING:-}" ]]; then
  args+=(--thinking "$VETTE_THINKING")
fi
if [[ -n "${VETTE_PROVIDER:-}" ]]; then
  args+=(--provider "$VETTE_PROVIDER")
fi
if [[ -n "${VETTE_MODEL:-}" ]]; then
  args+=(--model "$VETTE_MODEL")
fi
if [[ -n "${VETTE_TEST_COMMAND:-}" ]]; then
  args+=(--test-command "$VETTE_TEST_COMMAND")
fi
if [[ -n "${VETTE_FAIL_ON:-}" ]]; then
  args+=(--fail-on "$VETTE_FAIL_ON")
fi
if [[ -n "${VETTE_POST_SEVERITIES:-}" ]]; then
  args+=(--post-severities "$VETTE_POST_SEVERITIES")
fi

set +e
result=$(node "$ACTION_DIR/dist/cli.js" "${args[@]}")
exitCode=$?
set -e

echo "$result"

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  {
    echo "result<<VETTE_EOF"
    echo "$result"
    echo "VETTE_EOF"
  } >> "$GITHUB_OUTPUT"
fi

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  if [[ $exitCode -eq 4 ]]; then
    echo "vette-review: critical findings found" >> "$GITHUB_STEP_SUMMARY"
  else
    echo "vette-review: no critical findings" >> "$GITHUB_STEP_SUMMARY"
  fi
fi

exit $exitCode
