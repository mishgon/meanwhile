import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import LlmRuntime, { createUserMessage, ReasoningEffortId } from '@deepseek-ai/dsh-llm';
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai';
import { load } from 'js-yaml';

test('DSH sends Qwen sampling parameters and switches thinking without leaking previous settings', async t => {
  const requests: Array<Record<string, unknown>> = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const choice of [
      { index: 0, delta: { content: 'Hello' }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'stop' },
    ]) {
      res.write(`data: ${JSON.stringify({ id: 'test', object: 'chat.completion.chunk', choices: [choice] })}\n\n`);
    }
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const patches = load(await readFile(new URL('../dsh/cordis.patch.yml', import.meta.url), 'utf8')) as
    Array<{ id?: string; config?: PiAi.Options }>;
  const config = patches.find(patch => patch.id === 'llm-pi-ai')!.config!;
  const profile = config.providers!.lmrouter;
  profile.baseURL = `http://127.0.0.1:${address.port}/v1`;
  profile.apiKeyEnv = 'MEANWHILE_SAMPLING_TEST_KEY';
  process.env.MEANWHILE_SAMPLING_TEST_KEY = 'test-only';
  t.after(() => { delete process.env.MEANWHILE_SAMPLING_TEST_KEY; });
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(LlmRuntime);
  await ctx.plugin(PiAi, config);
  for (const effort of ['off', 'low', 'medium', 'xhigh', 'off']) {
    for await (const _chunk of ctx.llm.stream({
      provider: 'lmrouter', model: 'Qwen/Qwen3.8-27B-FP8',
      reasoningEffort: ReasoningEffortId(effort), maxTokens: 16384,
      messages: [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Hello' }] })],
    })) {}
    const request = requests.at(-1)!;
    assert.equal(request.model, 'Qwen/Qwen3.8-27B-FP8');
    assert.equal(request.temperature, effort === 'off' ? 0.7 : 1);
    assert.equal(request.top_p, effort === 'off' ? 0.8 : 0.95);
    assert.equal(request.top_k, 20);
    assert.equal(request.min_p, 0);
    assert.equal(request.presence_penalty, effort === 'off' ? 1.5 : 0);
    assert.equal(request.repetition_penalty, 1);
    assert.deepEqual(request.chat_template_kwargs, { enable_thinking: effort !== 'off', preserve_thinking: true });
    assert.equal(request.reasoning_effort, effort === 'off' ? undefined : effort);
  }
  assert.equal(requests.length, 5);
});
