import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { createAssistantMessageEventStream, type AssistantMessage, type Context } from '@earendil-works/pi-ai';
import { createAgentSession, DefaultResourceLoader, initTheme, ModelRuntime, SessionManager, SettingsManager, type AgentSession } from '@earendil-works/pi-coding-agent';
import { Codex } from '../src/codex.js';
import type { WorkerAccess } from '../src/worker-access.js';
import { meanwhileExtension, systemPrompt } from '../src/extension.js';
import { createServer } from './server.js';

export function settled(session: AgentSession): Promise<void> {
  return new Promise(resolve => {
    const unsubscribe = session.subscribe(event => {
      if (event.type === 'agent_settled') { unsubscribe(); resolve(); }
    });
  });
}

export async function close(session: AgentSession): Promise<void> {
  await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
  session.dispose();
}

export async function createPi(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'meanwhile-pi-'));
  const sessions: AgentSession[] = [];
  t.after(async () => {
    for (const session of sessions) await close(session);
    await rm(cwd, { recursive: true, force: true });
  });
  const server = await createServer(t);
  await writeFile(join(cwd, 'AGENTS.md'), 'SECRET_PROJECT_INSTRUCTIONS');
  const settingsManager = SettingsManager.inMemory();
  const modelRuntime = await ModelRuntime.create({
    authPath: join(cwd, 'auth.json'), modelsPath: null, refreshOnCreate: false,
  });
  await modelRuntime.setRuntimeApiKey('openai', 'test-only');
  const model = modelRuntime.getModel('openai', 'gpt-6.1-terra');
  assert.ok(model);
  initTheme('dark', false);
  return {
    cwd, server,
    async open(options: {
      workerAccess?: WorkerAccess;
      restoreCount?: number;
      file?: string;
      legacyServer?: Awaited<ReturnType<typeof createServer>>;
      isolatedIds?: string[];
      sessionIds?: string[];
      configureCodex?: (codex: Codex) => void;
      reply?: (context: Context, call: number) => AssistantMessage['content'] | Promise<AssistantMessage['content']>;
    } = {}) {
      const expectedRestores = options.restoreCount ?? ((options.sessionIds?.length ?? 0) + (options.isolatedIds?.length ?? 0));
      let completedRestores = 0;
      let resolveRestores!: () => void;
      const restored = new Promise<void>(resolve => { resolveRestores = resolve; });
      if (!expectedRestores) resolveRestores();
      const doneRestore = () => { if (++completedRestores === expectedRestores) resolveRestores(); };
      const loader = new DefaultResourceLoader({
        cwd, agentDir: cwd, settingsManager, noExtensions: true, noSkills: true,
        noPromptTemplates: true, noContextFiles: true, systemPrompt,
        extensionFactories: [meanwhileExtension(cwd, (onEvent, legacy) => {
          const codex = new Codex(cwd, onEvent, legacy && options.legacyServer ? options.legacyServer.url : server.url);
          options.configureCodex?.(codex);
          const resume = codex.resume.bind(codex);
          const history = codex.syncHistory.bind(codex);
          codex.resume = async (...args) => {
            try { await resume(...args); } catch (error) { doneRestore(); throw error; }
          };
          codex.syncHistory = async (...args) => {
            try { await history(...args); } finally { doneRestore(); }
          };
          return codex;
        }, options.workerAccess)],
      });
      await loader.reload();
      const manager = options.file ? SessionManager.open(options.file) :
        SessionManager.create(cwd, join(cwd, 'sessions'));
      for (const session_id of options.sessionIds ?? []) {
        manager.appendCustomEntry('codex_session', { session_id });
      }
      for (const session_id of options.isolatedIds ?? []) {
        manager.appendCustomEntry('codex_session', { session_id, storage: 'isolated' });
      }
      const { session } = await createAgentSession({
        cwd, agentDir: cwd, settingsManager, resourceLoader: loader, modelRuntime, model,
        sessionManager: manager,
        tools: ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session'],
      });
      sessions.push(session);
      const contexts: string[] = [];
      session.agent.streamFunction = async (_model, context) => {
        contexts.push(JSON.stringify(context));
        const content = await options.reply?.(context, contexts.length) ?? [{ type: 'text', text: 'Update' }];
        const stopReason = content.some(part => part.type === 'toolCall') ? 'toolUse' : 'stop';
        const message: AssistantMessage = {
          role: 'assistant', content, api: model.api, provider: model.provider, model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason, timestamp: Date.now(),
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: 'done', reason: stopReason, message });
        return stream;
      };
      return { session, contexts, loader, restored };
    },
  };
}
