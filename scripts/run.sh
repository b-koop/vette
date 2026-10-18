#!/usr/bin/env bash
set -euo pipefail

: "${VETTE_WORKSPACE:?VETTE_WORKSPACE is required}"
: "${VETTE_REPOSITORY:?VETTE_REPOSITORY is required}"
: "${VETTE_BASE_SHA:?VETTE_BASE_SHA is required}"
: "${VETTE_HEAD_SHA:?VETTE_HEAD_SHA is required}"

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
action_dir="$(cd -- "$script_dir/.." && pwd)"

args=(
  --repository "$VETTE_REPOSITORY"
  --baseSha "$VETTE_BASE_SHA"
  --headSha "$VETTE_HEAD_SHA"
)
[[ -n "${VETTE_PR_NUMBER:-}" ]] && args+=(--pr "$VETTE_PR_NUMBER")
[[ -n "${VETTE_PROVIDER:-}" ]] && args+=(--provider "$VETTE_PROVIDER")
[[ -n "${VETTE_MODEL:-}" ]] && args+=(--model "$VETTE_MODEL")
[[ -n "${VETTE_THINKING:-}" ]] && args+=(--thinking "$VETTE_THINKING")
[[ -n "${VETTE_FAIL_ON:-}" ]] && args+=(--fail-on "$VETTE_FAIL_ON")
[[ -n "${VETTE_POST_SEVERITIES:-}" ]] && args+=(--post-severities "$VETTE_POST_SEVERITIES")

cd -- "$VETTE_WORKSPACE"
output_file="$(mktemp)"
trap 'rm -f -- "$output_file"' EXIT
set +e
node "$action_dir/dist/cli.js" "${args[@]}" >"$output_file"
status=$?
set -e
cat -- "$output_file"

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  delimiter="VETTE_RESULT_$(cat /proc/sys/kernel/random/uuid 2>/dev/null || date +%s%N)"
  {
    printf 'result<<%s\n' "$delimiter"
    cat -- "$output_file"
    printf '\n%s\n' "$delimiter"
  } >> "$GITHUB_OUTPUT"
fi

exit "$status"
