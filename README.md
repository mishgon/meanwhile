# Meanwhile

Meanwhile is one long-lived conversation for discussing and delegating unrelated
activities to independent agents. The user can move on to another topic while
agents work. This prototype is a macOS desktop chat built with Electron and pi's
agent SDK. Codex workers run independently of the window.

## Run

Development requires Node.js 22.19+ and Codex CLI (0.169.0 or later).
On first launch, sign in to Codex through the browser when prompted. Meanwhile
keeps this Codex profile, including its credentials and settings, in
`~/.meanwhile/codex/`, separately from your personal Codex profile. The
coordinator uses its own model settings and credentials in `~/.meanwhile`.
On a clean installation, configure the coordinator separately using Pi (this
fallback requires Node.js):

```sh
PI_CODING_AGENT_DIR="$HOME/.meanwhile" npx @earendil-works/pi-coding-agent
```

Run `/login` in Pi, select a provider, then exit and reopen Meanwhile. Existing
coordinator credentials continue to work.

```sh
npm ci
npm start
```

To build a standalone application on your Mac:

```sh
npm run package
open release/Meanwhile-darwin-arm64/Meanwhile.app
```

Use `darwin-x64` instead on an Intel Mac. The application includes its own runtime;
it does not need Node.js installed. Codex CLI is still required. The local build
is not notarized for public distribution.

The chat automatically resumes on launch. Its history lives under
`~/.meanwhile/sessions/`, associated with the fixed `~/.meanwhile/desktop` directory.
That directory is an application location, not a worker's project directory.
`PI_CODING_AGENT_DIR` overrides the data root when launching from a shell.
Previous terminal conversations remain on disk but are not imported into this
new desktop conversation. The application menu opens the settings folder.

Enter sends; Shift+Enter inserts a newline. Text can be selected and copied
normally. New messages can be sent while Meanwhile or its workers are running.
Closing the window or quitting disconnects Meanwhile; workers may continue in
the Codex daemon. Reopen
the app to resume the conversation and collect new reports.

Use the paperclip below the message to attach files. Meanwhile copies each file
into its own directory under `~/.meanwhile/attachments/`, preserving the original
filename. Sending includes the name, copied path and working directory in the
conversation so the coordinator can launch a worker there. Files can be sent
without accompanying text. Removing a chip only removes it from the draft;
local copies remain available on disk. Unsent attachment selections are not
restored when the app restarts.

For example: “Ask two agents to independently explain this repository's
architecture, then compare their answers.” Include the repository path.

## How it works

The renderer displays user and assistant text, formatted as sanitized Markdown.
Tool calls, reasoning and raw worker reports stay out of the UI. A sandboxed
preload exposes a small IPC interface; the pi session runs in a separate Electron
utility process. It uses pi's persistence, model streaming, steering and extension
APIs. There is no separate conversation database or custom model loop.

Meanwhile has three tools:

- `create_codex_session`: create a Codex session in an explicit `cwd`, or a fresh
  empty directory under `~/.meanwhile/workspaces/`. Workspaces survive exit.
- `send_to_codex_session`: start or steer a turn; return on acceptance.
- `answer_codex_questions`: answer all questions in a pending Codex request.

Worker messages arrive as hidden pi custom messages. They steer an active run or
start a new one when Meanwhile is idle. The model has no file or shell tools;
project instructions, skills, MCP and other extensions are not loaded into it.
Codex workers use their own project context and configured sandbox policy.

On resume, Meanwhile reattaches to saved worker IDs and catches up on their
history. Saved message IDs prevent duplicate delivery. Without new reports or
changed restoration errors, opening the conversation does not call the model.
A history-read failure leaves the attached worker usable and retries next time.
A live connection failure currently requires restarting Meanwhile. Workers created
before the separate profile was introduced still use their original Codex home
and remain visible in personal Codex history; they are not moved automatically.

Worker permission requests are rejected and reported; granting permissions,
interrupting workers, SSH hosts and recovery of old conversation formats are not
implemented. Codex may not retain empty sessions before their first message.

## Development

```sh
npm run check
npm test
npm run build
```

Tests use a local mock Codex server and pi's real SDK without a model login.
CI runs the same checks. `npm start` builds and launches Electron; the linked
`meanwhile` command also opens the desktop application after a build.

The [selected logo](design/logo/SELECTION.md) and its original artwork are preserved
in `design/logo/`.
