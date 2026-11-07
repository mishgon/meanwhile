# Architecture

Meanwhile uses pi for the model loop, conversation persistence, steering, and
context management. Our extension provides Codex tools and delivers worker events
through pi custom messages.

Next, add Telegram as a headless UI through the pi SDK. Keep the terminal launcher
available for local testing and authentication, with the standard pi editor.
One allowed Telegram user will have one dedicated conversation.

Codex connections currently last for one process; restoring a pi conversation
does not restore its workers. Reconnection and remote execution are separate
follow-up changes. Build a custom runtime only when a concrete pi limitation
justifies it.
