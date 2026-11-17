import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Codex, type CodexEvent } from '../src/codex.js';
import { Rpc } from '../src/rpc.js';
import { createServer } from './server.js';

async function restore(codex: Codex, sessionId: string, delivered: string[] = []) {
  await codex.resume(sessionId, delivered);
  await codex.syncHistory(sessionId);
}

test('delivers messages, tracks turns, and reports failures without duplicate completion', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  let disconnected!: () => void;
  const disconnect = new Promise<void>((resolve) => { disconnected = resolve; });
  const codex = new Codex('/workspace', (event) => {
    events.push(event);
    if (event.type === 'codex_error' && event.message.includes('disconnected')) disconnected();
  }, server.url);
  t.after(() => codex.close());
  const first = await codex.create('/tmp');
  const second = await codex.create('/tmp');
  const settings = server.requests.find(r => r.method === 'thread/start')!.params!;
  for (const override of ['sandbox', 'approvalPolicy', 'approvalsReviewer']) {
    assert.equal(Object.hasOwn(settings, override), false);
  }
  await codex.send(first, 'start');
  await codex.send(second, 'start');
  await codex.send(first, 'change direction');
  assert.equal(server.requests.at(-1)?.method, 'turn/start');
  assert.equal(server.requests.at(-1)?.params?.expectedTurnId, undefined);
  await Promise.all([codex.send(first, 'one update'), codex.send(first, 'another update')]);
  server.notify('item/completed', { threadId: second, item: { type: 'agentMessage', text: 'second first', phase: 'commentary' } });
  server.notify('item/completed', { threadId: first, item: { type: 'agentMessage', text: 'first done', phase: 'final_answer' } });
  server.notify('item/completed', { threadId: 'unowned', item: { type: 'agentMessage', text: 'ignore' } });
  server.notify('item/completed', { threadId: first, item: { type: 'commandExecution', output: 'ignore' } });
  server.notify('turn/completed', { threadId: first, turn: { id: 't1', status: 'completed' } });
  await server.flush();
  assert.deepEqual(events, [
    { type: 'codex_message', session_id: second, message: 'second first', phase: 'commentary' },
    { type: 'codex_message', session_id: first, message: 'first done', phase: 'final_answer' },
  ]);
  await codex.send(first, 'new task');
  assert.equal(server.requests.at(-1)?.method, 'turn/start');
  server.notify('turn/completed', { threadId: first, turn: { id: 't3', status: 'completed' } });
  server.notify('turn/completed', { threadId: second, turn: { id: 't2', status: 'failed', error: { message: 'Worker failed' } } });
  server.notify('item/commandExecution/requestApproval', { threadId: first }, 99);
  await server.flush();
  assert.equal(events.length, 5);
  assert.match(events[2].type === 'codex_error' ? events[2].message : '', /without a final answer/);
  assert.equal(events[3].type === 'codex_error' ? events[3].message : '', 'Worker failed');
  assert.match(events[4].type === 'codex_error' ? events[4].message : '', /request rejected/);
  assert.equal(server.replies[0].error?.code, -32601);
  await assert.rejects(codex.send('unknown', 'hello'), /Unknown session/);
  server.disconnect();
  await disconnect;
  await assert.rejects(codex.send(first, 'hello'), /closed/);
});

test('closed clients ignore late events and cannot reconnect', async (t) => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  const codex = new Codex('/workspace', event => events.push(event), server.url);
  const id = await codex.create('/tmp');
  server.notify('item/completed', { threadId: id, item: { type: 'agentMessage', text: 'late' } });
  await codex.close();
  assert.deepEqual(events, []);
  await assert.rejects(codex.create('/tmp'), /closed/);
});

