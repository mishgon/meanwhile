import { Type } from 'typebox';
import { Assert } from 'typebox/value';
import { daemonUrl } from './codex-daemon.js';
import { Rpc, type ServerMessage } from './rpc.js';

export class CodexLogin {
  private connection?: Promise<Rpc>;
  private readonly closeSignal = new AbortController();
  private active?: { id: string; promise: Promise<void>; resolve: () => void; reject: (error: Error) => void };
  private closed = false;
  private starting = false;
  private early: ServerMessage[] = [];

  constructor(private readonly agentDir: string, private readonly url?: string) {}

  private connect(): Promise<Rpc> {
    if (this.closed) throw new Error('Codex login is closed');
    return this.connection ??= (async () => {
      const url = this.url ?? await daemonUrl(this.agentDir, false, this.closeSignal.signal);
      if (this.closed) throw new Error('Codex login is closed');
      const rpc = await Rpc.connect(url, message => this.receive(message), error => {
        this.active?.reject(error);
        this.active = undefined;
        this.connection = undefined;
      }, this.closeSignal.signal);
      if (this.closed) {
        rpc.close();
        throw new Error('Codex login is closed');
      }
      return rpc;
    })().catch(error => { this.connection = undefined; throw error; });
  }

  async status(): Promise<'signed-in' | 'signed-out'> {
    const response = await (await this.connect()).request('account/read', { refreshToken: false });
    Assert(Type.Object({ account: Type.Union([Type.Null(), Type.Object({})]), requiresOpenaiAuth: Type.Boolean() }), response);
    return response.account !== null || !response.requiresOpenaiAuth ? 'signed-in' : 'signed-out';
  }

  async start(): Promise<{ loginId: string; authUrl: string }> {
    if (this.active || this.starting) throw new Error('A Codex sign-in is already in progress');
    this.starting = true;
    try {
      const response = await (await this.connect()).request('account/login/start', { type: 'chatgpt' });
      Assert(Type.Object({ type: Type.Literal('chatgpt'), loginId: Type.String(), authUrl: Type.String() }), response);
      if (this.closed) throw new Error('Codex login is closed');
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
      void promise.catch(() => {});
      this.active = { id: response.loginId, promise, resolve, reject };
      for (const message of this.early) this.receive(message);
      return { loginId: response.loginId, authUrl: response.authUrl };
    } finally {
      this.starting = false;
      this.early = [];
    }
  }

  async wait(loginId: string): Promise<void> {
    const active = this.active;
    if (!active || active.id !== loginId) throw new Error('Unknown Codex sign-in');
    try {
      await active.promise;
      if (await this.status() !== 'signed-in') throw new Error('Codex sign-in did not establish an account');
    } finally {
      if (this.active === active) this.active = undefined;
    }
  }

  async cancel(loginId: string): Promise<void> {
    const active = this.active;
    if (!active || active.id !== loginId) return;
    try {
      await (await this.connect()).request('account/login/cancel', { loginId });
    } finally {
      active.reject(new Error('Codex sign-in cancelled'));
      if (this.active === active) this.active = undefined;
    }
  }

  async close(): Promise<void> {
    if (this.active) await this.cancel(this.active.id).catch(() => {});
    this.closed = true;
    this.closeSignal.abort();
    this.active?.reject(new Error('Codex sign-in closed'));
    this.active = undefined;
    if (this.connection) void this.connection.then(rpc => rpc.close(), () => {});
  }

  private receive(message: ServerMessage): boolean {
    if (message.method !== 'account/login/completed') return false;
    if (!this.active) {
      if (this.starting) this.early.push(message);
      return true;
    }
    const params = message.params;
    if (params?.loginId !== this.active.id) return false;
    if (params.success === true) this.active.resolve();
    else this.active.reject(new Error(typeof params.error === 'string' ? params.error : 'Codex sign-in failed'));
    return true;
  }
}
