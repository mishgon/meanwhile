import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';

const exec = promisify(execFile);

test('rejects an untrusted Codex archive before installing it', async t => {
  if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch)) return;
  const dir = await mkdtemp('/tmp/mwpackage-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const archive = join(dir, 'codex.tar.gz');
  await writeFile(archive, 'not an official archive');
  await assert.rejects(exec(process.execPath, ['scripts/prepare-codex.mjs'], {
    env: { ...process.env, MEANWHILE_CODEX_ARCHIVE: archive },
  }), /checksum does not match/);
});
