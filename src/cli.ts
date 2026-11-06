#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { meanwhileExtension, systemPrompt } from './extension.js';

process.env.PI_CODING_AGENT_DIR ??= join(homedir(), '.meanwhile');
const { main, SettingsManager } = await import('@earendil-works/pi-coding-agent');
const settings = SettingsManager.create(process.cwd(), process.env.PI_CODING_AGENT_DIR,
  { projectTrusted: false });
if (settings.getGlobalSettings().quietStartup === undefined) {
  settings.setQuietStartup('header');
  await settings.flush();
}
const args = process.argv.slice(2);
const separator = args.indexOf('--');
const enforced = [
  '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files',
  '--tools', 'create_codex_session,send_to_codex_session,answer_codex_questions',
  '--system-prompt', systemPrompt,
];
// Keep enforced options before the user's end-of-options marker.
const launchArgs = separator < 0 ? [...args, ...enforced]
  : [...args.slice(0, separator), ...enforced, ...args.slice(separator)];
await main(launchArgs, {
  extensionFactories: [{ name: 'meanwhile', factory: meanwhileExtension(process.cwd()) }],
});
