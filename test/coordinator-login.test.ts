import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { CoordinatorLogin } from '../src/coordinator-login.js';

test('uses Pi OAuth and selects an available OpenAI model after login', async () => {
  const calls: string[] = [];
  const model = { provider: 'openai', id: 'gpt-6.1-sol' };
  const session = {
    modelRuntime: {
      login: async (provider: string, type: string, interaction: Parameters<AgentSession['modelRuntime']['login']>[2], options: NonNullable<Parameters<AgentSession['modelRuntime']['login']>[3]>) => {
        calls.push(provider, type, options.getDeviceId!());
        interaction.notify({ type: 'auth_url', url: 'https://auth.openai.com/example' });
      },
      getAvailableSnapshot: () => [model],
    },
    setModel: async (selected: unknown) => { assert.equal(selected, model); },
  } as unknown as AgentSession;
  const login = new CoordinatorLogin(session, () => 'device', url => calls.push(url));
  await login.start();
  assert.deepEqual(calls, ['openai', 'oauth', 'device', 'https://auth.openai.com/example']);
});

test('cancellation aborts the flow and suppresses late completion', async () => {
  let resolve!: () => void;
  let signal!: AbortSignal;
  let selected = false;
  const session = {
    modelRuntime: {
      login: (_provider: string, _type: string, interaction: Parameters<AgentSession['modelRuntime']['login']>[2]) => {
        signal = interaction.signal!;
        return new Promise<void>(r => { resolve = r; });
      },
      getAvailableSnapshot: () => [{ provider: 'openai', id: 'gpt-6.1-sol' }],
    },
    setModel: async () => { selected = true; },
  } as unknown as AgentSession;
  const login = new CoordinatorLogin(session, () => 'device', () => {});
  const pending = login.start();
  login.cancel();
  assert.equal(signal.aborted, true);
  resolve();
  await assert.rejects(pending, /cancel/i);
  assert.equal(selected, false);
});

test('Pi callback supports cancellation, retry and an isolated OAuth credential', async t => {
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { get } = await import('node:http');
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const dir = await mkdtemp(join(tmpdir(), 'meanwhile-oauth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    assert.equal(String(input), 'https://auth.openai.com/api/accounts/oauth/token');
    return new Response(JSON.stringify({
      access_token: 'test-access', refresh_token: 'test-refresh', id_token: 'test-id',
      expires_in: 3600, scope: 'chatgpt.tokens.use.direct',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: join(dir, 'models.json'),
    modelsStorePath: join(dir, 'models-store.json'), refreshOnCreate: false });
  let selected: unknown;
  const session = { modelRuntime: runtime, setModel: async (model: unknown) => { selected = model; } } as unknown as AgentSession;
  let notify!: (url: string) => void;
  const urlReady = () => new Promise<string>(resolve => { notify = resolve; });
  const login = new CoordinatorLogin(session, () => '11111111-1111-4111-8111-111111111111', url => notify(url));
  let urlPromise = urlReady();
  const cancelled = login.start();
  await urlPromise;
  login.cancel();
  await assert.rejects(cancelled);
  urlPromise = urlReady();
  const retry = login.start();
  const url = new URL(await urlPromise);
  assert.equal(url.hostname, 'auth.openai.com');
  assert.equal(url.searchParams.get('agent_name_hint'), 'Meanwhile');
  const state = url.searchParams.get('state');
  await new Promise<void>((resolve, reject) => {
    get(`http://127.0.0.1:1455/auth/callback?code=test-code&client_id=test-client&state=${state}`, response => {
      response.resume();
      response.on('end', resolve);
    }).on('error', reject);
  });
  await retry;
  assert.equal((selected as { provider: string }).provider, 'openai');
  const auth = JSON.parse(await readFile(join(dir, 'auth.json'), 'utf8'));
  assert.equal(auth.openai.type, 'oauth');
  assert.equal(auth.openai.access, 'test-access');
});

test('reconnecting preserves an available selected model and reasoning setting', async () => {
  const model = { provider: 'openai', id: 'chosen-model' };
  let selected = false;
  const session = {
    model,
    modelRuntime: {
      hasConfiguredAuth: () => true,
      login: async () => {},
      getAvailableSnapshot: () => [model, { provider: 'openai', id: 'gpt-6.1-sol' }],
    },
    setModel: async () => { selected = true; },
  } as unknown as AgentSession;
  await new CoordinatorLogin(session, () => 'device', () => {}).start();
  assert.equal(selected, false);
});

test('a failed reconnection leaves the previous provider and model untouched', async () => {
  const model = { provider: 'other', id: 'chosen-model' };
  let selected = false;
  const session = {
    model,
    modelRuntime: { hasConfiguredAuth: () => true, login: async () => { throw new Error('offline'); } },
    setModel: async () => { selected = true; },
  } as unknown as AgentSession;
  await assert.rejects(new CoordinatorLogin(session, () => 'device', () => {}).start());
  assert.equal(selected, false);
  assert.equal(session.model, model);
});

test('connecting ChatGPT switches from another provider to an available OpenAI model', async () => {
  const model = { provider: 'other', id: 'old' };
  const openai = { provider: 'openai', id: 'gpt-6.1-sol' };
  let selected: unknown;
  const session = {
    model,
    modelRuntime: { hasConfiguredAuth: () => true, login: async () => {}, getAvailableSnapshot: () => [model, openai] },
    setModel: async (value: unknown) => { selected = value; },
  } as unknown as AgentSession;
  await new CoordinatorLogin(session, () => 'device', () => {}).start();
  assert.equal(selected, openai);
});
