import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createAssistantMessageEventStream, type AssistantMessage} from '@earendil-works/pi-ai';
import {openTelegramSession} from '../src/telegram-session.js';

test('Telegram uses a persistent isolated pi conversation and saved model settings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'meanwhile-telegram-'));
  try {
    await writeFile(join(dir, 'AGENTS.md'), 'DO_NOT_LOAD_PROJECT_CONTEXT');
    await writeFile(join(dir, 'settings.json'), JSON.stringify({
      defaultProvider: 'openai', defaultModel: 'gpt-6.1-terra',
      modelThinkingLevels: {'openai/gpt-6.1-terra': 'off'},
    }));
    await writeFile(join(dir, 'auth.json'), JSON.stringify({openai: {type: 'api_key', key: 'test-only'}}));
    const sessionDir = join(dir, 'telegram', '123', '42');
    const session = await openTelegramSession(dir, dir, sessionDir);
    let id: string;
    try {
      id = session.sessionId;
      assert.equal(session.thinkingLevel, 'off');
      assert.equal(session.model?.id, 'gpt-6.1-terra');
      assert.ok(!session.systemPrompt.includes('DO_NOT_LOAD_PROJECT_CONTEXT'));
      assert.deepEqual(session.getActiveToolNames().sort(),
        ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session']);
      session.agent.streamFunction = async model => {
        const message: AssistantMessage = {
          role: 'assistant', content: [{type: 'text', text: 'Hello from pi'}],
          api: model.api, model: model.id, provider: model.provider, timestamp: Date.now(),
          stopReason: 'stop', usage: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0}},
        };
        const stream = createAssistantMessageEventStream();
        stream.push({type: 'done', reason: 'stop', message});
        return stream;
      };
      await session.prompt('Remember this conversation');
    } finally {
      await session.extensionRunner.emit({type: 'session_shutdown', reason: 'quit'});
      session.dispose();
    }
    const resumed = await openTelegramSession(dir, dir, sessionDir);
    try {
      assert.equal(resumed.sessionId, id);
      assert.ok(JSON.stringify(resumed.messages).includes('Remember this conversation'));
      assert.equal(resumed.thinkingLevel, 'off');
    } finally {
      await resumed.extensionRunner.emit({type: 'session_shutdown', reason: 'quit'});
      resumed.dispose();
    }
  } finally { await rm(dir, {recursive: true, force: true}); }
});