test('answers complete requests once and rejects wrong, resolved, and disconnected requests', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  const codex = new Codex('/workspace', event => events.push(event), server.url);
  t.after(() => codex.close());
  const first = await codex.create('/tmp');
  const second = await codex.create('/tmp');
  await codex.send(first, 'start');
  const questions = ['scope', 'style'].map(id => ({
    id, header: id, question: `Choose ${id}`, isOther: true, isSecret: false,
    options: [{ label: 'Default', description: 'Use the default' }],
  }));
  const answers = { scope: { answers: ['Meanwhile'] }, style: { answers: ['Default'] } };
  server.notify('item/tool/requestUserInput', { threadId: first, turnId: 't1', questions, isBlocking: true }, 42);
  server.notify('item/tool/requestUserInput', { threadId: second, questions, isBlocking: false }, '42');
  await server.flush();
  assert.deepEqual(events[0], {
    type: 'codex_questions', session_id: first, request_id: 42, questions, isBlocking: true,
  });
  assert.equal(server.replies.length, 0, 'supported requests must not be auto-rejected');
  await assert.rejects(codex.answer(second, 42, answers), /Unknown or resolved/);
  await assert.rejects(codex.answer(first, 42, { scope: answers.scope }), /every question/);
  await assert.rejects(codex.answer(first, 42, { ...answers, extra: { answers: ['no'] } }), /every question/);
  await assert.rejects(codex.answer(first, 42, { ...answers, scope: { answers: [] } }), /every question/);
  await codex.answer(first, 42, answers);
  await assert.rejects(codex.answer(first, 42, answers), /Unknown or resolved/);
  await server.flush();
  assert.deepEqual(server.replies, [{ id: 42, result: { answers } }]);
  // A request in another session cannot invalidate a same-ID pending request.
  server.notify('serverRequest/resolved', { threadId: first, requestId: '42' });
  await server.flush();
  await codex.answer(second, '42', answers);
  server.notify('item/tool/requestUserInput', { threadId: first, questions, isBlocking: false }, 'later');
  server.notify('turn/completed', { threadId: first, turn: { id: 't1', status: 'completed' } });
  await server.flush();
  await codex.answer(first, 'later', answers);
  server.notify('item/tool/requestUserInput', { threadId: first, questions, isBlocking: true }, 43);
  server.notify('serverRequest/resolved', { threadId: first, requestId: 43 });
  await server.flush();
  await assert.rejects(codex.answer(first, 43, answers), /Unknown or resolved/);
  server.notify('item/tool/requestUserInput', { threadId: first, questions, isBlocking: true }, 44);
  await server.flush();
  await codex.close();
  await assert.rejects(codex.answer(first, 44, answers), /closed/);
});

test('a failed initial connection can be retried without recreating the client', async (t) => {
  const server = await createServer(t);
  const codex = new Codex('/workspace', () => {}, server.url);
  t.after(() => codex.close());
  t.mock.method(Rpc, 'connect', async () => { throw new Error('Temporary startup failure'); }, { times: 1 });
  await assert.rejects(codex.create('/tmp'), /Temporary startup failure/);
  assert.equal(await codex.create('/tmp'), 's1');
});

test('malformed agent messages are rejected at the protocol boundary', async (t) => {
  const server = await createServer(t);
  let report!: (event: CodexEvent) => void;
  const failure = new Promise<CodexEvent>((resolve) => { report = resolve; });
  const codex = new Codex('/workspace', report, server.url);
  t.after(() => codex.close());
  const id = await codex.create('/tmp');
  server.notify('item/completed', { threadId: id, item: { type: 'agentMessage', text: 123 } });
  const event = await failure;
  assert.equal(event.type, 'codex_error');
  assert.ok(event.type === 'codex_error');
  assert.match(event.message, /Failed to handle Codex item\/completed/);
  await assert.rejects(codex.send(id, 'hello'), /closed/);
});

