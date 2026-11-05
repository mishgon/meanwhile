import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('CLI selects the current ChatGPT provider without credentials', () => {
  const agentDir = mkdtempSync(join(tmpdir(), 'meanwhile-cli-'));
  try {
    const child = spawnSync(process.execPath, [
      '--import', 'tsx', 'src/cli.ts', '--mode', 'rpc', '--no-session', '--offline',
    ], {
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, OPENAI_API_KEY: '' },
      input: '{"id":"state","type":"get_state"}\n',
      encoding: 'utf8', timeout: 15_000,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, child.stderr);
    const state = child.stdout.trim().split('\n').map(line => JSON.parse(line))
      .find(message => message.id === 'state');
    assert.equal(state?.success, true);
    assert.equal(state.data.model.provider, 'openai');
    assert.equal(state.data.model.id, 'gpt-6.1-terra');
    assert.equal(state.data.thinkingLevel, 'low');
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});
