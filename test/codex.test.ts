import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Codex, type CodexEvent } from '../src/codex.js';
import { createServer } from './server.js';

test('delivers messages, tracks turns, and reports failures without duplicate completion', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const events: CodexEvent[] = [];
  let disconnected!: () => void;
  const disconnect = new Promise<void>((resolve) => { disconnected = resolve; });
  const codex = new Codex('/workspace', (event) => {
    events.push(event);
    if (event.message.includes('disconnected')) disconnected();
  }, server.url);
  t.after(() => codex.close());
  const first = await codex.create();
  const second = await codex.create();
  assert.equal(Object.hasOwn(server.requests.find(r => r.method === 'thread/start')!.params!, 'sandbox'), false);
  await codex.send(first, 'start');
  await codex.send(second, 'start');
  await codex.send(first, 'change direction');
  assert.equal(server.requests.at(-1)?.method, 'turn/steer');
  assert.equal(server.requests.at(-1)?.params?.expectedTurnId, 't1');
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
  server.notify('item/tool/requestUserInput', { threadId: first, questions: [] }, 99);
  await server.flush();
  assert.equal(events.length, 5);
  assert.match(events[2].message, /without a final answer/);
  assert.equal(events[3].message, 'Worker failed');
  assert.match(events[4].message, /Request rejected/);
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
  const id = await codex.create();
  server.notify('item/completed', { threadId: id, item: { type: 'agentMessage', text: 'late' } });
  await codex.close();
  assert.deepEqual(events, []);
  await assert.rejects(codex.create(), /closed/);
});