test('creates isolated empty workspaces or uses a validated explicit directory', async (t) => {
  const { mkdtemp, readdir, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'meanwhile-workspaces-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const server = await createServer(t);
  const codex = new Codex(root, () => {}, server.url);
  t.after(() => codex.close());
  await codex.create();
  await codex.create();
  const paths = server.requests.filter(r => r.method === 'thread/start').map(r => r.params!.cwd!);
  assert.notEqual(paths[0], paths[1]);
  for (const path of paths) {
    assert.ok(path.startsWith(join(root, 'workspaces', 'session-')));
    assert.deepEqual(await readdir(path), []);
  }
  await codex.create(root);
  assert.equal(server.requests.at(-1)!.params!.cwd, root);
  const file = join(root, 'file');
  await writeFile(file, '');
  const count = server.requests.length;
  await assert.rejects(codex.create('relative'), /absolute/);
  await assert.rejects(codex.create(file), /directory/);
  await assert.rejects(codex.create(join(root, 'missing')), /ENOENT/);
  assert.equal(server.requests.length, count);
  await codex.close();
  for (const path of paths) assert.deepEqual(await readdir(path), []);
});

test('resume reattaches without creating a workspace or replaying work', async (t) => {
  const server = await createServer(t);
  const first = new Codex('/unused', () => {}, server.url);
  const id = await first.create('/tmp');
  await first.close();
  const events: CodexEvent[] = [];
  const second = new Codex('/different', event => events.push(event), server.url);
  t.after(() => second.close());
  const before = server.requests.length;
  await restore(second, id);
  const requests = server.requests.slice(before).filter(r => r.method !== 'initialize' && r.method !== 'initialized');
  assert.deepEqual(requests.map(r => r.method), ['thread/resume', 'thread/turns/list']);
  assert.equal(requests[0].params?.cwd, undefined);
  server.notify('item/completed', { threadId: id, item: { type: 'agentMessage', text: 'still working' } });
  await server.flush();
  assert.equal(events.length, 1);
  server.notify('turn/completed', { threadId: id, turn: {
    id: 'already-running', status: 'interrupted', error: { message: 'Interrupted while away' },
  } });
  await server.flush();
  assert.deepEqual(events[1], { type: 'codex_error', session_id: id, message: 'Interrupted while away' });
  await second.send(id, 'Follow up');
  assert.equal(server.requests.at(-1)?.method, 'turn/start');
});

test('history catch-up paginates, deduplicates live messages, and retains active turns', async (t) => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  const delivered: string[] = [];
  const done = { type: 'agentMessage', id: 'm1', text: 'Done', phase: 'final_answer' };
  const progress = { type: 'agentMessage', id: 'm2', text: 'Working', phase: 'commentary', completedAtMs: 1 };
  const partial = { type: 'agentMessage', id: 'm3', text: 'Partial', phase: 'final_answer' };
  let completed = false;
  server.responses.set('thread/turns/list', params => {
    if (completed) return { data: [{ id: 't2', status: 'completed',
      items: [progress, { ...partial, text: 'Finished' }] }], nextCursor: null };
    if (!params?.cursor) {
      server.notify('item/completed', { threadId: 's1', item: done });
      return { data: [{ id: 't1', status: 'completed', items: [done] }], nextCursor: 'page2' };
    }
    return { data: [{ id: 't2', status: 'inProgress', items: [progress, partial] }], nextCursor: null };
  });
  const codex = new Codex('/unused', (event, id) => {
    events.push(event);
    if (id) delivered.push(id);
  }, server.url);
  t.after(() => codex.close());
  await restore(codex, 's1');
  await server.flush();
  assert.deepEqual(events.map(e => e.type === 'codex_message' ? e.message : e.type), ['Done', 'Working']);
  completed = true;
  server.notify('item/completed', { threadId: 's1', item: { ...partial, text: 'Finished' } });
  server.notify('turn/completed', { threadId: 's1', turn: {
    id: 't2', status: 'completed', items: [progress, { ...partial, text: 'Finished' }],
  } });
  await server.flush();
  assert.deepEqual(events.map(e => e.type === 'codex_message' ? e.message : e.type), ['Done', 'Working', 'Finished']);
  await codex.close();
  const restored: CodexEvent[] = [];
  const next = new Codex('/unused', event => restored.push(event), server.url);
  t.after(() => next.close());
  await restore(next, 's1', delivered);
  await server.flush();
  assert.deepEqual(restored, []);
});

test('failed restoration is isolated and failed turns are reported once', async (t) => {
  const server = await createServer(t);
  server.responses.set('thread/resume', params => ({ thread: { id: params?.threadId === 'bad' ? 'wrong' : params?.threadId } }));
  server.responses.set('thread/turns/list', () => ({ data: [
    { id: 'failed', status: 'failed', items: [], error: { message: 'Worker stopped' } },
  ], nextCursor: null }));
  const events: CodexEvent[] = [];
  const codex = new Codex('/unused', event => events.push(event), server.url);
  t.after(() => codex.close());
  await assert.rejects(codex.resume('bad'));
  await restore(codex, 'good');
  await restore(codex, 'good');
  assert.deepEqual(events, [{ type: 'codex_error', session_id: 'good', message: 'Worker stopped' }]);
  await codex.send('good', 'New instruction');
  assert.equal(server.requests.at(-1)?.method, 'turn/start');
  await assert.rejects(codex.answer('good', 'old-request', {}), /Unknown or resolved/);
});

