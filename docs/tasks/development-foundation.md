# Task: establish the development foundation

## Goal and scope

Make the next Collie change implementable and reviewable by fresh agents without
access to the planning chat. This standalone PR supplies instructions, source
readings, architecture decisions, Git/review workflow, and useful checks. It adds
no application, runtime interfaces, dummy tests, or deployment automation.

## Acceptance criteria

- `AGENTS.md` routes each role to actual local Google readings. Copies are complete,
  unmodified, attributed, licensed, and pinned to an upstream revision.
- The coordinator supplies the same task contract to implementation and review.
  The workflow defines evidence, required versus optional findings, disagreement
  handling, and final SHA-specific acceptance. A fresh reviewer exercises it here.
- The design records the accepted pi direction, four Codex tools, asynchronous
  steering, model choice, and training boundary; unresolved integration details
  are explicitly unresolved.
- Branches, worktrees, draft PRs, commits, squash merges, rollback, CI protection,
  and deferred publishing have clear rules. GitHub account limitations and
  unverified protection settings are disclosed.
- A clean install and `npm run check` succeed for the actual repository contents.
  A temporary formatting violation makes the check fail, and restoring it makes
  the check pass. CI uses the same command with pinned tooling and no secrets.
- README commands and first-party documentation links work. There are no
  credentials, session data, speculative abstractions, or unrelated changes.

## Verification and handoff

Run `npm ci`, `npm run check`, and `git diff --check`. Probe the formatting failure
in an existing first-party file and restore its exact original bytes. Verify the
vendored files against the pinned upstream bytes and inspect documentation links.
Report exact commands/results and any unavailable verification to the coordinator.
The separate reviewer reads `AGENTS.md` and its required sources, then reviews this
contract against the final diff and reports base/head SHAs and residual findings.
Store the SHA-specific review and final check evidence in the PR so adding a review
record does not itself change the reviewed commit.
