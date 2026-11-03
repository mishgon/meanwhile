#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { collieExtension, systemPrompt } from "./extension.js";

process.env.PI_CODING_AGENT_DIR ??= join(homedir(), ".collie");
const { main } = await import("@earendil-works/pi-coding-agent");
await main([
  ...process.argv.slice(2),
  "--provider", "openai-codex", "--model", "gpt-6.1-terra", "--thinking", "low",
  "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-context-files",
  "--tools", "create_codex_session,send_to_codex_session,wait",
  "--system-prompt", systemPrompt,
], { extensionFactories: [{ name: "collie", factory: collieExtension(process.cwd()) }] });
