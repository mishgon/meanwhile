import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { systemPrompt } from '../src/extension.js';
import { close, createPi, settled } from './pi-fixture.js';
import { createServer } from './server.js';

const answer = (id: string, text: string) => ({ type: 'agentMessage', id, text, phase: 'final_answer' });

test('the coordinator exposes only its tools and does not load project context', async t => {
  const fixture = await createPi(t);
  const { session, loader } = await fixture.open();
  assert.deepEqual(session.getActiveToolNames().sort(), ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session']);
  assert.ok(session.systemPrompt.startsWith(systemPrompt));
  assert.ok(!session.systemPrompt.includes('SECRET_PROJECT_INSTRUCTIONS'));
  assert.ok(!session.systemPrompt.includes('You are a coding assistant'));
  const tools = loader.getExtensions().extensions.flatMap(extension => [...extension.tools.values()]);
  assert.equal(tools.length, 3);

});

test('creating a worker persists its ID in the conversation', { timeout: 5000 }, async t => {
  const fixture = await createPi(t);
  const { session } = await fixture.open({ reply: (_context, call) => call === 1
    ? [{ type: 'toolCall', id: 'c1', name: 'create_codex_session', arguments: {} }]
    : [{ type: 'text', text: 'Created' }] });
  await session.bindExtensions({});
  await session.prompt('Create a worker');
  const disk = SessionManager.open(session.sessionManager.getSessionFile()!);
  assert.ok(disk.getBranch().some(entry => entry.type === 'custom' &&
    entry.customType === 'codex_session' && JSON.stringify(entry.data) === '{"session_id":"s1","storage":"isolated"}'));
});

test('restoring routes old and isolated workers to their own servers', async t => {
  const fixture = await createPi(t);
  const legacy = await createServer(t);
  const { session } = await fixture.open({ sessionIds: ['old'], isolatedIds: ['new'], legacyServer: legacy });
  await session.bindExtensions({});
  assert.ok(legacy.requests.some(r => r.method === 'thread/resume' && r.params?.threadId === 'old'));
  assert.ok(fixture.server.requests.some(r => r.method === 'thread/resume' && r.params?.threadId === 'new'));
  assert.ok(!legacy.requests.some(r => r.params?.threadId === 'new'));
  assert.ok(!fixture.server.requests.some(r => r.params?.threadId === 'old'));
});

test('worker messages wake pi and user steering is accepted during its reply', { timeout: 5000 }, async t => {
  const fixture = await createPi(t);
  let entered!: () => void;
  let release!: () => void;
  const streaming = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const { session, contexts } = await fixture.open({ sessionIds: ['s1'], reply: async (_context, call) => {
    if (call === 2) { entered(); await held; }
    return [{ type: 'text', text: 'Update' }];
  } });
  await session.bindExtensions({});
  assert.equal(contexts.length, 0);
  await session.prompt('An unrelated question');
  fixture.server.notify('item/completed', { threadId: 's1', item: answer('m1', 'First report') });
  await streaming;
  await session.prompt('Change of plan', { streamingBehavior: 'steer' });
  fixture.server.notify('item/completed', { threadId: 's1', item: answer('m2', 'Final report') });
  await fixture.server.flush();
  const done = settled(session);
  release();
  await done;
  assert.match(contexts.at(-1)!, /Change of plan/);
  assert.match(contexts.at(-1)!, /Final report/);
  const reports = session.messages.filter(m => m.role === 'custom');
  assert.equal(reports.length, 2);
  assert.ok(reports.every(m => m.role === 'custom' && !m.display));
  const messages = JSON.parse(contexts.at(-1)!).messages as Array<{ role: string; content: unknown }>;
  assert.equal(messages.find(m => JSON.stringify(m.content).includes('Final report'))?.role, 'user');
  const count = contexts.length;
  fixture.server.notify('item/completed', { threadId: 's1', item: answer('late', 'Late report') });
  await close(session);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(contexts.length, count);
  assert.ok(!JSON.stringify(session.messages).includes('Late report'));
});

test('Codex questions can be answered through the coordinator tool', { timeout: 5000 }, async t => {
  const fixture = await createPi(t);
  const { session } = await fixture.open({ sessionIds: ['s1'], reply: (_context, call) => call === 1
    ? [{ type: 'toolCall', id: 'a1', name: 'answer_codex_questions', arguments: {
      session_id: 's1', request_id: 'q1', answers: { scope: { answers: ['Meanwhile'] } },
    } }] : [{ type: 'text', text: 'Answered' }] });
  await session.bindExtensions({});
  const done = settled(session);
  fixture.server.notify('item/tool/requestUserInput', { threadId: 's1', isBlocking: true, questions: [{
    id: 'scope', header: 'Scope', question: 'Which project?', isOther: true, isSecret: false, options: null,
  }] }, 'q1');
  await done;
  await fixture.server.flush();
  assert.deepEqual(fixture.server.replies, [{ id: 'q1', result: { answers: { scope: { answers: ['Meanwhile'] } } } }]);
  const result = session.messages.find(m => m.role === 'toolResult' && m.toolCallId === 'a1');
  assert.ok(result?.role === 'toolResult');
  assert.equal(result.isError, false);
  assert.deepEqual(result.content, [{ type: 'text', text: '{"error":null}' }]);
});

test('startup collects all worker reports before calling the model and reopening is quiet', { timeout: 5000 }, async t => {
  const fixture = await createPi(t);
  fixture.server.responses.set('thread/turns/list', params => ({ data: [{
    id: 't1', status: 'completed', items: [answer(`${params?.threadId}-m1`, `Report ${params?.threadId}`)],
  }], nextCursor: null }));
  const first = await fixture.open({ sessionIds: ['s1', 's2'] });
  const done = settled(first.session);
  await first.session.bindExtensions({});
  await done;
  assert.equal(first.contexts.length, 1);
  assert.match(first.contexts[0], /Report s1/);
  assert.match(first.contexts[0], /Report s2/);
  const file = first.session.sessionManager.getSessionFile()!;
  await close(first.session);
  const second = await fixture.open({ file });
  await second.session.bindExtensions({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(second.contexts.length, 0);
  assert.equal(second.session.messages.filter(m => m.role === 'custom').length, 2);
  await close(second.session);
  fixture.server.responses.set('thread/turns/list', () => ({ data: [{
    id: 't2', status: 'completed', items: [answer('new', 'Missed report')],
  }], nextCursor: null }));
  const third = await fixture.open({ file });
  const caughtUp = settled(third.session);
  await third.session.bindExtensions({});
  await caughtUp;
  assert.equal(third.contexts.length, 1);
  assert.equal(third.session.messages.filter(m => m.role === 'custom').length, 4);
  const disk = SessionManager.open(file);
  assert.ok(disk.getBranch().some(entry => entry.type === 'custom_message' &&
    JSON.stringify(entry.details).includes('s1:item:new')));
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 0);
});

test('a failed worker restore does not hide reports from other workers', { timeout: 5000 }, async t => {
  const fixture = await createPi(t);
  fixture.server.responses.set('thread/resume', params => ({ thread: {
    id: params?.threadId === 'bad' ? 'wrong' : params?.threadId,
  } }));
  fixture.server.responses.set('thread/turns/list', () => ({ data: [{
    id: 't1', status: 'completed', items: [answer('m1', 'Good report')],
  }], nextCursor: null }));
  const { session, contexts } = await fixture.open({ sessionIds: ['bad', 'good'] });
  const done = settled(session);
  await session.bindExtensions({});
  await done;
  assert.equal(contexts.length, 1);
  assert.match(contexts[0], /Good report/);
  assert.match(contexts[0], /Could not restore Codex session/);
});

test('resume reports changed failures per stage and resets failures after recovery', { timeout: 5000 }, async t => {
  const fixture = await createPi(t);
  let file: string | undefined;
  for (const [stage, failure, expectedCalls] of [
    ['connect', 'first failure', 1], ['connect', 'first failure', 0],
    ['connect', 'changed failure', 1], ['connect', null, 0],
    ['connect', 'changed failure', 1], ['connect', 'changed failure', 0],
    ['history', 'changed failure', 1], ['history', 'changed failure', 0],
    ['connect', 'changed failure', 1], ['history', 'changed failure', 0],
    ['history', null, 0], ['history', 'changed failure', 1],
  ] as const) {
    const { session, contexts } = await fixture.open({ file, sessionIds: file ? [] : ['s1'],
      configureCodex: codex => {
        if (!failure) return;
        const fail = async () => { throw new Error(failure); };
        if (stage === 'connect') codex.resume = fail;
        else codex.syncHistory = fail;
      },
    });
    const done = expectedCalls ? settled(session) : undefined;
    await session.bindExtensions({});
    await done;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(contexts.length, expectedCalls);
    file = session.sessionManager.getSessionFile()!;
    await close(session);
  }
});

test('two deferred worker requests survive sign-in and are created once', { timeout: 5000 }, async t => {
  const { WorkerAccess } = await import('../src/worker-access.js');
  const fixture = await createPi(t);
  let signedIn = false;
  let required = 0;
  const { mkdir } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const secondDir = join(fixture.cwd, 'second');
  await mkdir(secondDir);
  let next = 0;
  fixture.server.responses.set('thread/start', () => ({ thread: { id: `deferred-${++next}` } }));
  const access = new WorkerAccess(async () => signedIn ? 'signed-in' : 'signed-out', () => { required++; }, () => {});
  const { session } = await fixture.open({ workerAccess: access, reply: (_context, call) => call === 1
    ? [
      { type: 'toolCall', id: 'first', name: 'create_codex_session', arguments: { cwd: fixture.cwd } },
      { type: 'toolCall', id: 'second', name: 'create_codex_session', arguments: { cwd: secondDir } },
    ] : [{ type: 'text', text: 'Waiting' }] });
  await session.bindExtensions({});
  await session.prompt('Create two workers');
  assert.equal(required, 2);
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 0);
  assert.equal(session.sessionManager.getBranch().filter(entry => entry.type === 'custom' && entry.customType === 'worker_intent').length, 2);
  signedIn = true;
  const done = settled(session);
  await access.signedIn();
  await done;
  assert.deepEqual(fixture.server.requests.filter(r => r.method === 'thread/start').map(r => r.params?.cwd), [fixture.cwd, secondDir]);
  const continuations = JSON.stringify(session.sessionManager.getBranch());
  assert.match(continuations, /first/);
  assert.match(continuations, /second/);
  assert.ok(continuations.includes(fixture.cwd));
  assert.ok(continuations.includes(secondDir));
  await access.signedIn();
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 2);
  const file = session.sessionManager.getSessionFile()!;
  await close(session);
  const resumed = await fixture.open({ file, workerAccess: access });
  await resumed.session.bindExtensions({});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 2);
});


