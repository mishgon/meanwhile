import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changePreference, preferences } from '../src/desktop/preferences.js';
import { createPi, settled } from './pi-fixture.js';

test('model preferences validate available choices and persist through pi', async t => {
  const fixture = await createPi(t);
  const { session } = await fixture.open();
  await session.bindExtensions({});
  const before = session.model;
  await assert.rejects(changePreference(session, { provider: 'missing', model: 'missing' }), /not available/);
  assert.equal(session.model, before);
  const target = session.modelRuntime.getAvailableSnapshot().find(model => model.id === 'gpt-6.1-sol');
  assert.ok(target);
  await changePreference(session, { provider: target.provider, model: target.id });
  assert.equal(session.settingsManager.getDefaultModel(), target.id);
  assert.equal(session.settingsManager.getDefaultProvider(), target.provider);
  const choice = preferences(session).efforts[0];
  await changePreference(session, { effort: choice });
  assert.equal(session.thinkingLevel, choice);
  assert.equal(session.settingsManager.getDefaultThinkingLevel(), choice);
  await assert.rejects(changePreference(session, { effort: 'invalid' }), /not supported/);
  assert.equal(session.thinkingLevel, choice);
});

test('model preferences cannot change during a reply', async t => {
  const fixture = await createPi(t);
  let release!: () => void;
  let started!: () => void;
  const generating = new Promise<void>(resolve => { started = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  const { session } = await fixture.open({ reply: async () => {
    started();
    await hold;
    return [{ type: 'text', text: 'Done' }];
  } });
  await session.bindExtensions({});
  const done = settled(session);
  const prompt = session.prompt('Hello');
  await generating;
  try {
    await assert.rejects(changePreference(session, { effort: 'low' }), /current reply/);
  } finally {
    release();
    await prompt;
    await done;
  }
});
