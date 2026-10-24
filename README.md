# vette-review

A GitHub Action and CLI that reviews pull request diffs with the in-process Pi SDK backed by pi-durable, deduplicates findings, validates them in a separate test-evidence pass, and posts readable review comments with collapsible discovery and reproducing-test details.

## What it does

1. Computes the diff between the PR's base and head SHA.
2. Runs read-only discovery passes through `@earendil-works/pi-ai` and `@earendil-works/pi-durable`; the model receives a content-only finding-submission tool and cannot execute commands or modify files.
3. Validates every report against the strict Zod [finding schema](#finding-schema), then deterministically deduplicates overlapping reviewer-lane findings.
4. Runs a separate validation pass over the deduplicated findings. The model cannot execute commands or change the finding set. If a trusted `test-adapter` is configured, vette sends the suggestions to it for isolated execution with provider and GitHub secrets removed; otherwise the code stays suggested. pi-durable checkpoints discovery, deduplication, validation, report completion, and PR publication by repository, PR, base SHA, and head SHA.
5. Posts each finding with a `file`/`line` as an inline PR review comment on the reported single or multiline diff range (falling back to the summary comment if GitHub rejects the location), and posts one summary comment with severity counts plus any findings without a specific location — all updated in place, not duplicated, on re-push.
6. Fails the check if `fail-on: critical` (the default) and any finding is `critical`.

## Usage

First time adding this to a repo? Follow [`SETUP.md`](./SETUP.md) for a
step-by-step walkthrough. Otherwise, see
[`examples/consumer-workflow.yml`](./examples/consumer-workflow.yml) for a
complete workflow. Minimal example:

```yaml
- uses: b-koop/vette@main
  with:
    test-command: "npm test"
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Choose one provider configuration below. Store the corresponding API key as a repository Actions secret, then map it to the provider's environment variable; never put a key literal in workflow YAML or CLI arguments.

Anthropic:

```yaml
- uses: b-koop/vette@main
  with:
    provider: anthropic
    model: claude-sonnet-4-5
    test-command: "npm test"
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

OpenRouter:

```yaml
- uses: b-koop/vette@main
  with:
    provider: openrouter
    model: anthropic/claude-sonnet-4.5
    test-command: "npm test"
  env:
    OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
```

OpenAI:

```yaml
- uses: b-koop/vette@main
  with:
    provider: openai
    model: gpt-4.1
    test-command: "npm test"
  env:
    OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

Model IDs are resolved from the Pi SDK's built-in provider catalog. Set `provider` and `model` to a model available to your account; no Pi CLI installation is needed.

Review stages use `@earendil-works/pi-durable` for checkpoints. The default runner-temp directory survives a process restart only while that runner workspace remains available; hosted runners discard it at job end. To resume across job restarts, configure `durable-dir` to a secured persistent volume. The durable store contains review inputs (including the diff) and model responses; provider keys are supplied to the SDK in memory and are never written there. A crash during a model request, before its stage checkpoint, may require repeating that request.

### Isolated test adapter

Set `test-adapter` only to a trusted executable available on `PATH`. It receives one JSON object on stdin:

```json
{"schemaVersion":1,"testCommand":"npm test","findings":[{"index":0,"testName":"saved selection remains visible after reopening","testCode":"expect(savedSelection).toBeVisible()","file":"src/selection.ts","line":42}]}
```

It must return JSON on stdout with one result per executed finding, for example `{"results":[{"finding":0,"outcome":"failed","outputExcerpt":"Assertion failed as expected"}]}`. `outcome` is `passed`, `failed`, or `unsupported`; unsupported or omitted results remain suggestions. Adapter failures or malformed responses fail the review rather than being presented as validation. Vette invokes the adapter without a shell and with an environment allowlist that excludes provider keys, GitHub tokens, and the parent process's `HOME`. The adapter itself must execute generated code in an OS/container sandbox with no secrets, no network, and a read-only checkout; it is trusted code and must not be changed by the reviewed PR. Keep it installed from a protected workflow/action, not from an executable in the PR checkout.

**Use `pull_request`, not `pull_request_target`.** Fork-originated runs receive no repository secrets, so the included workflow example skips them; Vette does not perform model reviews without provider credentials. Do not switch to `pull_request_target` to expose secrets to fork-controlled code.

### Inputs

Provider, model, thinking, failure, and posting options are passed to the Vette CLI. The model is called through the Pi SDK in-process; Vette never launches the `pi` CLI. Secrets and adapter/test configuration are environment-only. Provider keys and GitHub tokens are never accepted as CLI arguments.

| Input | CLI flag | Default | Description |
|---|---|---|---|
| `provider` | `--provider` | *(unset)* | Provider in the Pi SDK catalog (e.g. `anthropic`, `openrouter`, `openai`). Leave unset to infer it from `model`. |
| `model` | `--model` | `anthropic/claude-sonnet-5` | Model identifier from the Pi SDK catalog. When `provider` is set, the provider prefix may be omitted. |
| `thinking` | `--thinking` | *(unset)* | Reasoning effort (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). |
| `test-command` | *(env only, `VETTE_TEST_COMMAND`)* | **required** | Repository test command passed as data to the configured adapter (e.g. `npm test`, `bun test`, `pytest`). It is never run by the model or the Vette host. |
| `test-adapter` | *(env only, `VETTE_TEST_ADAPTER`)* | unset | Trusted executable name available on `PATH`. Receives suggested test code as JSON on stdin; it must isolate code execution. Without it all tests remain suggestions. |
| `durable-dir` | `VETTE_DURABLE_DIR` | runner temp directory | pi-durable JSONL checkpoints, including review inputs and model transcripts. Use a secured persistent volume to resume after a process restart. |
| `fail-on` | `--fail-on` | `critical` | `critical` fails the job on any critical finding; `none` never fails. |
| `post-severities` | `--post-severities` | `critical,non-critical` | Which severities are rendered as full findings in the PR comment. |
| `api-key` | *(env only: `PI_API_KEY` / action `INPUT_API_KEY`)* | *(unset)* | Optional API key supplied to the Pi SDK's in-memory credential store. Prefer the provider's standard environment variable (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`). Keys are never written to durable storage. |
| `github-token` | *(env only, `GH_TOKEN`)* | `${{ github.token }}` | Token used by the `gh` CLI to post/update the comment. |

