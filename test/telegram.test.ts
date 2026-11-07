import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {test} from 'node:test';
import type {AgentSession, AgentSessionEvent} from '@earendil-works/pi-coding-agent';
import {Bot} from 'grammy';
import {AbortError, Response} from 'node-fetch';
import {connectTelegram} from '../src/telegram.js';
import {createReplyStream} from '../src/telegram-stream.js';

async function fixture() {
  const sent: string[] = [];
  const drafts: string[] = [];
  const bot = new Bot('123:test', {client: {fetch: async (url, options) => {
    if (options?.signal?.aborted) throw new AbortError('Request aborted');
    let result: unknown;
    if (String(url).endsWith('/getMe')) {
      result = {id: 123, is_bot: true, first_name: 'Meanwhile', username: 'meanwhile_test_bot'};
    } else {
      assert.ok(/\/(sendMessage|sendMessageDraft)$/.test(String(url)));
      const payload = JSON.parse(String(options?.body));
      assert.equal(payload.chat_id, 42);
      assert.equal(payload.parse_mode, undefined);
      if (String(url).endsWith('/sendMessageDraft')) {
        drafts.push(payload.text);
        return new Response(JSON.stringify({ok: true, result: true}));
      }
      sent.push(payload.text);
      result = {message_id: sent.length, date: 0,
        chat: {id: 42, type: 'private', first_name: 'User'}, text: payload.text};
    }
    return new Response(JSON.stringify({ok: true, result}));
  }}});
  await bot.init();
  let listener: (event: AgentSessionEvent) => void = () => {};
  const prompts: Array<{text: string; options: unknown}> = [];
  let aborted = false;
  let release!: () => void;
  const run = new Promise<void>(resolve => { release = resolve; });
  const session: Pick<AgentSession, 'prompt' | 'abort' | 'subscribe' | 'messages'> = {
    messages: [],
    prompt: async (text, options) => { prompts.push({text, options}); await run; },
    abort: async () => { aborted = true; release(); },
    subscribe: callback => { listener = callback; return () => { listener = () => {}; }; },
  };
  const bridge = connectTelegram(bot, 42, session);
  const receive = async (text: string, userId = 42, group = false) => {
    await bot.handleUpdate({update_id: 1, message: {
      message_id: 1, date: 0, from: {id: userId, is_bot: false, first_name: 'User'},
      chat: group ? {id: -1, type: 'group', title: 'Group'}
        : {id: userId, type: 'private', first_name: 'User'},
      text, entities: text.startsWith('/') ? [{type: 'bot_command', offset: 0, length: text.length}] : [],
    }});
  };
  const emit = (text: string) => listener({type: 'message_end', message: {
    role: 'assistant', content: [{type: 'text', text}], api: 'openai-completions',
    provider: 'test', model: 'test', timestamp: 0, stopReason: 'stop',
    usage: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0}},
  }});
  return {bot, bridge, receive, emit, sent, drafts, prompts, release, wasAborted: () => aborted,
    emitRaw: (event: AgentSessionEvent) => listener(event)};
}

test('Telegram admits steering during a run and delivers later unsolicited answers', async () => {
  const f = await fixture();
  try {
    await f.receive('Start work');
    await f.receive('Also do another task');
    assert.equal(f.prompts.length, 2);
    assert.deepEqual(f.prompts[1].options, {streamingBehavior: 'steer', expandPromptTemplates: false});
    f.emit('I started the worker.');
    await f.bridge.flush();
    f.release();
    await setImmediate();
    f.emit('The worker finished.');
    await f.bridge.flush();
    assert.deepEqual(f.sent, ['I started the worker.', 'The worker finished.']);
  } finally { f.release(); await f.bridge.close(); }
});

test('Telegram rejects other users and groups and keeps raw worker events hidden', async () => {
  const f = await fixture();
  try {
    await f.receive('Unauthorized', 99);
    await f.receive('Group', 42, true);
    f.emitRaw({type: 'message_end', message: {
      role: 'custom', customType: 'codex_message', content: 'PRIVATE WORKER DATA',
      display: false, timestamp: 0,
    }});
    await f.bridge.flush();
    assert.deepEqual(f.prompts, []);
    assert.deepEqual(f.sent, []);
    await f.receive('/stop');
    assert.equal(f.wasAborted(), true);
  } finally { f.release(); await f.bridge.close(); }
});

test('Telegram splits long output without changing Unicode or interpreting Markdown', async () => {
  const f = await fixture();
  try {
    const text = '**Привет** <tag> ' + '🌍'.repeat(5000);
    f.emit(text);
    await f.bridge.flush();
    assert.equal(f.sent.join(''), text);
    assert.ok(f.sent.every(part => part.length <= 4096));
    await f.bridge.close();
    f.emit('After shutdown');
    await f.bridge.flush();
    assert.equal(f.sent.join(''), text);
  } finally { f.release(); await f.bridge.close(); }
});
test('drafts appear before completion, steering remains available, final text is sent once', async () => {
  const f = await fixture();
  try {
    const partial = {
      role: 'assistant' as const, content: [{type: 'text' as const, text: 'Hello'}],
      api: 'openai-completions' as const, provider: 'test', model: 'test', timestamp: 0,
      stopReason: 'stop' as const,
      usage: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0}},
    };
    f.emitRaw({type: 'message_update', message: partial,
      assistantMessageEvent: {type: 'text_delta', contentIndex: 0, delta: 'Hello', partial}});
    await setImmediate();
    assert.deepEqual(f.drafts, ['Hello']);
    assert.deepEqual(f.sent, []);
    await f.receive('Change of plan');
    assert.equal(f.prompts.length, 1);
    f.emit('Hello world');
    await f.bridge.flush();
    assert.deepEqual(f.sent, ['Hello world']);
    f.emit('Later worker update');
    await f.bridge.flush();
    assert.deepEqual(f.sent, ['Hello world', 'Later worker update']);
  } finally { f.release(); await f.bridge.close(); }
});

test('cancelling a draft does not publish its unfinished text', async () => {
  const f = await fixture();
  try {
    const reply = createReplyStream(f.bot.api, 42, 1234);
    const sending = reply.send();
    reply.update('Unfinished');
    await setImmediate();
    assert.deepEqual(f.drafts, ['Unfinished']);
    reply.cancel();
    await sending;
    assert.deepEqual(f.sent, []);
  } finally { f.release(); await f.bridge.close(); }
});
