# Meanwhile

A co-user for managing Codex agents through one conversation. Built on
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), with a local
web interface and Qwen3.8 27B through LMRouter.

## Run

Requires Node.js 24.9+ and Codex CLI 0.166.0 with a signed-in account.
Set `LMROUTER_API_KEY` in the environment or the launch directory's `.env`.

```sh
npm ci
npm run build
npm link
meanwhile
```

The browser opens automatically. Alternatively, run `npm start` from this repo.
The default model is `qwen3.8-27b`, with reasoning off. Select the model and
reasoning level in the composer. A small [dependency patch](patches/README.md)
preserves Qwen's recommended sampling parameters for each reasoning mode.

Meanwhile binds only to `127.0.0.1:3080`. Use `meanwhile --port 0` for a free port,
or `--port NUMBER` to choose one. `--no-open` prints the URL without opening a
browser. Keep the token URL private. On a headless machine, use `--no-open` and
SSH port forwarding to reach the local server.

Closing or reloading the browser leaves the server and workers running. Ctrl+C
in the launching terminal stops Meanwhile and disconnects it from Codex; it does
not cancel work already running in Codex. The native connection indicator reports
browser disconnections and reconnects to the same running server. After a server
restart, open the newly printed URL.

For example: “Ask two agents to independently explain this repository's
architecture, then compare their answers.” Launch Meanwhile from that repository.

## How it works

The coordinator has three tools:

- `create_codex_session`: create a Codex session in the launch directory.
- `send_to_codex_session`: send a task or follow-up; return on acceptance.
- `answer_codex_questions`: answer all questions in one pending Codex request.

Tool calls, successful results, and raw worker messages are hidden in the chat.
Errors remain visible. The model and saved transcript receive the full results.
Worker events steer Meanwhile during a run or start a new run when it is idle.
You can discuss other tasks while agents work and receive results automatically.
The composer uses DSH's native input, with Enter set to steer an active run.

Meanwhile's model has no file or shell tools and receives no project instructions,
skills, or working-directory context. Codex workers use their normal project
context, sandbox and approval policy. Interactive permission approvals are not
implemented: requests are rejected and reported. Clarification questions can be
answered through Meanwhile. Interrupting the coordinator does not stop workers.

Each conversation has its own Codex connections. Meanwhile connects to Codex's
local daemon over a Unix WebSocket and starts it if needed. This MVP does not
restore those connections after a server restart or reconnect to a lost daemon.
Saved conversations remain readable, but previous worker IDs cannot be reused;
create new Codex sessions. macOS/Linux only.

## Data and migration

DSH stores settings and conversations in `~/.meanwhile/dsh`; set `DSH_HOME` to
use another directory. Codex keeps its own credentials and sessions. Browser
reloads retain the running server's worker connections.

The former pi interface is archived at the `pi-terminal` tag. Its data in
`~/.meanwhile` is left untouched; histories, credentials, and settings are not
imported into DSH. To run that version separately:

```sh
git worktree add ../meanwhile-pi pi-terminal
cd ../meanwhile-pi
npm ci
npm start
```

## Development

```sh
npm run check
npm test
npm run build
```

Tests use local mock Codex and model endpoints with DSH's real agent loop;
no model login is required. CI runs the same checks. `npm start` builds and
launches the application.
