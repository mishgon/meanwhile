# Meanwhile

A co-user for managing Codex sessions through one conversation.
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
architecture, then compare their answers.” Launch Meanwhile from that repository.

## Telegram

Create a bot with [@BotFather](https://t.me/BotFather). Set these values in the
launch directory's `.env` or environment; never commit the token:

```dotenv
TELEGRAM_BOT_TOKEN=your-bot-token
TELEGRAM_USER_ID=your-numeric-telegram-user-id
```

Use your numeric user ID, not your username. Only that user's private chat is
accepted; groups and other users are ignored. Run one bot process at a time:

```sh
npm ci
npm run telegram
```

After building and `npm link`, `meanwhile-telegram` also works. Open your bot in
Telegram and press Start. Send text normally; additional messages steer an active
response. `/stop` interrupts Meanwhile, not its Codex workers. Intermediate replies
and later worker summaries arrive automatically. Tool calls and raw worker events
are not sent to Telegram. Responses appear progressively as native Telegram drafts
and are finalized as plain-text messages, split to fit Telegram's limits;
attachments and message edits are not supported yet.

Telegram uses the same `~/.meanwhile` model configuration and credentials as the
terminal version, including custom LMRouter models and their sampling parameters.
Configure these through the terminal version first. The Telegram launcher loads
`.env` before opening pi. A dedicated conversation is continued automatically under
`~/.meanwhile/telegram/<bot-id>/<user-id>/sessions`, separate from terminal sessions.
Launch from the intended Codex working directory.

This first adapter does not add durable message queues: queued steering or outgoing
messages can be lost on a crash; explicit Telegram rate limits receive bounded
retries; ambiguous delivery failures are logged and not automatically replayed.
Completed conversation history persists through pi, but Codex workers
are not restored after restart. Keep the process running to receive their results.
Ctrl+C stops polling and closes the pi session; it does not stop Codex workers.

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

## Direction

The pi prototype is restored without the custom terminal editor or header.
Telegram uses the pi SDK, retaining the same tools and model loop.
See [architecture](docs/architecture.md). The [selected logo](design/logo/SELECTION.md)
and original artwork are preserved.