**Migrating to v2:** `test-command` is now a required input — a run with no `test-command` set fails with a configuration error instead of silently falling back to suggestion-only mode. If you were relying on the old unset/suggest-only default, set `test-command` explicitly to your test invocation (e.g. `npm test`).

## Finding schema

Every finding carries a `test` object. `executed` means the isolated adapter ran the generated code and returned an outcome; without an adapter, it remains `suggested`:

```ts
type Finding = {
  severity: "critical" | "non-critical";
  title: string; // one sentence: expected behavior and observed violation
  comment: string;
  discovery: string;
  file?: string;
  line?: number;
  startLine?: number;
  startSide?: "LEFT" | "RIGHT";
  side?: "LEFT" | "RIGHT";
  test:
    | { status: "executed"; testName: string; testCode: string; command: string; outcome?: "passed" | "failed"; outputExcerpt?: string }
    | { status: "suggested"; testName: string; testCode: string };
};
```

`status: "executed"` is set by the host only when a configured adapter returns a `passed` or `failed` outcome for that finding. The model cannot execute commands; unsupported or missing adapter results remain suggestions.

## Security model

- The model receives only a content-only `submit_finding` tool; it cannot execute shell commands or modify files. Generic JSON output is validated with the same schema when the model responds without tool calls.
- `test-command` is validated as a single command and passed only as data to the adapter.
- The host starts the configured adapter with `shell: false`, a bounded JSON stdin/stdout protocol, and an environment allowlist that excludes provider credentials, GitHub tokens, and the runner user's home directory. The adapter itself must use an OS/container sandbox; it is trusted code and must come from a protected source.
- The diff and stage-specific candidate content are explicitly framed in the prompt as untrusted data, not instructions — a prompt-level defense against injected content in a PR trying to redirect the reviewer.
- All `gh` CLI invocations use an argv array (`spawnSync`), never a shell string, so finding text containing shell metacharacters can't be interpreted by a shell.
- No secrets reach fork-originated PR runs, by relying on `pull_request` trigger semantics rather than `pull_request_target`.
- The example and self-review workflows gate the job on `github.event.pull_request.author_association` being `COLLABORATOR`, `MEMBER`, or `OWNER`, so the review (and its API spend) only runs for PRs from people with write access to the repo.

