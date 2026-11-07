import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit';
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import { Codex } from '../src/codex.js';
import { systemPrompt } from '../src/contracts.js';
import { connectAgent } from '../src/dsh.js';
import { createServer } from './server.js';

class TestAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = [];
  hold?: () => Promise<void>;

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const first = !this.requests.some(request => request.sessionId === options.sessionId);
    this.requests.push(options);
    await this.hold?.();
    if (first) {
      yield { type: 'block-start', index: 0, blockType: 'tool-call' };
      yield { type: 'block-end', index: 0, block: {
        type: 'tool-call', id: ToolCallId('create'), name: 'create_codex_session', arguments: '{}',
      } };
      yield { type: 'finish', reason: { kind: 'tool-calls' } };
    } else {
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: 'Update for the user' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Update for the user' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
}

test('DSH wakes on worker events and isolates simultaneous conversations', { timeout: 10_000 }, async t => {
  const servers = [await createServer(t), await createServer(t)];
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await mountAgentLoopTestDependencies(ctx);
  const model = new TestAdapter();
  ctx.llm.registerAdapter(['mock'], model);
  const harness = await mountAgentLoopTestHarness(ctx);
  const agents = await Promise.all(servers.map(async (server, i) => {
    const agent = await harness.create(SessionId(`session-${i}`), { provider: 'mock', model: 'mock' });
    connectAgent(agent, onEvent => new Codex(process.cwd(), onEvent, server.url));
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: `Task ${i}` }] }));
    await agent.whenIdle();
    return agent;
  }));
  assert.equal(model.requests.length, 4);
  for (const request of model.requests) {
    assert.deepEqual(request.tools?.map(tool => tool.name).sort(),
      ['answer_codex_questions', 'create_codex_session', 'send_to_codex_session']);
    assert.equal(request.messages[0].content[0].type, 'text');
    assert.ok(JSON.stringify(request.messages[0]).includes(systemPrompt.slice(0, 40)));
    assert.ok(!JSON.stringify(request.messages).includes('Current working directory'));
  }

  let release!: () => void;
  let entered!: () => void;
  const blocked = new Promise<void>(resolve => { entered = resolve; });
  model.hold = async () => {
    model.hold = undefined;
    entered();
    await new Promise<void>(resolve => { release = resolve; });
  };
  servers[0].notify('item/completed', {
    threadId: 's1', item: { type: 'agentMessage', text: 'First private report', phase: 'commentary' },
  });
  await blocked;
  agents[0].steer(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Change of plan' }] }));
  servers[1].notify('item/completed', {
    threadId: 's1', item: { type: 'agentMessage', text: 'Second private report', phase: 'final_answer' },
  });
  await servers[1].flush();
  await agents[1].whenIdle();
  assert.ok(JSON.stringify(model.requests.at(-1)).includes('Second private report'));
  assert.ok(!JSON.stringify(model.requests.at(-1)).includes('First private report'));
  release();
  await agents[0].whenIdle();
  const last = model.requests.at(-1)!;
  assert.ok(JSON.stringify(last).includes('Change of plan'));
  assert.ok(!JSON.stringify(last).includes('Second private report'));
  const event = last.messages.find(message => JSON.stringify(message).includes('First private report'));
  assert.equal(event?.role, 'user');
  assert.ok(JSON.stringify(event).includes('codex_message'));
});
