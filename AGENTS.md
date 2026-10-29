# Working on Collie

Collie is a co-user for managing other agents. Read [the design](docs/design.md),
[the workflow](docs/development.md), and the task contract before starting.
The coordinator owns task scope and acceptance; an implementer makes changes and a
separate reviewer checks them. The user should not need to read TypeScript to
supervise development.

## Required reading

Read the actual files below before performing your role, not just this index.
The coordinator must include these paths and the same task contract in each agent
assignment. Report which files you read in your handoff. Existing context is
sufficient only when it contains the current files' full contents.

All paths in this table are relative to `docs/vendor/google-eng-practices/`.

| Role        | Required source files                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Implementer | `review/developer/small-cls.md`, `review/developer/cl-descriptions.md`, `review/developer/handling-comments.md`                                              |
| Reviewer    | `review/reviewer/standard.md`, `review/reviewer/looking-for.md`, `review/reviewer/navigate.md`, `review/reviewer/comments.md`, `review/reviewer/pushback.md` |
| Coordinator | `review/reviewer/standard.md`, `review/reviewer/navigate.md`, `review/reviewer/speed.md`, `review/developer/small-cls.md`                                    |

These are attributed upstream guidance; [provenance](docs/vendor/google-eng-practices/PROVENANCE.md)
records their version and license. Our workflow adapts human review guidance to
agents. Repository rules define our tooling and roles; Google-specific systems,
staffing, and style guides are not additional infrastructure requirements.

## Working rules

- Implement the agreed task, with its relevant tests and documentation. Avoid
  speculative abstractions, unrelated cleanup, and dependencies without a current need.
- Use public pi APIs and reuse its runtime. Do not introduce a second agent loop.
- Keep explanations needed by future agents in code or documentation, not only chat.
- Run `npm run check`; report the command, result, and tested commit. Never weaken
  checks, remove meaningful tests, or add ignores merely to make a failure disappear.
- Follow the branch and review process in `docs/development.md`. Review findings
  need evidence; optional improvements do not block an otherwise sound change.
- Do not commit credentials, session transcripts, or model traces.
