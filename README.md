# Meanwhile

Meanwhile is one long-lived conversation for discussing and delegating unrelated
activities to independent agents. The user can move on to another topic while
agents work. This prototype is a macOS desktop chat built with Electron and pi's
agent SDK. Codex workers run independently of the window.

## Run

Development requires Node.js 22.19+ on an Apple Silicon or Intel Mac.
On first launch, connect ChatGPT in the browser when prompted. Sign in to Codex
when you first delegate work. Meanwhile keeps coordinator model settings and
credentials in `~/.meanwhile`, separate from its Codex worker profile in
`~/.meanwhile/codex/` and your personal Codex profile. Existing coordinator
provider settings and credentials continue to work.

```sh
npm ci
npm run prepare:codex
npm start
```

To build a standalone application on your Mac:

```sh
npm run package
open release/Meanwhile-darwin-arm64/Meanwhile.app
```

Use `darwin-x64` instead on an Intel Mac. Packaging downloads and verifies the
official Codex 0.169.0 package for the build machine's architecture. The app
includes Codex and its own runtime; Codex does not require Node.js or a separate
installation. The Codex package is about 164 MB compressed and 419 MB unpacked
on Apple Silicon. Its Apache 2.0 license and bundled third-party notices are
included in the application.
The local build is not notarized for public distribution.

For repeat builds, set `MEANWHILE_CODEX_ARCHIVE` to a previously downloaded
official package archive. The same pinned SHA-256 is checked before use.

The chat automatically resumes on launch while saved workers reconnect in the background. Its history lives under
`~/.meanwhile/sessions/`, associated with the fixed `~/.meanwhile/desktop` directory.
Existing desktop conversations continue in their original Pi session directory (under
`~/.pi/agent/sessions/` by default). That workspace is an application location, not a
worker's project directory.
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
