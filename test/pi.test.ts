import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import { createAgentSession, DefaultResourceLoader, initTheme, ModelRuntime, SessionManager, SettingsManager, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { Codex, RestoreError } from '../src/codex.js';
import { meanwhileExtension, systemPrompt } from '../src/extension.js';
import { createServer } from './server.js';

test('resume reports changed failures, but stays quiet for an already delivered failure', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const cwd = await mkdtemp(join(tmpdir(), 'meanwhile-resume-'));
  try {
    const settingsManager = SettingsManager.inMemory();
    const modelRuntime = await ModelRuntime.create({
      authPath: join(cwd, 'auth.json'), modelsPath: null, refreshOnCreate: false,
    });
    await modelRuntime.setRuntimeApiKey('openai', 'test-only');
    const model = modelRuntime.getModel('openai', 'gpt-6.1-terra');
    assert.ok(model);
    let calls = 0;
    let sessionFile: string | undefined;
    for (const [stage, failure, expectedCalls] of [
      ['connect', 'first failure', 1], ['connect', 'first failure', 1],
      ['connect', 'changed failure', 2], ['connect', null, 2],
      ['connect', 'changed failure', 3], ['connect', 'changed failure', 3],
      ['history', 'changed failure', 4], ['history', 'changed failure', 4],
      ['connect', 'changed failure', 5], ['history', 'changed failure', 5],
      ['history', null, 5], ['history', 'changed failure', 6],
    ] as const) {
      const loader = new DefaultResourceLoader({
        cwd, agentDir: cwd, settingsManager, noExtensions: true, noSkills: true,
        noPromptTemplates: true, noContextFiles: true, systemPrompt,
        extensionFactories: [meanwhileExtension(cwd, onEvent => {
          const codex = new Codex(cwd, onEvent, server.url);
          const resume = codex.resume.bind(codex);
          codex.resume = async (...args) => {
            if (failure) throw new RestoreError(stage, new Error(failure));
            return resume(...args);
          };
          return codex;
        })],
      });
      await loader.reload();
      const manager = sessionFile ? SessionManager.open(sessionFile) :
        SessionManager.create(cwd, join(cwd, 'sessions'));
      if (!sessionFile) manager.appendCustomEntry('codex_session', { session_id: 's1' });
      const { session } = await createAgentSession({
        cwd, agentDir: cwd, settingsManager, resourceLoader: loader, modelRuntime, model,
        sessionManager: manager, tools: [],
      });
      try {
        let settle!: () => void;
        const settled = new Promise<void>(resolve => { settle = resolve; });
        session.subscribe(event => { if (event.type === 'agent_settled') settle(); });
        session.agent.streamFunction = async () => {
          calls++;
          const message: AssistantMessage = {
            role: 'assistant', content: [{ type: 'text', text: 'Connection update' }],
            api: model.api, provider: model.provider, model: model.id,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'stop', timestamp: Date.now(),
          };
          const stream = createAssistantMessageEventStream();
          stream.push({ type: 'done', reason: 'stop', message });
          return stream;
        };
        const previousCalls = calls;
        await session.bindExtensions({});
        if (expectedCalls > previousCalls) await settled;
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(calls, expectedCalls);
        sessionFile = manager.getSessionFile()!;
      } finally {
        await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
        session.dispose();
      }
    }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('pi wakes on worker messages, accepts steering, and ignores worker events after shutdown', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const cwd = await mkdtemp(join(tmpdir(), 'meanwhile-pi-'));
  try {
    await writeFile(join(cwd, 'AGENTS.md'), 'SECRET_PROJECT_INSTRUCTIONS');
    const settingsManager = SettingsManager.inMemory();
    const loader = new DefaultResourceLoader({
      cwd, agentDir: cwd, settingsManager, noExtensions: true, noSkills: true,
      noPromptTemplates: true, noContextFiles: true, systemPrompt,
      extensionFactories: [meanwhileExtension(cwd, onEvent => new Codex(cwd, onEvent, server.url))],
    });
    await loader.reload();
    initTheme('dark', false);
    const tools = loader.getExtensions().extensions.flatMap(extension => [...extension.tools.values()]);
    assert.equal(tools.length, 3);
    for (const { definition } of tools) {
      const row = new ToolExecutionComponent(definition.name, 'call-1', { session_id: 'private-id' },
        {}, definition, { requestRender() {} } as TUI, cwd);
      assert.deepEqual(row.render(80), [], 'streaming call must be invisible');
      row.setArgsComplete();
      row.markExecutionStarted();
      assert.deepEqual(row.render(80), [], 'running call must be invisible');
      row.updateResult({ content: [{ type: 'text', text: 'raw agent report' }], isError: false });
      for (const expanded of [false, true]) {
        row.setExpanded(expanded);
        assert.deepEqual(row.render(40), []);
        assert.deepEqual(row.render(120), []);
      }
      row.updateResult({ content: [{ type: 'text', text: 'Codex disconnected' }], isError: true });
      assert.match(row.render(80).join('\n'), /Codex disconnected/);
      assert.ok(!row.render(80).join('\n').includes('private-id'));
    }
    const modelRuntime = await ModelRuntime.create({
      authPath: join(cwd, 'auth.json'), modelsPath: null, refreshOnCreate: false,
    });
    await modelRuntime.setRuntimeApiKey('openai', 'test-only');
    const model = modelRuntime.getModel('openai', 'gpt-6.1-terra');
    assert.ok(model);
    const { session } = await createAgentSession({
      cwd, agentDir: cwd, settingsManager, resourceLoader: loader, modelRuntime, model,
      sessionManager: SessionManager.create(cwd, join(cwd, 'sessions')),
      tools: ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session'],
    });
    try {
      assert.deepEqual(session.getActiveToolNames().sort(), ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session']);
      assert.ok(!session.systemPrompt.includes('SECRET_PROJECT_INSTRUCTIONS'));
      assert.ok(session.systemPrompt.startsWith(systemPrompt));
      assert.ok(!session.systemPrompt.includes('You are a coding assistant'));
      await session.bindExtensions({});
      let calls = 0;
      let answered = false;
      let finalContext = '';
      let release: (() => void) | undefined;
      let entered!: () => void;
      const streaming = new Promise<void>((resolve) => { entered = resolve; });
      session.agent.streamFunction = async (_model, context) => {
        finalContext = JSON.stringify(context);
        const first = ++calls === 1;
        if (calls === 4) {
          entered();
          await new Promise<void>((resolve) => { release = resolve; });
        }
        const answer = context.messages.some(message => message.role === 'user' &&
          JSON.stringify(message.content).includes('Which project?')) && !answered;
        if (answer) answered = true;
        const toolUse = first || answer;
        const message: AssistantMessage = {
          role: 'assistant', content: first
            ? [{ type: 'toolCall', id: 'c1', name: 'create_codex_session', arguments: {} }]
            : answer ? [{ type: 'toolCall', id: 'a1', name: 'answer_codex_questions', arguments: {
              session_id: 's1', request_id: 'question-request', answers: { scope: { answers: ['Meanwhile'] } },
            } }] : [{ type: 'text', text: 'Update for the user' }],
          api: model.api, provider: model.provider, model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: toolUse ? 'toolUse' : 'stop', timestamp: Date.now(),
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: 'done', reason: toolUse ? 'toolUse' : 'stop', message });
        return stream;
      };
      await session.prompt('Create a worker');
      assert.ok(session.sessionManager.getBranch().some(entry =>
        entry.type === 'custom' && entry.customType === 'codex_session' &&
        JSON.stringify(entry.data) === '{"session_id":"s1"}'));
      await session.prompt('An unrelated question');
      assert.equal(calls, 3);
      server.notify('item/completed', { threadId: 's1', item: { type: 'agentMessage', id: 'm1', text: 'First report', phase: 'commentary' } });
      await streaming;
      await session.prompt('Change of plan', { streamingBehavior: 'steer' });
      server.notify('item/completed', { threadId: 's1', item: { type: 'agentMessage', id: 'm2', text: 'Final report', phase: 'final_answer' } });
      await server.flush();
      const settled = new Promise<void>((resolve) => {
        const unsubscribe = session.subscribe((event) => {
          if (event.type === 'agent_settled') { unsubscribe(); resolve(); }
        });
      });
      release!();
      await settled;
      assert.ok(finalContext.includes('Change of plan'));
      assert.ok(finalContext.includes('Final report'));
      assert.ok(!finalContext.includes('SECRET_PROJECT_INSTRUCTIONS'));
      const custom = session.messages.filter(message => message.role === 'custom');
      assert.equal(custom.length, 2);
      assert.ok(custom.every(message => message.role === 'custom' && !message.display));
      const messages = JSON.parse(finalContext).messages as Array<{ role: string; content: unknown }>;
      assert.equal(messages.find(message => JSON.stringify(message.content).includes('Final report'))?.role, 'user');
      const answeredRun = new Promise<void>((resolve) => {
        const unsubscribe = session.subscribe((event) => {
          if (event.type === 'agent_settled') { unsubscribe(); resolve(); }
        });
      });
      server.notify('item/tool/requestUserInput', { threadId: 's1', isBlocking: true, questions: [{
        id: 'scope', header: 'Scope', question: 'Which project?', isOther: true, isSecret: false, options: null,
      }] }, 'question-request');
      await answeredRun;
      await server.flush();
      assert.deepEqual(server.replies, [{
        id: 'question-request', result: { answers: { scope: { answers: ['Meanwhile'] } } },
      }]);
      const toolReply = session.messages.find(message => message.role === 'toolResult' && message.toolCallId === 'a1');
      assert.ok(toolReply?.role === 'toolResult');
      assert.equal(toolReply.isError, false);
      assert.deepEqual(toolReply.content, [{ type: 'text', text: '{"error":null}' }]);
      const count = calls;
      server.notify('item/completed', { threadId: 's1', item: { type: 'agentMessage', text: 'Late report' } });
      await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'new' });
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(!JSON.stringify(session.messages).includes('Late report'));
      assert.equal(calls, count);
      server.responses.set('thread/turns/list', () => ({ data: [{
        id: 't1', status: 'completed', items: [
          { type: 'agentMessage', id: 'm1', text: 'First report', phase: 'commentary' },
          { type: 'agentMessage', id: 'm2', text: 'Final report', phase: 'final_answer' },
          { type: 'agentMessage', id: 'm3', text: 'Missed report', phase: 'final_answer' },
        ],
      }], nextCursor: null }));
      const restoredLoader = new DefaultResourceLoader({
        cwd, agentDir: cwd, settingsManager, noExtensions: true, noSkills: true,
        noPromptTemplates: true, noContextFiles: true, systemPrompt,
        extensionFactories: [meanwhileExtension(cwd, onEvent => new Codex(cwd, onEvent, server.url))],
      });
      await restoredLoader.reload();
      const { session: restored } = await createAgentSession({
        cwd, agentDir: cwd, settingsManager, resourceLoader: restoredLoader, modelRuntime, model,
        sessionManager: SessionManager.open(session.sessionManager.getSessionFile()!),
        tools: ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session'],
      });
      try {
        restored.agent.streamFunction = session.agent.streamFunction;
        const recovered = new Promise<void>(resolve => {
          const unsubscribe = restored.subscribe(event => {
            if (event.type === 'agent_settled') { unsubscribe(); resolve(); }
          });
        });
        await restored.bindExtensions({});
        await recovered;
        const reports = restored.messages.filter(m => m.role === 'custom' && m.customType === 'codex_message');
        assert.equal(reports.length, 3, 'persisted messages must not be replayed');
        assert.ok(JSON.stringify(reports.at(-1)).includes('Missed report'));
        const disk = SessionManager.open(restored.sessionManager.getSessionFile()!);
        assert.ok(disk.getBranch().some(entry => entry.type === 'custom_message' &&
          JSON.stringify(entry.details ?? {}).includes('s1:item:m3')));
        assert.deepEqual(server.requests.filter(r => r.method === 'thread/resume')
          .map(r => r.params?.threadId), ['s1']);
        assert.equal(server.requests.filter(r => r.method === 'thread/start').length, 1);
      } finally {
        await restored.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
        restored.dispose();
      }

    } finally {
      await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
      session.dispose();
    }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
