import { Type } from 'typebox';
import { Assert } from 'typebox/value';
import WebSocket from 'ws';

export interface ServerMessage {
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

const REQUEST_ID = Type.Union([Type.String(), Type.Number()]);
const RPC_ENVELOPE = Type.Union([
  Type.Object({ method: Type.String(), id: Type.Optional(REQUEST_ID),
    params: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    result: Type.Optional(Type.Never()), error: Type.Optional(Type.Never()) }),
  Type.Object({ id: Type.Number(), result: Type.Unknown(),
    method: Type.Optional(Type.Never()), error: Type.Optional(Type.Never()) }),
  Type.Object({ id: Type.Number(), error: Type.Object({ message: Type.String() }),
    method: Type.Optional(Type.Never()), result: Type.Optional(Type.Never()) }),
]);

export class Rpc {
  private sequence = 0;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private closed = false;

  private constructor(
    private readonly socket: WebSocket,
    private readonly onMessage: (message: ServerMessage) => boolean,
    private readonly onDisconnect: (error: Error) => void,
  ) {
    socket.on('message', (data) => {
      if (this.closed) return;
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
        Assert(RPC_ENVELOPE, message);
      } catch (error) {
        this.fail(new Error(`Invalid Codex RPC envelope: ${String(error)}`));
        return;
      }
      if (typeof message.method === 'string') {
        try {
          const handled = this.onMessage(message);
          if (message.id !== undefined && !handled) {
            this.socket.send(JSON.stringify({ id: message.id, error: {
              code: -32601, message: 'Meanwhile MVP does not support this request; no permission granted',
            } }));
          }
        } catch (error) {
          this.fail(new Error(`Failed to handle Codex ${message.method}: ${String(error)}`));
        }
      } else {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error !== undefined) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      }
    });
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new Error('Codex disconnected. Restart Meanwhile to connect again.')));
  }

  static async connect(
    url: string,
    onMessage: (message: ServerMessage) => boolean,
    onDisconnect: (error: Error) => void,
    signal?: AbortSignal,
  ): Promise<Rpc> {
    signal?.throwIfAborted();
    const socket = new WebSocket(url, { handshakeTimeout: 10_000 });
    const abort = () => socket.terminate();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
        socket.once('close', () => reject(new Error('Codex connection closed')));
      });
    } catch (error) {
      socket.terminate();
      signal?.removeEventListener('abort', abort);
      throw error;
    }
    const rpc = new Rpc(socket, onMessage, onDisconnect);
    try {
      await rpc.request('initialize', { clientInfo: { name: 'meanwhile', version: '0.1.0' } });
      socket.send(JSON.stringify({ method: 'initialized' }));
      return rpc;
    } catch (error) {
      rpc.close();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('Codex connection is closed'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      // A lost acknowledgement leaves execution uncertain: do not retry automatically.
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out; delivery is unknown. Do not resend automatically.`));
      }, 30_000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }), (error) => {
        if (error) this.fail(error);
      });
    });
  }

  async respond(id: string | number, result: unknown): Promise<void> {
    if (this.closed) throw new Error('Codex connection is closed');
    await new Promise<void>((resolve, reject) => {
      this.socket.send(JSON.stringify({ id, result }), (error) => {
        if (error) { this.fail(error); reject(error); }
        else resolve();
      });
    });
  }

  close(): void {
    this.fail(new Error('Meanwhile disconnected'), false);
  }

  private fail(error: Error, notify = true): void {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) {
      request.reject(error);
    }
    this.pending.clear();
    this.socket.close();
    if (notify) this.onDisconnect(error);
  }
}
