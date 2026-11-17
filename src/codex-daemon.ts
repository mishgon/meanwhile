import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

export function codexHome(agentDir: string): string {
  return join(agentDir, 'codex');
}

export async function daemonUrl(agentDir: string, legacy = false): Promise<string> {
  const exec = promisify(execFile);
  const home = codexHome(agentDir);
  const env = legacy ? process.env : { ...process.env, CODEX_HOME: home, CODEX_SQLITE_HOME: home };
  if (!legacy) await mkdir(home, { recursive: true, mode: 0o700 });
  const options = { timeout: 15_000, env };
  const override = legacy ? [] : ['-c', `sqlite_home=${JSON.stringify(home)}`];
  await exec('codex', ['app-server', 'daemon', 'start', ...override], options);
  const { stdout } = await exec('codex', ['app-server', 'daemon', 'version'], options);
  const info = JSON.parse(stdout) as { status?: string; socketPath?: string };
  if (info.status !== 'running' || typeof info.socketPath !== 'string') {
    throw new Error('Codex daemon is unavailable');
  }
  return `ws+unix://${info.socketPath}:/`;
}
