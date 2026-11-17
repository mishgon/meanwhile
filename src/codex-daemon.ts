import { execFile } from 'node:child_process';
import { access, mkdir, readFile, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';
import { promisify } from 'node:util';

export function codexHome(agentDir: string): string {
  return join(agentDir, 'codex');
}

export async function codexExecutable(root = fileURLToPath(new URL('../dist/codex/', import.meta.url))): Promise<string> {
  const executable = join(root, 'bin', 'codex');
  try {
    await access(executable, constants.X_OK);
  } catch {
    throw new Error('The bundled Codex runtime is missing or not executable. Reinstall Meanwhile.');
  }
  return executable;
}

export async function validateCodexConfig(home: string): Promise<void> {
  let contents: string;
  try {
    contents = await readFile(join(home, 'config.toml'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const containsOverride = (value: unknown): boolean => !!value && typeof value === 'object' &&
    Object.entries(value).some(([key, child]) => key === 'sqlite_home' || containsOverride(child));
  if (containsOverride(parse(contents))) {
    throw new Error('Remove sqlite_home from the Meanwhile Codex profile config to keep sessions isolated.');
  }
}

export async function daemonUrl(agentDir: string, legacy = false, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const exec = promisify(execFile);
  const executable = await codexExecutable();
  const home = codexHome(agentDir);
  const env = legacy ? process.env : { ...process.env, CODEX_HOME: home, CODEX_SQLITE_HOME: home };
  if (!legacy) await mkdir(home, { recursive: true, mode: 0o700 });
  const options = { timeout: 15_000, env, signal };
  if (!legacy) {
    await validateCodexConfig(home);
    signal?.throwIfAborted();
    const { stdout } = await exec(executable, ['app-server', '--print-startup-config'], options);
    const startup = JSON.parse(stdout) as { configRequirements?: { requirements?: { sqliteHome?: unknown } | null } };
    if (!startup.configRequirements || !Object.hasOwn(startup.configRequirements, 'requirements')) {
      throw new Error('Cannot verify Codex managed requirements for isolation.');
    }
    const requirements = startup.configRequirements.requirements;
    if (requirements && !Object.hasOwn(requirements, 'sqliteHome')) {
      throw new Error('Cannot verify the managed Codex SQLite location.');
    }
    if (requirements?.sqliteHome != null) {
      throw new Error('Managed sqlite_home prevents an isolated Meanwhile Codex profile.');
    }
  }
  signal?.throwIfAborted();
  await exec(executable, ['app-server', 'daemon', 'start'], options);
  const { stdout } = await exec(executable, ['app-server', 'daemon', 'version'], options);
  const info = JSON.parse(stdout) as { status?: string; socketPath?: string };
  if (info.status !== 'running' || typeof info.socketPath !== 'string') {
    throw new Error('Codex daemon is unavailable');
  }
  if (!legacy) {
    const expected = join(await realpath(home), 'app-server-control', 'app-server-control.sock');
    if (info.socketPath !== expected) {
      throw new Error('Codex daemon socket is outside the Meanwhile profile.');
    }
  }
  return `ws+unix://${info.socketPath}:/`;
}
