import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';
import { Codex, type CodexEvent } from '../src/codex.js';

interface ClientMessage {
  id?: number;
  method?: string;
  params?: { sandbox?: string; threadId?: string; expectedTurnId?: string };
  error?: { code: number };
}

test('routes asynchronous replies, steers active turns, and exposes unsupported requests', async (t) => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const codex = new Codex('/workspace', `ws://127.0.0.1:${address.port}`);
  t.after(async () => {
    await codex.close();
    for (const client of server.clients) {
      client.terminate();
    }
    await new Promise<void>(resolve => server.close(() => { resolve(); }));
  });
  let socket: WebSocket;
  let count = 0;
  const requests: ClientMessage[] = [];
  const replies: ClientMessage[] = [];
  const notify = (method: string, params: unknown) => socket.send(JSON.stringify({ method, params }));
  server.on('connection', (ws) => {
    socket = ws;
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ClientMessage;
      if (!message.method) { replies.push(message); return; }
      requests.push(message);
      if (message.id === undefined) return;
      let result = {};
      if (message.method === 'thread/start') {
        assert.equal(Object.hasOwn(message.params ?? {}, 'sandbox'), false);
        result = { thread: { id: `s${++count}` } };
      }
      if (message.method === 'turn/start') {
        notify('turn/started', { threadId: message.params?.threadId, turn: { id: 't1' } });
        result = { turn: { id: 't1' } };
      }
      ws.send(JSON.stringify({ id: message.id, result }));
    });
  });
  const first = await codex.create();
  const second = await codex.create();
  await codex.send(first, 'start');
  await codex.send(second, 'start');
  await codex.send(first, 'change direction');
  assert.equal(requests.at(-1)?.method, 'turn/steer');
  assert.equal(requests.at(-1)?.params?.expectedTurnId, 't1');
  const waiting = codex.wait();
  notify('item/completed', { threadId: second, item: { type: 'agentMessage', text: 'second first', phase: 'final_answer' } });
  assert.equal((await waiting)[0].session_id, second);
  notify('item/completed', { threadId: first, item: { type: 'agentMessage', text: 'first later' } });
  assert.equal((await codex.wait())[0].session_id, first);
  const unsupported = codex.wait();
  socket!.send(JSON.stringify({ id: 99, method: 'item/tool/requestUserInput', params: { threadId: first, questions: [] } }));
  assert.equal((await unsupported)[0].type, 'unsupported_request');
  await codex.send(first, 'continue'); // Also acts as a socket barrier for the rejection response.
  assert.equal(replies[0].error?.code, -32601);
  notify('turn/completed', { threadId: first, turn: { id: 't1', status: 'completed' } });
  assert.equal((await codex.wait())[0].type, 'turn_completed');
  await codex.send(first, 'new task');
  assert.equal(requests.at(-1)?.method, 'turn/start');
  await assert.rejects(codex.send("other user's session", 'hello'), /Unknown session/);
  const disconnected = new Promise<void>((resolve) => {
    const push = codex.inbox.push.bind(codex.inbox);
    t.mock.method(codex.inbox, 'push', (event: CodexEvent) => {
      push(event);
      if (event.type === 'disconnected') resolve();
    });
  });
  notify('item/completed', { threadId: second, item: { type: 'agentMessage', text: 'saved before disconnect' } });
  socket!.close();
  await disconnected;
  const saved = await codex.wait();
  assert.equal(saved[0].text, 'saved before disconnect');
  assert.equal(saved[1].type, 'disconnected');
  await assert.rejects(codex.wait(), /disconnected/);
});
