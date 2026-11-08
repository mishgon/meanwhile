import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { TestContext } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';

interface ClientMessage {
  id?: string | number;
  method?: string;
  params?: { cursor?: string | null; cwd?: string; threadId?: string; expectedTurnId?: string; sandbox?: string };
  result?: unknown;
  error?: { code: number };
}

export async function createServer(t: TestContext) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  t.after(async () => {
    for (const client of server.clients) {
      client.terminate();
    }
    await new Promise<void>(resolve => server.close(() => { resolve(); }));
  });
  let socket: WebSocket;
  let count = 0;
  let turn = 0;
  const activeTurns = new Map<string, string>();
  const requests: ClientMessage[] = [];
  const replies: ClientMessage[] = [];
  const responses = new Map<string, (params: ClientMessage['params']) => unknown>();
  const ignoredMethods = new Set<string>();
  function notify(method: string, params: unknown, id?: string | number) {
    if (method === 'turn/completed') activeTurns.delete((params as { threadId: string }).threadId);
    socket.send(JSON.stringify({ method, params, id }));
  }
  server.on('connection', (ws) => {
    socket = ws;
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ClientMessage;
      if (!message.method) { replies.push(message); return; }
      requests.push(message);
      if (message.id === undefined || ignoredMethods.has(message.method)) return;
      let result: unknown = {};
      if (message.method === 'thread/start') result = { thread: { id: `s${++count}` } };
      if (message.method === 'thread/turns/list') result = { data: [], nextCursor: null };
      if (message.method === 'thread/resume') result = { thread: { id: message.params!.threadId } };
      if (message.method === 'turn/start') {
        const threadId = message.params!.threadId!;
        let id = activeTurns.get(threadId);
        if (!id) {
          id = `t${++turn}`;
          activeTurns.set(threadId, id);
          notify('turn/started', { threadId, turn: { id } });
        }
        result = { turn: { id } };
      }
      if (responses.has(message.method)) result = responses.get(message.method)!(message.params);
      ws.send(JSON.stringify({ id: message.id, result }));
    });
  });
  return {
    url: `ws://127.0.0.1:${address.port}`, requests, replies, notify, ignoredMethods, responses,
    sendRaw(text: string) { socket.send(text); },
    async flush() {
      const pong = once(socket, 'pong');
      socket.ping();
      await pong;
    },
    disconnect() { socket.close(); },
  };
}
