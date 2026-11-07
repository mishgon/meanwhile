#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/lib/bin.js'));
const patch = fileURLToPath(new URL('../dsh/cordis.patch.yml', import.meta.url));
const child = spawn(process.execPath, [cli, 'web', '--patch', patch, ...process.argv.slice(2)], {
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
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
