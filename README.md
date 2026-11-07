# Meanwhile

A terminal co-user for managing Codex sessions through one conversation.
Built on pi's UI and agent loop. Worker sessions inherit Codex's configured sandbox and approval policy.
If Codex requests permission from Meanwhile, the request is rejected: interactive
approvals are not implemented yet.

## Run

Requires Node.js 24.9+ and Codex CLI 0.166.0 with a signed-in account.

```sh
npm ci
npm run build
npm link
meanwhile
```

In Meanwhile, use `/login` and select OpenAI → Sign in with ChatGPT to use your
ChatGPT subscription. Meanwhile uses pi's saved model and reasoning settings.
Choose a model with `/model`; press `Ctrl+S` in the picker to save it as the default
for new sessions. Override the saved choice with pi flags, for example
`meanwhile --model gpt-6.1-sol --thinking high`, or use `--provider` and `--model`
together for another provider. The coordinator tool and context restrictions
remain enforced. pi settings, credentials and conversations live in `~/.meanwhile`
(override with `PI_CODING_AGENT_DIR`). Codex keeps its own credentials.

On first launch, Meanwhile sets `quietStartup` to `"header"` unless it is already
configured, hiding the loaded-resource listing. Use `--verbose` to inspect it.
The header uses pi's theme styles; the default `system` theme follows the terminal palette.

For example: “Ask two agents to independently explain this repository's
architecture, then compare their answers.” Launch Meanwhile from that repository.

## Experimental web runtime

`npm run start:dsh` launches the official DeepSeek Harness web interface alongside
the existing pi application. Set `LMROUTER_API_KEY` in the environment or the launch
directory's `.env`. The default model is Qwen3.8 27B with reasoning off.
Use `npm run start:dsh -- --no-open` to print the local URL without opening a browser.
The server binds only to `127.0.0.1:3080`. Use `--port 0` for a free port, or
`--port NUMBER` to choose one. Keep the printed token URL private. For a headless
machine, use `--no-open` and SSH port forwarding to reach the local server.

Closing or reloading the browser leaves the server and its workers running.
Stop the server with Ctrl+C in the terminal that launched it. This disconnects
Meanwhile from Codex; it does not cancel work already running in Codex.
The native connection indicator reports browser disconnections and reconnects
to the same running server. After a server restart, open the newly printed URL.

DSH stores its settings and conversations separately in `~/.meanwhile/dsh`
(`DSH_HOME` overrides this path). It does not import pi history. Browser reloads
retain the server's live Codex connections; restarting the server loses the Codex
session registry, even when the saved conversation is reopened.

This is a migration prototype, not the default UI. A small [dependency patch](patches/README.md)
preserves Qwen's recommended sampling parameters for each reasoning mode.
The web UI uses DSH's native chat, composer, and model selector in a minimal
Meanwhile shell. Select the reasoning level beside the model in the composer.
No keys or settings are copied from the pi installation.

## How it works

Meanwhile has three tools:

- `create_codex_session`: create a Codex session in the launch directory.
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
if needed and only disconnects on exit. This MVP does not reconnect or restore
its session registry: resuming a pi conversation does not restore its workers.
Create new sessions after restarting. Clarification questions are delivered to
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