test('completion without items fetches deferred history even after a new turn starts', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  let finished!: () => void;
  const recovered = new Promise<void>(resolve => { finished = resolve; });
  const item = { type: 'agentMessage', id: 'old', text: 'Missed answer', phase: 'final_answer' };
  let completed = false;
  server.responses.set('thread/turns/list', () => ({ data: [{
    id: 't1', status: completed ? 'completed' : 'inProgress', items: [item],
  }], nextCursor: null }));
  const codex = new Codex('/unused', event => {
    events.push(event);
    if (event.type === 'codex_message' && event.message === 'Missed answer') finished();
  }, server.url);
  t.after(() => codex.close());
  await restore(codex, 's1');
  assert.deepEqual(events, [], 'partial history must not count as a delivered answer');
  completed = true;
  server.notify('turn/completed', { threadId: 's1', turn: { id: 't1', status: 'completed', items: [] } });
  server.notify('turn/started', { threadId: 's1', turn: { id: 't2' } });
  await recovered;
  server.notify('turn/completed', { threadId: 's1', turn: { id: 't2', status: 'failed', error: { message: 'New turn failed' } } });
  await server.flush();
  assert.deepEqual(events, [
    { type: 'codex_message', session_id: 's1', message: 'Missed answer', phase: 'final_answer' },
    { type: 'codex_error', session_id: 's1', message: 'New turn failed' },
  ]);
});

test('history failure drains live notifications and leaves the attached worker usable', async t => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  const codex = new Codex('/unused', event => events.push(event), server.url);
  t.after(() => codex.close());
  server.responses.set('thread/turns/list', () => {
    server.notify('item/completed', { threadId: 's1', item: {
      type: 'agentMessage', id: 'm1', text: 'Live report', phase: 'commentary',
    } });
    return { data: 'invalid history' };
  });
  await codex.resume('s1');
  await assert.rejects(codex.syncHistory('s1'));
  assert.deepEqual(events, [{ type: 'codex_message', session_id: 's1', message: 'Live report', phase: 'commentary' }]);
  await codex.send('s1', 'Continue');
  assert.equal(server.requests.at(-1)?.method, 'turn/start');
  server.notify('item/completed', { threadId: 's1', item: {
    type: 'agentMessage', id: 'm2', text: 'Later report', phase: 'final_answer',
  } });
  await server.flush();
  assert.equal(events.length, 2);
});

test('completion buffered during history synchronization is recovered before synchronization returns', async t => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  const codex = new Codex('/unused', event => events.push(event), server.url);
  t.after(() => codex.close());
  let reads = 0;
  server.responses.set('thread/turns/list', () => {
    if (++reads === 1) {
      server.notify('turn/completed', { threadId: 's1', turn: { id: 't1', status: 'completed', items: [] } });
      return { data: [{ id: 't1', status: 'inProgress', items: [
        { type: 'agentMessage', id: 'm1', text: 'Partial', phase: 'final_answer' },
      ] }], nextCursor: null };
    }
    return { data: [{ id: 't1', status: 'completed', items: [
      { type: 'agentMessage', id: 'm1', text: 'Complete', phase: 'final_answer' },
    ] }], nextCursor: null };
  });
  await restore(codex, 's1');
  assert.deepEqual(events, [{ type: 'codex_message', session_id: 's1', message: 'Complete', phase: 'final_answer' }]);
  assert.equal(reads, 2);
});

test('buffered transitions already covered by history do not reset the current turn', async t => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  const codex = new Codex('/unused', event => events.push(event), server.url);
  t.after(() => codex.close());
  server.responses.set('thread/turns/list', () => {
    server.notify('turn/started', { threadId: 's1', turn: { id: 'old' } });
    server.notify('turn/completed', { threadId: 's1', turn: { id: 'old', status: 'completed', items: [] } });
    return { data: [
      { id: 'old', status: 'completed', items: [
        { type: 'agentMessage', id: 'm1', text: 'Old answer', phase: 'final_answer' },
      ] },
      { id: 'new', status: 'inProgress', items: [] },
    ], nextCursor: null };
  });
  await restore(codex, 's1');
  assert.deepEqual(events, [{ type: 'codex_message', session_id: 's1', message: 'Old answer', phase: 'final_answer' }]);
});


test('closing during initialization prevents later worker requests', { timeout: 5000 }, async t => {
  const server = await createServer(t);
  server.ignoredMethods.add('initialize');
  const codex = new Codex('/unused', () => {}, server.url);
  const resuming = codex.resume('s1');
  while (!server.requests.some(request => request.method === 'initialize')) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await codex.close();
  await assert.rejects(resuming);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!server.requests.some(request => request.method === 'thread/resume'));
});
