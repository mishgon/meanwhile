import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Inbox } from './inbox.js';
import { Rpc, type ServerMessage } from './rpc.js';

export interface CodexEvent {
  source: 'codex';
  session_id?: string;
  type: string;
  [key: string]: unknown;
}

export class Codex {
  readonly inbox = new Inbox<CodexEvent>();
  private readonly sessions = new Map<string, string | null>();
  private connection?: Promise<Rpc>;
  private disconnected = false;

  constructor(private readonly cwd: string, private readonly url?: string) {}

  private connect(): Promise<Rpc> {
    return this.connection ??= (async () => {
      let url = this.url;
      if (!url) {
        const exec = promisify(execFile);
        await exec('codex', ['app-server', 'daemon', 'start'], { timeout: 15_000 });
        const { stdout } = await exec('codex', ['app-server', 'daemon', 'version'], { timeout: 15_000 });
        const info = JSON.parse(stdout) as { status?: string; socketPath?: string };
        if (info.status !== 'running' || typeof info.socketPath !== 'string') {
          throw new Error('Codex daemon is unavailable');
        }
        url = `ws+unix://${info.socketPath}:/`;
      }
      return Rpc.connect(url, (message) => this.receive(message), (error) => {
        this.disconnected = true;
        this.inbox.push({ source: 'codex', type: 'disconnected', message: error.message });
      });
    })();
  }

  async create(): Promise<string> {
    const rpc = await this.connect();
    const result = await rpc.request('thread/start', {
      cwd: this.cwd, sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user',
    });
    const { thread: { id } } = result as { thread: { id: string } };
    this.sessions.set(id, null);
    return id;
  }

  async send(sessionId: string, message: string): Promise<void> {
    if (!this.sessions.has(sessionId)) throw new Error('Unknown session in this Meanwhile process');
    const rpc = await this.connect();
    const active = this.sessions.get(sessionId);
    const params = { threadId: sessionId, input: [{ type: 'text', text: message, text_elements: [] }] };
    if (active) {
      await rpc.request('turn/steer', { ...params, expectedTurnId: active });
    } else {
      await rpc.request('turn/start', params);
    }
  }

  async wait(signal?: AbortSignal): Promise<CodexEvent[]> {
    if (this.disconnected && this.inbox.empty) throw new Error('Codex disconnected. Restart Meanwhile.');
    if (!this.sessions.size) throw new Error('No Codex sessions created yet');
    return this.inbox.wait(signal);
  }

  async close(): Promise<void> {
    this.inbox.interrupt();
    if (this.connection) (await this.connection.catch(() => undefined))?.close();
  }

  private receive({ method, params = {}, id }: ServerMessage): void {
    const sessionId = params.threadId as string | undefined;
    if (!(sessionId !== undefined && this.sessions.has(sessionId)) &&
        !(id !== undefined && sessionId === undefined)) {
      return;
    }
    const base = { source: 'codex' as const, session_id: sessionId };
    if (id !== undefined) {
      this.inbox.push({ ...base, type: 'unsupported_request', method, request: params,
        message: 'Request rejected: this MVP cannot answer structured questions or grant permissions.' });
    } else if (sessionId === undefined) {
      return;
    } else if (method === 'turn/started') {
      const turn = params.turn as { id: string };
      this.sessions.set(sessionId, turn.id);
    } else if (method === 'turn/completed') {
      const turn = params.turn as { id: string; status: string; error?: unknown };
      if (this.sessions.get(sessionId) === turn.id) this.sessions.set(sessionId, null);
      this.inbox.push({ ...base, type: 'turn_completed', status: turn.status, error: turn.error });
    } else if (method === 'item/completed') {
      const item = params.item as { type: string; text?: string; phase?: string };
      if (item.type === 'agentMessage') {
        this.inbox.push({ ...base, type: 'message', text: item.text, phase: item.phase });
      }
    } else if (method === 'error') {
      this.inbox.push({ ...base, type: 'error', error: params.error, will_retry: params.willRetry });
    }
  }
}
