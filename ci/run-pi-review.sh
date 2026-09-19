#!/usr/bin/env bash
set -euo pipefail

baseSha="${1:-}"
headSha="${2:-}"

if [[ -z "$baseSha" || -z "$headSha" ]]; then
  echo "Usage: $0 <baseSha> <headSha>" >&2
  exit 2
fi

# Ensure we have enough history to diff.
# Fetch depth 200 if repository is shallow.
git rev-parse --is-shallow-repository >/dev/null 2>&1 && shallow=$(git rev-parse --is-shallow-repository) || shallow="false"
if [[ "$shallow" == "true" ]]; then
  git fetch --no-tags --prune --depth=200 origin "$baseSha" "$headSha" || true
fi

# Compute diff; if empty, output [] and succeed.
if ! git diff --name-only "$baseSha".."$headSha" >/dev/null 2>&1; then
  echo "Failed to compute diff" >&2
  exit 2
fi

diffOutput=$(git diff "$baseSha".."$headSha" || true)

reportPath="ci/pi-review-report.json"
mkdir -p "ci"

if [[ -z "$diffOutput" ]]; then
  echo '[]' > "$reportPath"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    echo "Pi review: no diff detected" >> "$GITHUB_STEP_SUMMARY"
  fi
  echo '[]'
  exit 0
fi

# Run Pi with the extension.
stdoutFile=$(mktemp)
stderrFile=$(mktemp)

export PI_TELEMETRY=0
export PI_OFFLINE=1
export PI_MODEL="${PI_MODEL:-anthropic/claude-sonnet-4-5}"

set +e
pi -p "Perform a code review on the following git diff. Return ONLY JSON matching the required schema." \
  -e ./ci/pi-review-extension.ts \
  --tools read,grep,find \
  --no-session --approve --no-context-files \
  < <(echo "$diffOutput") \
  --model "$PI_MODEL" \
  >"$stdoutFile" \
  2>"$stderrFile"
piExit=$?
set -e

stdout="$(cat "$stdoutFile")"
stderr="$(cat "$stderrFile")"

# Parse JSON before handling Pi's exit code so critical reports are preserved.
if ! node -e "const fs=require('fs'); const txt=fs.readFileSync(process.argv[1],'utf8'); try{const v=JSON.parse(txt); fs.writeFileSync(process.argv[2], txt); process.exit(0);} catch(e){ console.error('Malformed JSON from pi:', e.message); process.exit(1); }" "$stdoutFile" "$reportPath"; then
  echo "$stderr" >&2 || true
  exit 1
fi

critical=$(node -e "const fs=require('fs'); const rep=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); const findings=Array.isArray(rep)?rep:(rep.findings||[]); const has= findings.some(f=>f&&f.severity==='critical'); console.log(has?'1':'0');" "$reportPath")

if [[ "$critical" == "1" ]]; then
  summary="Pi review: CRITICAL findings found"
else
  summary="Pi review: no critical findings"
fi

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo "$summary" >> "$GITHUB_STEP_SUMMARY"
fi

if [[ "$critical" == "1" ]]; then
  exit 1
fi

if [[ $piExit -ne 0 ]]; then
  echo "$stderr" >&2
  exit $piExit
fi

exit 0
