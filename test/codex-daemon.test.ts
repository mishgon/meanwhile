import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { codexExecutable, validateCodexConfig } from '../src/codex-daemon.js';

test('rejects database path overrides before starting the daemon', async t => {
  const home = await mkdtemp('/tmp/mwconfig-');
  t.after(() => rm(home, { recursive: true, force: true }));
  await validateCodexConfig(home);
  await writeFile(join(home, 'config.toml'), 'model = "example"\n');
  await validateCodexConfig(home);
  await writeFile(join(home, 'config.toml'), '"sqlite_\\u0068ome" = "/elsewhere"\n');
  await assert.rejects(validateCodexConfig(home), /sqlite_home/);
  await writeFile(join(home, 'config.toml'), '[profiles.test]\nsqlite_home = "/elsewhere"\n');
  await assert.rejects(validateCodexConfig(home), /sqlite_home/);
});

test('uses only the packaged Codex executable and reports when it is missing', async () => {
  const root = await mkdtemp('/tmp/mwruntime-');
  try {
    await assert.rejects(codexExecutable(root), /Codex runtime is missing/);
    await mkdir(join(root, 'bin'));
    const executable = join(root, 'bin', 'codex');
    await writeFile(executable, '#!/bin/sh\nexit 0\n');
    await chmod(executable, 0o755);
    assert.equal(await codexExecutable(root), executable);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
