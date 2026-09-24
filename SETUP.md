# Setup guide: adding vette to another repository

This is a step-by-step walkthrough for adopting `vette` in a repo that has
never used it before. For the full inputs/outputs reference, security
model, and finding schema, see [`README.md`](./README.md).

## 1. Prerequisites

- **Repo access to the action.** `uses: b-koop/vette@main` resolves when
  `b-koop/vette` is public. If it is private, the action repository must be
  organization-owned and shared through the organization's Actions access
  settings; `b-koop/vette` is owned by a personal account, so make it public
  for use from another repository. Private action repositories cannot be
  referenced from unrelated repos/orgs without that supported sharing.
- **A provider API key**, stored as a repo secret:
  - Anthropic directly: `ANTHROPIC_API_KEY`.
  - OpenRouter (set `provider: openrouter`): `OPENROUTER_API_KEY`.

  See the README's [inputs table](./README.md#inputs) for the full
  provider → env var mapping (`resolveApiKeyEnvVar` in `src/run-review.ts`
  is the source of truth).
- **A test command** your repo can run non-interactively in CI (e.g.
  `npm test`, `bun test`, `pytest`) — required, with no default.

## 2. Add the workflow file

Copy [`examples/consumer-workflow.yml`](./examples/consumer-workflow.yml)
into your repo as `.github/workflows/vette-review.yml`, then edit:

- `test-command` — your repo's actual test invocation.
- `model` / `provider` / `thinking` — optional, defaults are reasonable.

## 3. Add the secret

In your repo: **Settings > Secrets and variables > Actions > New repository
secret**. Name it to match your provider (`ANTHROPIC_API_KEY` or
`OPENROUTER_API_KEY`), and reference it from the workflow's `env:` block
exactly as shown in the example.

## 4. Permissions

The workflow needs:

```yaml
permissions:
  contents: read
  pull-requests: write
```

`contents: read` is for checkout; `pull-requests: write` is required for
posting/updating the review comment.

## 5. Use `pull_request`, not `pull_request_target`

This is the single most important safety setting — don't skip it. With
`pull_request`, GitHub withholds repo secrets from workflow runs triggered
by a fork's pull request. The workflow gate filters out non-collaborator
authors based on `author_association`; separately, fork-triggered runs receive
no repository secrets. `pull_request_target` gives fork PRs access to your secrets
and would require a fork-trust design this action doesn't implement — using
it here is unsafe. The example workflow is already correctly wired to
`pull_request`; keep it that way.

## 6. Open a PR and verify it worked

Open (or push to) a PR against your default branch. You should see:

- A single summary comment with severity counts, updated in place on
  subsequent pushes (not duplicated).
- Inline review comments on findings that have a `file`/`line`.
- The job fails only if `fail-on: critical` (the default) and at least one
  finding is `critical`.

If the job errors before producing any findings, it's a configuration
problem, not a review result — see Troubleshooting below.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| No comment posted at all | `pull-requests: write` missing from `permissions:`, or `github-token` doesn't have comment access. |
| Job fails immediately with a configuration error | `test-command` not set, or it contains shell metacharacters (`; \| & < > \` $` or a newline) — it must be a single exact command, see the README's security model. |
| Job fails with an API/auth error | Secret name doesn't match the provider (`ANTHROPIC_API_KEY` vs `OPENROUTER_API_KEY`), or the secret isn't available (check you didn't switch to `pull_request_target` inadvertently while testing on a fork PR). |
| A fork PR from a non-collaborator is not reviewed | By design — the workflow gate filters authors by `author_association`. Fork-triggered `pull_request` runs receive no secrets; reviewing forks safely needs a fork-trust design this action doesn't implement yet. |
| `uses: b-koop/vette@main` fails to resolve | The action repo is private. Make it public, unless it is organization-owned and shared through the organization's Actions access settings — see Prerequisites. |