test('restart resumes a saved request when worker login already completed', { timeout: 5000 }, async t => {
  const { WorkerAccess } = await import('../src/worker-access.js');
  const fixture = await createPi(t);
  let signedIn = false;
  let requested = 0;
  const access = new WorkerAccess(async () => signedIn ? 'signed-in' : 'signed-out', () => {
    requested++;
    if (signedIn) void access.signedIn();
  }, () => {});
  const first = await fixture.open({ workerAccess: access, reply: (_context, call) => call === 1
    ? [{ type: 'toolCall', id: 'saved', name: 'create_codex_session', arguments: {} }]
    : [{ type: 'text', text: 'Waiting' }] });
  await first.session.bindExtensions({});
  await first.session.prompt('Delegate');
  const file = first.session.sessionManager.getSessionFile()!;
  await close(first.session);
  signedIn = true;
  const resumed = await fixture.open({ file, workerAccess: access });
  const done = settled(resumed.session);
  await resumed.session.bindExtensions({});
  await done;
  assert.equal(requested, 2);
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 1);
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/resume').length, 0);
  await access.signedIn();
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 1);
});

test('a stalled worker account check does not block restored chat', { timeout: 5000 }, async t => {
  const { WorkerAccess } = await import('../src/worker-access.js');
  const fixture = await createPi(t);
  const signedOut = new WorkerAccess(async () => 'signed-out', () => {}, () => {});
  const first = await fixture.open({ workerAccess: signedOut, reply: (_context, call) => call === 1
    ? [{ type: 'toolCall', id: 'saved', name: 'create_codex_session', arguments: {} }]
    : [{ type: 'text', text: 'Waiting' }] });
  await first.session.bindExtensions({});
  await first.session.prompt('Delegate');
  const file = first.session.sessionManager.getSessionFile()!;
  await close(first.session);
  const stalled = new WorkerAccess(() => new Promise(() => {}), () => { void stalled.status(); }, () => {});
  const resumed = await fixture.open({ file, workerAccess: stalled });
  await resumed.session.bindExtensions({});
  await resumed.session.prompt('Discuss something else');
  assert.equal(resumed.contexts.length, 1);
  assert.equal(fixture.server.requests.filter(r => r.method === 'thread/start').length, 0);
});
