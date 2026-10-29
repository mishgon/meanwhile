# Collie design decisions

## Product and runtime

Collie shares the user's overview of parallel agent sessions and helps decide and
send their next prompts. It acts as a co-user: it sees the conversation and the
managed sessions' messages, not their repositories or hidden internal context.

Use TypeScript with the ordinary pi SDK and its terminal UI, through public APIs.
Reuse pi's model loop, conversation management, and steering. Do not fork pi or
introduce LangGraph, a custom agent loop, or a model-facing `wait` tool. Disable
coding tools and automatic project-context, skill, and unrelated extension loading
for the Collie agent. The exact SDK configuration must be verified during integration.

User messages use pi's normal input/steering path. Deliver managed-agent messages
through pi's message API: steer the active run at its supported boundary, or trigger
a new run when idle. A run ends when pi has no pending work; this does not mean all
managed agents have finished. Normal assistant output goes to the user. There is
no separate tool for sending a message to the user.

Collie is a foreground terminal process, not a background service. The desired
Codex arrangement is independently running sessions through Codex App Server,
allowing work to survive a Collie exit and reconnection later. Transport, process
ownership, event recovery, and restart behavior still require an integration
experiment; they are not implemented or guaranteed by this foundation.

GLM 5.3 is the selected Collie model. Exact model identifier, provider endpoint,
pi compatibility, and provider terms still need verification before integration.

## Managed-session tools

| Tool                      | Intended capability                                                        |
| ------------------------- | -------------------------------------------------------------------------- |
| `create_codex_session`    | Create a managed Codex session.                                            |
| `send_to_codex_session`   | Send an ordinary prompt, steer ongoing work, or answer a pending question. |
| `interrupt_codex_session` | Interrupt ongoing work in a session.                                       |
| `list_codex_sessions`     | List the sessions Collie manages and their state.                          |

Use `session_id` consistently. `send_to_codex_session` should distinguish an
explicit reply to a pending request (for example, through `reply_to`) from a new
message. Permission approvals must remain explicit typed decisions; an unrelated
prompt must never implicitly approve an action. Final tool schemas depend on the
verified Codex protocol. Other agent types may need their own tools; do not build a
generic adapter framework before a second concrete integration needs one.

No history-reading tool is planned initially; Collie can ask a session for a recap.
Async interactions, interruption, pending questions, and delivery across busy/idle
boundaries are core acceptance scenarios for the eventual product.

## Training boundary

The existing Decomposer training repository remains Python. Its LangGraph harness
is not the product runtime. Refactoring training to exercise the same Collie runtime
can be planned later, without maintaining a second implementation of its behavior.

Do not use Codex traces for training. Collie traces containing Codex responses are
also excluded. Future collection/export and training datasets need an explicitly
designed provenance and provider-permission policy; none is implemented here.
