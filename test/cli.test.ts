import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

function getState(args: string[] = [], settings = {}) {
  const agentDir = mkdtempSync(join(tmpdir(), 'meanwhile-cli-'));
  try {
    writeFileSync(join(agentDir, 'settings.json'), JSON.stringify(settings));
    const child = spawnSync(process.execPath, [
      '--import', 'tsx', 'src/cli.ts', '--mode', 'rpc', '--no-session', '--offline', ...args,
    ], {
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir,
        OPENAI_API_KEY: 'test-only', ANTHROPIC_API_KEY: 'test-only' },
      input: '{"id":"state","type":"get_state"}\n',
      encoding: 'utf8', timeout: 15_000,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, child.stderr);
    const state = child.stdout.trim().split('\n').map(line => JSON.parse(line))
      .find(message => message.id === 'state');
    assert.equal(state?.success, true);
    return state.data;
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
}

test('CLI respects the saved model instead of forcing Terra', () => {
  const state = getState([], {
    defaultProvider: 'anthropic', defaultModel: 'claude-sonnet-4-6',
  });
  assert.equal(state.model.provider, 'anthropic');
  assert.equal(state.model.id, 'claude-sonnet-4-6');
  assert.equal(state.thinkingLevel, 'medium');
});

test('CLI accepts explicit model and reasoning settings before the end-of-options marker', () => {
  const state = getState(['--provider', 'openai', '--model', 'gpt-6.1-sol', '--thinking', 'high', '--']);
  assert.equal(state.model.provider, 'openai');
  assert.equal(state.model.id, 'gpt-6.1-sol');
  assert.equal(state.thinkingLevel, 'high');
});

test('CLI accepts a different provider', () => {
  const state = getState(['--provider', 'anthropic', '--model', 'claude-sonnet-4-6']);
  assert.equal(state.model.provider, 'anthropic');
  assert.equal(state.model.id, 'claude-sonnet-4-6');
});

test('CLI respects per-model thinking defaults and explicit overrides', () => {
  const settings = {
    defaultProvider: 'openai', defaultModel: 'gpt-6.1-terra',
    defaultThinkingLevel: 'high',
    modelThinkingLevels: { 'openai/gpt-6.1-terra': 'off' },
  };
  assert.equal(getState([], settings).thinkingLevel, 'off');
  assert.equal(getState(['--thinking', 'low'], settings).thinkingLevel, 'low');
});
