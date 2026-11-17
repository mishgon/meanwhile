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
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi');
  t.after(() => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  });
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

test('coordinator readiness requires a model with configured auth', async () => {
  const { coordinatorReady } = await import('../src/runtime.js');
  const noModel = { model: undefined } as unknown as Parameters<typeof coordinatorReady>[0];
  assert.equal(coordinatorReady(noModel), false);
  const configured = { model: { provider: 'test' }, modelRuntime: { hasConfiguredAuth: () => true } } as unknown as
    Parameters<typeof coordinatorReady>[0];
  assert.equal(coordinatorReady(configured), true);
});

test('fresh desktop history stays in the app profile and resumes on restart', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { dirname, join } = await import('node:path');
  const { openChat } = await import('../src/runtime.js');
  const { close } = await import('./pi-fixture.js');
  const root = await mkdtemp(join(tmpdir(), 'meanwhile-sessions-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, 'pi');
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const agentDir = join(root, 'meanwhile');
  const first = await openChat(agentDir);
  const file = first.session.sessionManager.getSessionFile()!;
  assert.equal(dirname(file), join(agentDir, 'sessions', 'desktop'));
  first.session.sessionManager.appendMessage({ role: 'user', content: 'Remember this', timestamp: Date.now() });
  await close(first.session);
  const resumed = await openChat(agentDir);
  assert.equal(resumed.session.sessionManager.getSessionFile(), file);
  assert.deepEqual(chatState(resumed.session).messages, [{ role: 'user', text: 'Remember this' }]);
  await close(resumed.session);
});

test('existing desktop history continues at its SDK location across restarts', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { SessionManager } = await import('@earendil-works/pi-coding-agent');
  const { openChat } = await import('../src/runtime.js');
  const { close } = await import('./pi-fixture.js');
  const root = await mkdtemp(join(tmpdir(), 'meanwhile-legacy-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, 'pi');
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const agentDir = join(root, 'meanwhile');
  const legacy = SessionManager.create(join(agentDir, 'desktop'));
  legacy.appendMessage({ role: 'user', content: 'Existing history', timestamp: Date.now() });
  const file = legacy.getSessionFile();
  for (let i = 0; i < 2; i++) {
    const { session } = await openChat(agentDir);
    assert.equal(session.sessionManager.getSessionFile(), file);
    assert.deepEqual(chatState(session).messages, [{ role: 'user', text: 'Existing history' }]);
    await close(session);
  }
});


test('unrelated Pi sessions in a colliding legacy directory are not imported', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { dirname, join } = await import('node:path');
  const { SessionManager } = await import('@earendil-works/pi-coding-agent');
  const { openChat } = await import('../src/runtime.js');
  const { close } = await import('./pi-fixture.js');
  const root = await mkdtemp(join(tmpdir(), 'meanwhile-unrelated-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, 'pi');
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const agentDir = join(root, 'meanwhile');
  const legacyDir = SessionManager.create(join(agentDir, 'desktop')).getSessionDir();
  const unrelated = SessionManager.create(join(root, 'other-workspace'), legacyDir);
  unrelated.appendMessage({ role: 'user', content: 'Unrelated', timestamp: Date.now() });
  const { session } = await openChat(agentDir);
  assert.equal(dirname(session.sessionManager.getSessionFile()!), join(agentDir, 'sessions', 'desktop'));
  assert.deepEqual(chatState(session).messages, []);
  await close(session);
});
