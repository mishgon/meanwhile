# Meanwhile

Meanwhile is one long-lived conversation for discussing and delegating unrelated
activities to independent agents. The user can move on to another topic while
agents work. This prototype uses Codex agents and a terminal interface.
Built on pi's UI and agent loop. Worker sessions inherit Codex's configured sandbox and approval policy.
If Codex requests permission from Meanwhile, the request is rejected: interactive
approvals are not implemented yet.

## Run

Requires Node.js 22.19+ and Codex CLI 0.166.0 with a signed-in account.

```sh
npm ci
npm run build
npm link
meanwhile
```

In Meanwhile, use `/login` and select OpenAI → Sign in with ChatGPT to use your
ChatGPT subscription. Meanwhile uses your saved pi model and reasoning settings.
Override them with pi flags, for example
`meanwhile --model gpt-6.1-sol --thinking high`, or use `--provider` and `--model`
together for another provider. The coordinator tool and context restrictions
remain enforced. pi settings, credentials and conversations live in `~/.meanwhile`
(override with `PI_CODING_AGENT_DIR`). Codex keeps its own credentials.

For example: “Ask two agents to independently explain this repository's
architecture, then compare their answers.” Specify the repository path in your request.

## How it works

Meanwhile has three tools:

- `create_codex_session`: create a Codex session in an explicit `cwd`, or a fresh empty
  directory under `~/.meanwhile/workspaces/` (`PI_CODING_AGENT_DIR` overrides the root).
  Workspaces remain on disk after exit.
- `send_to_codex_session`: start a turn or steer an active turn; return on acceptance.
- `answer_codex_questions`: answer all questions in one pending Codex request.

Tool calls and successful results are hidden in the terminal chat, including
expanded view. Errors remain visible. The model and saved transcript still receive
the complete tool results.

Agent messages and errors arrive as hidden JSON custom messages through pi. They
steer Meanwhile during a run or start a new run when it is idle. User messages
use pi's native input and steering. Meanwhile can discuss another task while
workers run and report their results without waiting for another user message.
Escape interrupts Meanwhile's current run, not the Codex workers.

The model has no file or shell tools. Project instructions, skills, MCP and other
extensions are not automatically loaded into Meanwhile. Codex workers use their
normal project context. Native pi commands remain available to the user.

Meanwhile connects to Codex's local daemon over a Unix WebSocket. It starts the daemon
if needed and only disconnects on exit. New Codex session IDs are saved in the pi conversation. Resuming that conversation
reattaches to its workers without starting their tasks again or changing their
directories. Codex may not retain an empty session before its first message;
restoring such a session reports an error rather than silently replacing it.
Older conversations without these saved IDs cannot restore workers.
On resume, Meanwhile attaches to workers and reads their history, buffering live
notifications during synchronization. A history-read failure leaves an attached
worker usable and is retried on the next open. Startup reports and new restoration
errors are collected before starting a single coordinator run; with no new events,
opening the conversation does not call the model.
Message IDs stored in the pi transcript prevent duplicate delivery. Conversation
formats from earlier versions are not supported; start a new conversation after
a format change. Active turns
continue streaming; their earlier messages are recovered when the turn completes.
Automatic reconnection after a live connection failure is not implemented yet. Clarification questions are delivered to
Meanwhile, which can answer them or ask the user for a decision. Replies are sent
once; the protocol does not acknowledge their acceptance. Permission requests
are rejected and reported; granting permissions and interrupting workers are not
implemented yet. macOS/Linux only.

## Development

```sh
npm run check
npm test
npm run build
```

Tests use a local mock Codex server and pi's real resource loader; no model login
is required. CI runs the same checks. `npm start` runs the TypeScript source.

The [selected logo](design/logo/SELECTION.md) and its original artwork are preserved
in `design/logo/`.
