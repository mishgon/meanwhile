# Meanwhile architecture

Status: design for the rebuild, not an implemented runtime.

## Product and technology

One persistent conversation per user, initially through a private Telegram chat.
Meanwhile discusses goals and coordinates external agents. It does not inspect
projects or execute project commands itself. Unrelated tasks progress concurrently;
their results return without the user asking for them. The UI has no session menu.
Conversations have stable identifiers and owners, independent of process lifetime.
Initially admit one explicitly allowed Telegram user; keep conversation ownership
explicit so additional users cannot share history or worker access accidentally.

Use TypeScript with strict checking on a supported Node.js LTS release. This is
primarily asynchronous network coordination, not computation. Typed contracts and
the option to share types with a future web client favor TypeScript. Rust's resource
efficiency does not justify its extra implementation cost here; Python is viable
but offers no decisive advantage for this service. Language choice does not remove
model or network latency.

Start with one service process and SQLite. Use maintained libraries for Telegram,
model APIs, storage, and SSH where appropriate; choose and pin them in the CL that
introduces each dependency. No dependency on pi, DSH, LangGraph, or Codex internals.
Codex is the first external worker integration. Do not build a plugin framework.

## Components

```text
Telegram adapter → durable inbox → conversation runner → model adapter
                         ↑                 ↓
                  worker events       tool dispatch
                         ↑                 ↓
                         └── worker adapter ── external agent

conversation runner → durable outbox → Telegram adapter
```

These are modules in one process, not separate services.

- Telegram authenticates senders, saves input, and delivers output. It does not
  own conversation or model state.
- Storage owns history, pending input, outgoing deliveries, tool operations, and
  worker references. Related changes are committed in transactions.
- The runner serializes model activity within a conversation. Different
  conversations can run independently.
- Context assembly selects and formats history independently of storage and UI.
- The model adapter streams responses and tool calls and supports explicit
  sampling parameters and cancellation. Initially use LMRouter Chat Completions
  with Qwen's recommended sampling settings, including non-thinking mode.
- Worker adapters manage sessions, messages, events, interruption, questions, and
  reconnection. Tools may differ between harnesses; do not force them into a
  universal tool signature. Only worker adapters know their backend protocols.

## Execution

1. Persist incoming messages with source identifiers before acknowledging them.
   Redelivery of an identifier must not enqueue the same input twice.
2. Wake the runner. Persisted pending work is authoritative; in-memory wakeups are
   a latency optimization, not the sole record that something needs processing.
3. Build context and call the model. Save a completed assistant response and its
   tool operations before executing those operations.
4. Dispatch tools and persist their results before the next model request.
   Sending a task returns after submission, not after the worker finishes.
5. Incorporate pending input at the next safe boundary, preserving tool-call/result
   ordering. Prioritize user input over routine worker progress and bound batches
   so progress traffic cannot indefinitely delay the user.
6. When no tool calls or pending inputs remain, release the runner. A later event
   wakes it again. There is no model-visible wait tool.

Only one runner modifies a conversation at a time. Recheck pending work when
releasing it; scan for pending work on startup and periodically to recover missed
wakeups. New input is accepted during generation, then incorporated at the next
request/tool boundary rather than starting a competing generation. Network calls
have deadlines and cancellation. Worker completion never blocks that boundary.
Explicit cancellation can abort generation; stopping a worker is a separate action.

User messages retain the user role. Worker events are typed internal records.
Context assembly serializes relevant fields as JSON with explicit worker identity
and provenance, using roles supported by the provider. Treat them as external
input, not system instructions. The user sees Meanwhile's messages, not raw worker
events or tool calls. Interagent communication is English; user replies follow
the user's language.

## Persistence and recovery

Save complete history separately from model context. Keep worker host, directory,
session/turn identifiers, outstanding questions, and unfinished operations in
structured records. A summary must not be the only record of an active task.

Record an external operation before sending it and its confirmed result afterward.
A crash between these points leaves an unknown outcome. Reconcile with the external
system where possible; do not blindly repeat submissions. If reconciliation is
impossible, surface the uncertainty instead of silently duplicating work.

An outgoing-message queue prevents silent loss of pending delivery, but Telegram
acceptance followed by a crash before local confirmation can still be ambiguous.
Document the retry/duplicate tradeoff; do not promise exactly-once delivery.

Persist completed model steps. Interrupted generation can restart from committed
context; incomplete tool-call arguments must never execute. Initially deliver
completed messages, including intermediate updates, rather than token drafts.
This avoids partially delivered answers in the first recovery design.

On startup, restore pending input and output, reconcile unfinished operations, and
reconnect to workers. Backfill missed results when supported; otherwise report the
gap. Disconnection is not completion. The OS service manager restarts the process;
database recovery restores its work. Worker process lifetime must be independent
of a transient Meanwhile connection if work is to survive its restart.

## Context and observability

Build requests from instructions, a summary of older history, recent messages,
and relevant active work. Budget tokens including tool definitions and expected
output. Preserve complete tool-call/result groups. Start with recent history plus
summarization; no vector database is required.

Save summaries with the history boundary they cover and retain original history.
Context policy can evolve without changing transports or worker adapters.
Record request latency, token usage, tool timings, and operation identifiers.
Telemetry export is optional and does not define the runtime.

## Telegram and execution hosts

Use long polling without a public inbound endpoint. Persist accepted updates before
advancing the polling offset. Telegram's update retention is finite: local storage
protects received messages, not an unlimited backlog during downtime. Restrict
access by numeric Telegram user ID.

Local Codex sessions use App Server and a selected working directory. For remote
work, run Codex on the remote host and connect through SSH; a remote path is not a
local cwd. Configure allowed hosts and credentials outside model output. Persist
host identity with the worker reference and supervise remote workers independently
of the SSH connection. Verify supported App Server reconnection and backfill
behavior before promising recovery of every event.

Surface questions and approvals explicitly. Unsupported approvals must not become
permission, and worker text must not be treated as user consent.

## Implementation sequence

Each step is a PR or a short series of independently reviewable PRs.

1. Add the TypeScript service, SQLite migrations, Telegram allowlist and polling,
   and durable text input/output. Verify restart and redelivery behavior.
2. Add the model adapter, context assembly, and serialized runner. Test chat,
   input during generation, cancellation, and recovery with a fake provider;
   verify Qwen sampling against the real endpoint.
3. Add local Codex sessions and asynchronous results, then operation reconciliation,
   questions, approvals, and interruption in focused CLs. Test simultaneous user
   input and worker completion.
4. Add context compaction and supervised deployment. Exercise history growth and
   forced crashes around external effects before daily use.
5. Add SSH execution hosts after local recovery works. Test connection loss and
   remote process restart separately.

Acceptance scenario: coordinate two workers while discussing another task in the
same chat. Restart Meanwhile mid-task: the same conversation returns, results
arrive without prompting, and uncertain submissions are surfaced rather than
repeated. UI polish and additional transports follow this scenario.
