#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  help: { type: 'boolean', short: 'h' },
  'no-open': { type: 'boolean' },
  port: { type: 'string', default: '3080' },
} });
if (values.help) {
  console.log('Meanwhile — a local chat for managing agents.\n\nUsage: meanwhile [--no-open] [--port 3080]\n\nCtrl+C stops the server. Closing the browser leaves agents running.');
  process.exit(0);
}
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 24 || (major === 24 && minor < 9)) {
  console.error('Meanwhile requires Node.js 24.9 or newer.');
  process.exit(1);
}
if (!/^\d+$/.test(values.port) || Number(values.port) > 65535) {
  console.error('Port must be an integer from 0 to 65535. Use 0 to choose a free port.');
  process.exit(1);
}

const cli = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/lib/bin.js'));
const patch = fileURLToPath(new URL('../dsh/cordis.patch.yml', import.meta.url));
const child = spawn(process.execPath, [
  cli, 'web', '--patch', patch, '--host', '127.0.0.1', '--port', values.port,
  ...values['no-open'] ? ['--no-open'] : [],
], {
  stdio: 'inherit',
  env: { ...process.env, DSH_HOME: process.env.DSH_HOME ?? `${homedir()}/.meanwhile/dsh` },
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
});
