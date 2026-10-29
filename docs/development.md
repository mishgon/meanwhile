# Development workflow

## Task and handoff

The coordinator records each task's goal, scope, expected behavior, acceptance
criteria, and verification commands in a short task contract (a repository task
record or the PR description). Both implementer and reviewer receive the same
contract and explicit required reading paths from `AGENTS.md`. Update the contract
when scope changes; reconcile it against the user's decisions before delegation.
Use [the foundation contract](tasks/development-foundation.md) as the first example.

Review a short design before implementing changes to runtime, session lifecycle,
or protocol boundaries. Routine changes need no separate design ceremony. Resolve
uncertainty with source inspection or a small experiment, and record the conclusion.

The implementer reads the assigned materials, implements one coherent change,
checks it, and hands off the commit SHA, requirement coverage, commands/results,
and known limitations. Include a behavior demonstration for user-facing changes.
The coordinator owns acceptance and communicates behavior, evidence, and remaining
limitations to the user without requiring a code review from them.

## Git and review

1. Start from current `main` on a short-lived branch such as `feat/session-send`.
   Use a separate worktree for each concurrent writer. Parallelize independent
   tasks; finish reviews before starting substantial dependent work.
2. Make meaningful commits and open a draft PR. Keep related tests and docs with
   the behavior. Separate unrelated refactoring. Each merged PR must stand alone
   and leave checks passing; no fixed line-count limit.
3. Assign a separate reviewer the task contract, required readings, base SHA, and
   head SHA. They inspect the entire assigned diff and necessary surrounding code,
   check requirements and test validity, and run relevant checks. If review is
   partial, record its exact scope; do not imply full approval.
4. Report findings with location, consequence, evidence, and severity: **Required**
   or **Optional/Nit**. For a bug, describe a concrete triggering case. No findings
   is a valid outcome. Green CI alone is not a review.
5. The implementer fixes required findings in follow-up commits or explains why
   they disagree. The coordinator resolves remaining disagreements using evidence.
   Preserve reasons that future readers need in the repository. Do not block on
   personal taste or postpone newly introduced unnecessary complexity.
6. Recheck changed areas and affected assumptions after fixes or base changes.
   Record the final reviewed head SHA and base SHA in the PR, along with check
   results. Refresh the branch when needed to validate compatibility with current
   `main`; never treat a stale review as approval of new changes.
7. Once checks and required findings are resolved, mark the PR ready. The coordinator
   merges only within the user's authorization, using squash merge. The squash
   description must explain the final what/why and validation without chat context.
   Delete the merged branch and its worktree. Roll back through a revert PR.

Do not push directly to `main`, force-push shared branches, or bypass failing checks.
Agents sharing one GitHub account cannot give independent GitHub approvals to that
account's PRs. Preserve the separate agent's SHA-specific review in the PR; it is
an explicit process gate, not a claim of GitHub-enforced independent approval.

## Checks and repository settings

Today, `npm ci` followed by `npm run check` checks formatting. GitHub Actions runs
the same commands for every PR and `main` push, without model credentials or paid
API calls. Do not add placeholder tests or build steps merely to produce green CI.

With the first TypeScript behavior, add strict TypeScript checking, ESLint including
`no-floating-promises`, Vitest behavior tests, and the actual build to `npm run check`.
Test observable behavior and failure cases; review whether tests fail for the bugs
they claim to prevent. Keep tests maintainable and avoid a coverage quota. Exercise
real pi integration where its event behavior matters. Live GLM/Codex smoke checks
are separate, explicitly configured runs; deterministic CI must not require them.

Desired GitHub protection for `main`: require PRs and the `Checks / check` CI job,
require compatibility with the latest base, and block force-pushes and deletion.
On 2026-10-29, the authenticated GitHub API returned HTTP 403 for protection on
this private repository: the current plan requires an upgrade to GitHub Pro or a
public repository to enable the feature. Protection is unavailable on the current
plan; billing and visibility have not been changed. The coordinator must therefore
enforce the PR, check, and review requirements as process gates, not claim platform
guarantees. If plan support changes, enable the desired settings after confirming
the workflow check name. Do not require an independent GitHub approval until a
separate reviewer identity exists.

There is no deployment or publishing pipeline yet. Introduce releases only when a
runnable artifact exists, from explicitly selected tags of checked commits; do not
automatically publish every `main` merge.
