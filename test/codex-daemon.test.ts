import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { validateCodexConfig } from '../src/codex-daemon.js';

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
