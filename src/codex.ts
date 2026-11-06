import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Rpc, type ServerMessage } from './rpc.js';

interface CodexQuestion {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: Array<{ label: string; description: string }> | null;
}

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
  private closed = false;

  constructor(
    private readonly cwd: string,
    private readonly onEvent: (event: CodexEvent) => void,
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
    })();
  }

  async create(): Promise<string> {
    const rpc = await this.connect();
    const result = await rpc.request('thread/start', {
      cwd: this.cwd, approvalPolicy: 'on-request', approvalsReviewer: 'user',
    });
    const { thread: { id } } = result as { thread: { id: string } };
    this.sessions.set(id, { turnId: null, hasFinalAnswer: false });
    return id;
  }

  async send(sessionId: string, message: string): Promise<void> {
    if (!this.sessions.has(sessionId)) throw new Error('Unknown session in this Meanwhile process');
    const rpc = await this.connect();
    const active = this.sessions.get(sessionId)!.turnId;
    const params = { threadId: sessionId, input: [{ type: 'text', text: message, text_elements: [] }] };
    if (active) {
      await rpc.request('turn/steer', { ...params, expectedTurnId: active });
    } else {
      await rpc.request('turn/start', params);
    }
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

  private receive({ method, params = {}, id }: ServerMessage): boolean {
    if (this.closed) return false;
    const sessionId = params.threadId as string | undefined;
    const session = sessionId === undefined ? undefined : this.sessions.get(sessionId);
    if (id !== undefined && sessionId === undefined) {
      this.onEvent({ type: 'codex_error', message: `Unsupported Codex request rejected: ${method}` });
      return false;
    }
    if (!session || sessionId === undefined) return false;
    const error = (message: string) => this.onEvent({ type: 'codex_error', session_id: sessionId, message });
    if (id !== undefined) {
      if (method === 'item/tool/requestUserInput') {
        const questions = params.questions as CodexQuestion[];
        this.questions.set(id, { sessionId, questions });
        this.onEvent({ type: 'codex_questions', session_id: sessionId, request_id: id,
          questions, isBlocking: params.isBlocking === true });
        return true;
      }
      error(`Unsupported Codex request rejected (${method}); no permission granted.`);
    } else if (method === 'serverRequest/resolved') {
      const requestId = params.requestId as string | number;
      if (this.questions.get(requestId)?.sessionId === sessionId) this.questions.delete(requestId);
    } else if (method === 'turn/started') {
      const turn = params.turn as { id: string };
      session.turnId = turn.id;
      session.hasFinalAnswer = false;
    } else if (method === 'turn/completed') {
      const turn = params.turn as { id: string; status: string; error?: { message: string } | null };
      if (session.turnId !== turn.id) return false;
      session.turnId = null;
      if (turn.status !== 'completed' || !session.hasFinalAnswer) {
        error(turn.error?.message ?? `Codex turn ${turn.status} without a final answer.`);
      }
    } else if (method === 'item/completed') {
      const item = params.item as { type: string; text?: string; phase?: 'commentary' | 'final_answer' | null };
      if (item.type === 'agentMessage' && typeof item.text === 'string') {
        if (item.phase !== 'commentary') session.hasFinalAnswer = true;
        this.onEvent({ type: 'codex_message', session_id: sessionId,
          message: item.text, phase: item.phase ?? null });
      }
    } else if (method === 'error') {
      const failure = params.error as { message: string };
      error(`${failure.message}${params.willRetry ? ' Codex will retry.' : ''}`);
    }
    return false;
  }
}
