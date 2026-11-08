import { mkdir, mkdtemp, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Type, type Static } from 'typebox';
import { Assert } from 'typebox/value';
import { Rpc, type ServerMessage } from './rpc.js';

const QUESTION = Type.Object({
  id: Type.String(), header: Type.String(), question: Type.String(),
  isOther: Type.Boolean(), isSecret: Type.Boolean(),
  options: Type.Union([Type.Null(), Type.Array(Type.Object({ label: Type.String(), description: Type.String() }))]),
});
type CodexQuestion = Static<typeof QUESTION>;
const TURN = Type.Object({
  id: Type.String(), status: Type.String(),
  items: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
  error: Type.Optional(Type.Union([Type.Null(), Type.Object({ message: Type.String() })])),
});

export type CodexAnswers = Record<string, { answers: string[] }>;

export type CodexEvent = {
  type: 'codex_message';
  session_id: string;
  message: string;
  phase: 'commentary' | 'final_answer' | null;
} | {
  type: 'codex_questions';
  session_id: string;
  request_id: string | number;
  questions: CodexQuestion[];
  isBlocking: boolean;
} | {
  type: 'codex_error';
  session_id?: string;
  message: string;
};

export class Codex {
  private readonly sessions = new Map<string, { turnId: string | null; hasFinalAnswer: boolean }>();
  private readonly questions = new Map<string | number, { sessionId: string; questions: CodexQuestion[] }>();
  private connection?: Promise<Rpc>;
  private readonly delivered = new Set<string>();
  private readonly legacyDelivered = new Map<string, number>();
  private readonly deferredTurns = new Set<string>();
  private readonly recovering = new Map<string, ServerMessage[]>();
  private closed = false;

  constructor(
    private readonly agentDir: string,
    private readonly onEvent: (event: CodexEvent, eventId?: string) => void,
    private readonly url?: string,
  ) {}

