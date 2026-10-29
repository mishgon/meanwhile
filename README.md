# Collie

Collie is a terminal co-user that helps you manage parallel agent sessions through
one conversation. The planned product uses pi for the Collie agent and terminal UI,
and Codex sessions as the first managed agents.

**Status:** development foundation only. There is no runnable Collie application,
model integration, or Codex adapter yet. See [the accepted design](docs/design.md)
for decisions and unresolved integration questions.

## Development

Install Node.js **24.22.2** (also recorded in `.node-version`). Its bundled npm is
used locally and in CI. From a clean checkout:

```sh
npm ci
npm run check
```

`check` verifies formatting of first-party Markdown, JSON, and YAML with the
lockfile-pinned Prettier. `npm run format` applies that formatting. The upstream
Google documents are excluded to preserve their original bytes. This is not an
application test suite; type checking and behavioral tests arrive with application
code.

Start with [AGENTS.md](AGENTS.md), [the development workflow](docs/development.md),
and [the foundation task contract](docs/tasks/development-foundation.md).
