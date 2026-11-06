import WebSocket from 'ws';

export interface ServerMessage {
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

interface RpcEnvelope {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { message: string };
}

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
      try {
        const message = JSON.parse(data.toString()) as RpcEnvelope;
        if (typeof message.method === 'string') {
          const handled = this.onMessage({ id: message.id, method: message.method, params: message.params });
          if (message.id !== undefined && !handled) {
            this.socket.send(JSON.stringify({ id: message.id, error: {
              code: -32601, message: 'Meanwhile MVP does not support this request; no permission granted',
            } }));
          }
        } else {
          if (typeof message.id !== 'number') return;
          const pending = this.pending.get(message.id);
          if (!pending) return;
          this.pending.delete(message.id);
          if (message.error) {
            pending.reject(new Error(message.error.message));
          } else {
            pending.resolve(message.result);
          }
        }
      } catch (error) {
        this.fail(new Error(`Invalid Codex response: ${String(error)}`));
        this.socket.close();
      }
    });
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new Error('Codex disconnected. Restart Meanwhile to connect again.')));
  }

  static async connect(
    url: string,
    onMessage: (message: ServerMessage) => boolean,
    onDisconnect: (error: Error) => void,
  ): Promise<Rpc> {
    const socket = new WebSocket(url, { handshakeTimeout: 10_000 });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    const rpc = new Rpc(socket, onMessage, onDisconnect);
    try {
      await rpc.request('initialize', { clientInfo: { name: 'meanwhile', version: '0.1.0' } });
      socket.send(JSON.stringify({ method: 'initialized' }));
      return rpc;
    } catch (error) {
      rpc.close();
      throw error;
    }
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('Codex connection is closed'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      // A lost acknowledgement leaves execution uncertain: do not retry automatically.
      const timer = setTimeout(() => {
        this.fail(new Error(`${method} timed out; delivery is unknown. Do not resend automatically.`));
        this.socket.close();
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
    this.socket.close();
  }

  private fail(error: Error, notify = true): void {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) {
      request.reject(error);
    }
    this.pending.clear();
    if (notify) this.onDisconnect(error);
  }
}