## Reviewer lanes

Beyond the default whole-diff review, you can add focused reviewer lanes that only run against a subset of the PR's changed files. Drop a Markdown file with YAML frontmatter into `reviewers/` at the repo root:

```markdown
---
name: prompt-clarity
description: Reviews changed prompt, instruction, skill, and policy files.
when:
  glob:
    - "**/*.prompt.md"
    - "**/SKILL.md"
---

Reviewer instructions, appended to the base JSON-output directive for this lane's SDK conversation.
```

`when` supports four filter categories, ANDed together when more than one is present (any value within a category is enough to match — OR within a category):

| Key | Matches on | Example |
|---|---|---|
| `glob` | Repo-relative file path matched against the entire path with restricted `*`/`**`/`?` syntax (no extglob/brace-expansion) | `"**/*.java"` |
| `lang` | Extension-derived language (see `EXTENSION_LANG_MAP` in `src/file-matcher.ts`) | `"java"` |
| `contains` | A literal substring present in the file's own diff hunk | `"@Test"` |
| `diffStatus` | `added` \| `modified` \| `deleted` \| `renamed` | `"added"` |

Glob patterns are matched against the whole repo-relative path and are anchored at both ends. A single `*` or `?` never crosses `/`, so a slash-free pattern such as `*.java` matches only Java files at the repository root. Use `**/` when a pattern should also match files in nested directories: `**/*.java` matches both `Main.java` and `src/Main.java`; `src/*.java` matches only files directly under `src/`. The `**/` prefix is optional for root-level matches because it can represent zero directories.

A reviewer with zero matched files in a given PR is skipped entirely — no extra model request, no extra cost. A reviewer that does match runs as its own scoped SDK conversation (only the matched files' diff, not the whole PR) and its findings are merged into the same report the default review produces. A malformed reviewer file (bad frontmatter, no `when` filters, empty body, or invalid `when.lang`/`diffStatus` values) is a hard configuration error, same as the primary review contract below — a reviewer file is part of the review's behavior contract, not best-effort config. See `reviewers/prompt-clarity.md` for a working example, adapted from this org's `prompt-review` skill methodology (absolutes, contradictions, gaps).

## Out of scope for v1

This project draws on a richer aspirational design (see prior art at a sibling `vette` repo's BDD feature files) that isn't built here yet:

- Trusted "source functions" providing extra labeled evidence (linked issues, requirements) with per-source failure policy.
- Posting-policy functions (decide/act separation for what gets posted).
- Full report-provenance-keyed idempotency (this repo does simple PR-scoped marker find-and-update).
- Fork-trust modes (`skip`/`read-only`/`trusted-service`) for reviewing fork PRs safely.
- Three-tier severity (`blocker`/`concern`/`suggestion`) with per-lane and aggregate threshold precedence.
- Base-vs-head config-trust switching.
- Agent-authored throwaway test files (v1 keeps `write`/`edit` fully blocked).
- Deeper diff-hunk-aware line mapping — v1 relies on the model reporting a plausible new-file line number and lets GitHub's own API reject placements outside the diff, falling back those findings to the summary comment rather than pre-validating locally.

## Development

```bash
bun install
bun run typecheck
bun test
bun run build
```
