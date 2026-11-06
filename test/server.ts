import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { TestContext } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';

interface ClientMessage {
  id?: string | number;
  method?: string;
  params?: { threadId?: string; expectedTurnId?: string; sandbox?: string };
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
  const requests: ClientMessage[] = [];
  const replies: ClientMessage[] = [];
  function notify(method: string, params: unknown, id?: string | number) {
    socket.send(JSON.stringify({ method, params, id }));
  }
  server.on('connection', (ws) => {
    socket = ws;
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ClientMessage;
      if (!message.method) { replies.push(message); return; }
      requests.push(message);
      if (message.id === undefined) return;
      let result = {};
      if (message.method === 'thread/start') result = { thread: { id: `s${++count}` } };
      if (message.method === 'turn/start') {
        const id = `t${++turn}`;
        notify('turn/started', { threadId: message.params?.threadId, turn: { id } });
        result = { turn: { id } };
      }
      ws.send(JSON.stringify({ id: message.id, result }));
    });
  });
  return {
    url: `ws://127.0.0.1:${address.port}`, requests, replies, notify,
    async flush() {
      const pong = once(socket, 'pong');
      socket.ping();
      await pong;
    },
    disconnect() { socket.close(); },
  };
}
