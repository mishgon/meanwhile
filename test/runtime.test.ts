import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatMessage, chatState } from '../src/runtime.js';
import { createPi, settled } from './pi-fixture.js';

test('chat displays only user and assistant text, excluding hidden agent events and reasoning', () => {
  assert.deepEqual(chatMessage({ role: 'user', content: 'Hello' }), { role: 'user', text: 'Hello' });
  assert.deepEqual(chatMessage({ role: 'assistant', content: [
    { type: 'thinking', thinking: 'Private reasoning' },
    { type: 'toolCall', name: 'create_codex_session' },
    { type: 'text', text: 'Working on it' },
  ] }), { role: 'assistant', text: 'Working on it' });
  assert.equal(chatMessage({ role: 'custom', content: 'Worker report' }), undefined);
  assert.equal(chatMessage({ role: 'toolResult', content: 'Raw output' }), undefined);
});

test('desktop transcript restores persisted conversation without starting a new model turn', async t => {
  const fixture = await createPi(t);
  const first = await fixture.open();
  await first.session.bindExtensions({});
  const done = settled(first.session);
  await first.session.prompt('Hello');
  await done;
  const reply = first.session.agent.state.messages.find(message => message.role === 'assistant');
  assert.ok(reply?.role === 'assistant');
  first.session.sessionManager.appendMessage({
    ...reply, content: [], stopReason: 'aborted', errorMessage: 'Transport ended during cancellation',
  });
  const before = chatState(first.session).messages;
  assert.equal(before.length, 3);
  assert.deepEqual(before[2], { role: 'assistant', text: '', stopped: true });
  const resumed = await fixture.open({ file: first.session.sessionManager.getSessionFile()! });
  await resumed.session.bindExtensions({});
  assert.deepEqual(chatState(resumed.session).messages, before);
  assert.equal(resumed.contexts.length, 0);
});

test('desktop SDK respects saved provider, model and reasoning settings', async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { openChat } = await import('../src/runtime.js');
  const { close } = await import('./pi-fixture.js');
  const dir = await mkdtemp(join(tmpdir(), 'meanwhile-desktop-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'settings.json'), JSON.stringify({
    defaultProvider: 'openai', defaultModel: 'gpt-6.1-sol', defaultThinkingLevel: 'low',
  }));
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-only';
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  const { session, settingsManager } = await openChat(dir);
  try {
    assert.equal(session.model?.provider, 'openai');
    assert.equal(session.model?.id, 'gpt-6.1-sol');
    assert.equal(session.thinkingLevel, 'low');
    assert.deepEqual(chatState(session).messages, []);
  } finally {
    await close(session);
    await settingsManager.flush();
  }
});

test('aborted replies retain partial text and a stopped marker without exposing transport errors', () => {
  for (const text of ['', 'Partial answer']) {
    assert.deepEqual(chatMessage({
      role: 'assistant', content: [{ type: 'text', text }], stopReason: 'aborted',
      errorMessage: 'OpenAI Responses stream ended before a terminal response event',
    }), { role: 'assistant', text, stopped: true });
  }
  assert.equal(chatMessage({ role: 'assistant', content: [], stopReason: 'error' }), undefined);
});