  private connect(): Promise<Rpc> {
    if (this.closed) throw new Error('Codex connection is closed');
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
        this.questions.clear();
        if (!this.closed) this.onEvent({ type: 'codex_error', message: error.message });
      });
    })().catch((error) => {
      this.connection = undefined;
      throw error;
    });
  }

  async create(cwd?: string): Promise<string> {
    if (cwd !== undefined) {
      if (!isAbsolute(cwd)) throw new Error('cwd must be an absolute path');
      if (!(await stat(cwd)).isDirectory()) throw new Error('cwd must be a directory');
    } else {
      const root = join(this.agentDir, 'workspaces');
      await mkdir(root, { recursive: true });
      cwd = await mkdtemp(join(root, 'session-'));
    }
    const rpc = await this.connect();
    const result = await rpc.request('thread/start', { cwd });
    Assert(Type.Object({ thread: Type.Object({ id: Type.String() }) }), result);
    const { thread: { id } } = result;
    this.sessions.set(id, { turnId: null, hasFinalAnswer: false });
    return id;
  }

  async resume(sessionId: string, delivered: Iterable<string> = [], legacy: CodexEvent[] = []): Promise<void> {
    const rpc = await this.connect();
    for (const id of delivered) this.delivered.add(id);
    for (const event of legacy) {
      if ('session_id' in event && event.session_id === sessionId) {
        const key = this.legacyKey(event);
        this.legacyDelivered.set(key, (this.legacyDelivered.get(key) ?? 0) + 1);
      }
    }
    this.sessions.set(sessionId, { turnId: null, hasFinalAnswer: false });
    this.recovering.set(sessionId, []);
    try {
      const result = await rpc.request('thread/resume', { threadId: sessionId, excludeTurns: true });
      Assert(Type.Object({ thread: Type.Object({ id: Type.Literal(sessionId) }) }), result);
      let cursor: string | null = null;
      do {
        const page = await rpc.request('thread/turns/list', {
          threadId: sessionId, sortDirection: 'asc', itemsView: 'full', limit: 50, cursor,
        });
        Assert(Type.Object({ data: Type.Array(Type.Object({
          id: Type.String(), status: Type.String(), items: Type.Array(Type.Record(Type.String(), Type.Unknown())),
        })), nextCursor: Type.Union([Type.String(), Type.Null()]) }), page);
        if (this.closed) return;
        for (const turn of page.data) {
          this.receive({ method: 'turn/started', params: { threadId: sessionId, turn }, replay: true });
          if (turn.status === 'inProgress') {
            this.deferredTurns.add(`${sessionId}:${turn.id}`);
            for (const item of turn.items) {
              if (typeof item.completedAtMs === 'number') {
                this.receive({ method: 'item/completed', params: { threadId: sessionId, item }, replay: true });
              }
            }
          } else {
            this.receive({ method: 'turn/completed', params: { threadId: sessionId, turn }, replay: true });
          }
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
    } catch (error) {
      this.sessions.delete(sessionId);
      throw error;
    } finally {
      const pending = this.recovering.get(sessionId) ?? [];
      this.recovering.delete(sessionId);
      for (const message of pending) this.receive(message);
    }
  }

  async send(sessionId: string, message: string): Promise<void> {
    if (!this.sessions.has(sessionId)) throw new Error('Unknown session in this Meanwhile process');
    const rpc = await this.connect();
    await rpc.request('turn/start', {
      threadId: sessionId, input: [{ type: 'text', text: message, text_elements: [] }],
    });
  }

  async answer(sessionId: string, requestId: string | number, answers: CodexAnswers): Promise<void> {
    const rpc = await this.connect();
    const request = this.questions.get(requestId);
    if (!request || request.sessionId !== sessionId) {
      throw new Error('Unknown or resolved question request in this session');
    }
    if (Object.keys(answers).length !== request.questions.length ||
        request.questions.some(question => !Object.hasOwn(answers, question.id) ||
          answers[question.id].answers.length === 0)) {
      throw new Error('Provide answers to every question in this request, using its question IDs');
    }
    // Responses have no acknowledgement; a failed write must not trigger a duplicate reply.
    this.questions.delete(requestId);
    await rpc.respond(requestId, { answers });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.questions.clear();
    if (this.connection) (await this.connection.catch(() => undefined))?.close();
  }

  private publishItem(sessionId: string, item: unknown): boolean {
    Assert(Type.Object({ type: Type.String() }), item);
    if (item.type !== 'agentMessage') return false;
    Assert(Type.Object({ id: Type.Optional(Type.String()), text: Type.String(), phase: Type.Optional(Type.Union([
      Type.Literal('commentary'), Type.Literal('final_answer'), Type.Null(),
    ])) }), item);
    this.deliver({ type: 'codex_message', session_id: sessionId,
      message: item.text, phase: item.phase ?? null },
    typeof item.id === 'string' ? `${sessionId}:item:${item.id}` : undefined);
    return item.phase !== 'commentary';
  }

  private reportCompletion(sessionId: string, turn: Static<typeof TURN>, hasFinalAnswer: boolean): void {
    if (turn.status !== 'completed' || !hasFinalAnswer) {
      this.deliver({ type: 'codex_error', session_id: sessionId,
        message: turn.error?.message ?? `Codex turn ${turn.status} without a final answer.` },
      `${sessionId}:turn:${turn.id}`);
    }
  }

  private async recoverCompletedTurn(sessionId: string, turnId: string): Promise<void> {
    try {
      const rpc = await this.connect();
      let cursor: string | null = null;
      do {
        const page = await rpc.request('thread/turns/list', {
          threadId: sessionId, sortDirection: 'desc', itemsView: 'full', limit: 50, cursor,
        });
        Assert(Type.Object({ data: Type.Array(TURN), nextCursor: Type.Union([Type.String(), Type.Null()]) }), page);
        if (this.closed) return;
        const turn = page.data.find(turn => turn.id === turnId);
        if (turn) {
          let hasFinalAnswer = false;
          for (const item of turn.items ?? []) {
            hasFinalAnswer = this.publishItem(sessionId, item) || hasFinalAnswer;
          }
          this.reportCompletion(sessionId, turn, hasFinalAnswer);
          return;
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
      throw new Error(`Completed turn ${turnId} was not found in Codex history`);
    } catch (error) {
      if (!this.closed) this.onEvent({ type: 'codex_error', session_id: sessionId,
        message: `Could not recover completed turn: ${String(error)}` });
    }
  }

  private legacyKey(event: CodexEvent): string {
    return JSON.stringify(event.type === 'codex_questions' ? event :
      [event.type, event.session_id, event.message, event.type === 'codex_message' ? event.phase : null]);
  }

  private deliver(event: CodexEvent, eventId?: string): void {
    if (eventId && this.delivered.has(eventId)) return;
    const key = this.legacyKey(event);
    const remaining = this.legacyDelivered.get(key) ?? 0;
    if (eventId && remaining > 0) {
      this.legacyDelivered.set(key, remaining - 1);
      this.delivered.add(eventId);
      return;
    }
    this.onEvent(event, eventId);
    if (eventId) this.delivered.add(eventId);
  }

  private receive({ method, params = {}, id, replay = false }: ServerMessage & { replay?: boolean }): boolean {
    if (this.closed) return false;
    const sessionId = params.threadId;
    if (sessionId !== undefined) Assert(Type.String(), sessionId);
    const session = sessionId === undefined ? undefined : this.sessions.get(sessionId);
    if (id !== undefined && sessionId === undefined) {
      this.onEvent({ type: 'codex_error', message: `Unsupported Codex request rejected: ${method}` });
      return false;
    }
    if (!session || sessionId === undefined) return false;
    const pending = this.recovering.get(sessionId);
    if (pending && id === undefined && !replay) {
      pending.push({ method, params });
      return true;
    }
    const error = (message: string) => this.onEvent({ type: 'codex_error', session_id: sessionId, message });
    if (id !== undefined) {
      if (method === 'item/tool/requestUserInput') {
        Assert(Type.Object({ questions: Type.Array(QUESTION), isBlocking: Type.Boolean() }), params);
        const questions = params.questions;
        this.questions.set(id, { sessionId, questions });
        this.onEvent({ type: 'codex_questions', session_id: sessionId, request_id: id,
          questions, isBlocking: params.isBlocking });
        return true;
      }
      error(`Unsupported Codex request rejected (${method}); no permission granted.`);
    } else if (method === 'serverRequest/resolved') {
      Assert(Type.Union([Type.String(), Type.Number()]), params.requestId);
      const requestId = params.requestId;
      if (this.questions.get(requestId)?.sessionId === sessionId) this.questions.delete(requestId);
    } else if (method === 'turn/started') {
      Assert(Type.Object({ id: Type.String() }), params.turn);
      const turn = params.turn;
      session.turnId = turn.id;
      session.hasFinalAnswer = false;
    } else if (method === 'turn/completed') {
      Assert(TURN, params.turn);
      const turn = params.turn;
      if (session.turnId !== null && session.turnId !== turn.id) return false;
      session.turnId = null;
      if (!replay && this.deferredTurns.delete(`${sessionId}:${turn.id}`)) {
        void this.recoverCompletedTurn(sessionId, turn.id);
      } else {
        for (const item of turn.items ?? []) {
          session.hasFinalAnswer = this.publishItem(sessionId, item) || session.hasFinalAnswer;
        }
        this.reportCompletion(sessionId, turn, session.hasFinalAnswer);
      }
    } else if (method === 'item/completed') {
      session.hasFinalAnswer = this.publishItem(sessionId, params.item) || session.hasFinalAnswer;
    } else if (method === 'error') {
      Assert(Type.Object({ message: Type.String() }), params.error);
      const failure = params.error;
      error(`${failure.message}${params.willRetry ? ' Codex will retry.' : ''}`);
    }
    return false;
  }
}
