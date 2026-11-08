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
  const before = chatState(first.session).messages;
  assert.equal(before.length, 2);
  const resumed = await fixture.open({ file: first.session.sessionManager.getSessionFile()! });
  await resumed.session.bindExtensions({});
  assert.deepEqual(chatState(resumed.session).messages, before);
  assert.equal(resumed.contexts.length, 0);
});
