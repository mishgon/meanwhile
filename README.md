# Meanwhile

A terminal co-user for managing Codex sessions through one conversation.
Built on pi's UI and agent loop. The first version supports read-only tasks.

## Run

Requires Node.js 22.19+ and Codex CLI 0.166.0 with a signed-in account.

```sh
npm ci
npm run build
npm link
meanwhile
```

In Meanwhile, use `/login` and select OpenAI → Sign in with ChatGPT to use your
ChatGPT subscription. Meanwhile defaults to `openai/gpt-6.1-terra` with low
reasoning. pi settings, credentials and conversations live in `~/.collie`
(the existing directory is retained so renaming does not lose your login or history;
override with `PI_CODING_AGENT_DIR`). Codex keeps its own credentials.

For example: “Ask two agents to independently explain this repository's
architecture, then compare their answers.” Launch Meanwhile from that repository.

## How it works

Meanwhile has three tools:

- `create_codex_session`: create a read-only Codex session in the launch directory.
- `send_to_codex_session`: start a turn or steer an active turn; return on acceptance.
- `wait`: receive queued agent messages, completion events and errors, or wait for one.

Tool calls and successful results are hidden in the terminal chat, including
expanded view. Errors remain visible. The model and saved transcript still receive
the complete tool results.

Agent events include a session ID and arrive as tool results. User messages use
pi's native input and steering. Typing during `wait` wakes it; Escape cancels
waiting without interrupting Codex. Meanwhile can explain what it did before waiting,
or finish its turn while agents are still working. Events received while Meanwhile
is idle stay queued until the next `wait`; they do not wake the model automatically.

The model has no file or shell tools. Project instructions, skills, MCP and other
extensions are not automatically loaded into Meanwhile. Codex workers use their
normal project context. Native pi commands remain available to the user.

Meanwhile connects to Codex's local daemon over a Unix WebSocket. It starts the daemon
if needed and only disconnects on exit. This MVP does not reconnect or restore
its session registry: resuming a pi conversation does not restore its workers.
Create new sessions after restarting. Structured questions and permission requests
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
