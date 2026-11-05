import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import { createAgentSession, DefaultResourceLoader, initTheme, ModelRuntime, SessionManager, SettingsManager, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { Codex } from '../src/codex.js';
import { meanwhileExtension, systemPrompt } from '../src/extension.js';

test('pi isolates Meanwhile context and delivers user steering after waking wait', { timeout: 5000 }, async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'meanwhile-pi-'));
  try {
    await writeFile(join(cwd, 'AGENTS.md'), 'SECRET_PROJECT_INSTRUCTIONS');
    const settingsManager = SettingsManager.inMemory();
    const loader = new DefaultResourceLoader({
      cwd, agentDir: cwd, settingsManager, noExtensions: true, noSkills: true,
      noPromptTemplates: true, noContextFiles: true, systemPrompt,
      extensionFactories: [meanwhileExtension(cwd)],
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
      sessionManager: SessionManager.inMemory(cwd),
      tools: ['create_codex_session', 'send_to_codex_session', 'wait'],
    });
    try {
      assert.deepEqual(session.getActiveToolNames().sort(), ['create_codex_session', 'send_to_codex_session', 'wait']);
      assert.ok(!session.systemPrompt.includes('SECRET_PROJECT_INSTRUCTIONS'));
      await session.bindExtensions({});
      let started!: () => void;
      const waiting = new Promise<void>((resolve) => { started = resolve; });
      t.mock.method(Codex.prototype, 'wait', function (this: Codex, signal?: AbortSignal) {
        started();
        return this.inbox.wait(signal);
      });
      let calls = 0;
      let finalContext = '';
      session.agent.streamFunction = async (_model, context) => {
        finalContext = JSON.stringify(context);
        const first = ++calls === 1;
        const message: AssistantMessage = {
          role: 'assistant', content: first ? [{ type: 'toolCall', id: 'w1', name: 'wait', arguments: {} }]
            : [{ type: 'text', text: 'Got steering' }],
          api: model.api, provider: model.provider, model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: first ? 'toolUse' : 'stop', timestamp: Date.now(),
        };
        const stream = createAssistantMessageEventStream();
        stream.push({ type: 'done', reason: first ? 'toolUse' : 'stop', message });
        return stream;
      };
      const run = session.prompt('Wait for the worker');
      await waiting;
      await session.prompt('Change of plan', { streamingBehavior: 'steer' });
      await run;
      assert.equal(calls, 2);
      assert.ok(finalContext.includes('Change of plan'));
      assert.ok(!finalContext.includes('SECRET_PROJECT_INSTRUCTIONS'));
      const messages = JSON.parse(finalContext).messages;
      assert.equal(messages.at(-2).role, 'toolResult');
      assert.equal(messages.at(-1).role, 'user');
    } finally { session.dispose(); }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
