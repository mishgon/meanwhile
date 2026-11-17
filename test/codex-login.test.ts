import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexLogin } from '../src/codex-login.js';
import { createServer } from './server.js';

test('login waits for the matching completion and checks the isolated account', async t => {
  const server = await createServer(t);
  let signedIn = false;
  server.responses.set('account/read', () => ({ account: signedIn ? { type: 'chatgpt' } : null, requiresOpenaiAuth: true }));
  server.responses.set('account/login/start', () => ({ type: 'chatgpt', loginId: 'login-1', authUrl: 'https://auth.openai.com/authorize' }));
  const login = new CodexLogin('/unused', server.url);
  t.after(() => login.close());
  assert.equal(await login.status(), 'signed-out');
  assert.deepEqual(await login.start(), { loginId: 'login-1', authUrl: 'https://auth.openai.com/authorize' });
  const finished = login.wait('login-1');
  server.notify('account/login/completed', { loginId: 'other', success: true, error: null });
  signedIn = true;
  server.notify('account/login/completed', { loginId: 'login-1', success: true, error: null });
  await finished;
  assert.equal(await login.status(), 'signed-in');
});

test('login failure and cancellation are surfaced and allow retry', async t => {
  const server = await createServer(t);
  let count = 0;
  server.responses.set('account/login/start', () => ({ type: 'chatgpt', loginId: `login-${++count}`, authUrl: 'https://auth.openai.com/authorize' }));
  const login = new CodexLogin('/unused', server.url);
  t.after(() => login.close());
  await login.start();
  const failed = login.wait('login-1');
  server.notify('account/login/completed', { loginId: 'login-1', success: false, error: 'Denied' });
  await assert.rejects(failed, /Denied/);
  await login.start();
  const cancelled = login.wait('login-2');
  await login.cancel('login-2');
  await assert.rejects(cancelled, /cancel/i);
  assert.ok(server.requests.some(request => request.method === 'account/login/cancel'));
});

test('a successful completion requires an authenticated account and is retained until wait', async t => {
  const server = await createServer(t);
  server.responses.set('account/read', () => ({ account: null, requiresOpenaiAuth: true }));
  server.responses.set('account/login/start', () => ({ type: 'chatgpt', loginId: 'login-1', authUrl: 'https://auth.openai.com/authorize' }));
  const login = new CodexLogin('/unused', server.url);
  t.after(() => login.close());
  await login.start();
  server.notify('account/login/completed', { loginId: 'login-1', success: true, error: null });
  await server.flush();
  await assert.rejects(login.wait('login-1'), /did not establish an account/);
});

test('closing a status client interrupts a stalled initialization', { timeout: 2000 }, async t => {
  const server = await createServer(t);
  server.ignoredMethods.add('initialize');
  const login = new CodexLogin('/unused', server.url);
  const statusRequest = login.status();
  while (!server.requests.some(request => request.method === 'initialize')) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await login.close();
  await assert.rejects(statusRequest);
  assert.ok(!server.requests.some(request => request.method === 'account/read'));
});
