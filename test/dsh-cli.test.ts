import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

function run(...args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/dsh-cli.ts', ...args], {
    encoding: 'utf8', timeout: 10_000,
  });
}

test('web launcher explains foreground lifetime and rejects network exposure flags', () => {
  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Closing the browser leaves agents running/);
  const remote = run('--host', '0.0.0.0');
  assert.notEqual(remote.status, 0);
  assert.match(remote.stderr, /Unknown option/);
  for (const port of ['-1', '65536', '12.5', 'no']) {
    const invalid = run('--port', port);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /Port must be|ambiguous/);
  }
});
