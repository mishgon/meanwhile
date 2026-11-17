import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { setupLogin } from '../src/desktop/login.js';

test('sign-in gates chat, supports cancellation and retry, then opens chat on success', async () => {
  const dom = new JSDOM(`<body><section id="login"><p id="login-status"></p><p id="login-error" hidden></p><button id="login-start"></button><button id="login-cancel" hidden></button></section><textarea id="input"></textarea></body>`);
  const { document } = dom.window;
  let complete!: () => void;
  let cancel = 0;
  let attempts = 0;
  const client = {
    status: async () => 'signed-out' as const,
    start: async () => { attempts++; if (attempts === 1) throw new Error('Connection failed'); return 'login-1'; },
    wait: () => new Promise<void>(resolve => { complete = resolve; }),
    cancel: async () => { cancel++; },
  };
  setupLogin(document, client);
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  await flush();
  assert.equal(document.body.dataset.login, 'required');
  const start = document.getElementById('login-start') as HTMLButtonElement;
  const abort = document.getElementById('login-cancel') as HTMLButtonElement;
  start.click();
  await flush();
  assert.match(document.getElementById('login-error')!.textContent!, /Sign-in failed/);
  start.click();
  await flush();
  assert.equal(abort.hidden, false);
  abort.click();
  await flush();
  assert.equal(cancel, 1);
  complete();
  await flush();
  assert.equal(document.body.dataset.login, 'required');
  start.click();
  await flush();
  complete();
  await flush();
  assert.equal(document.body.dataset.login, 'ready');
  dom.window.close();
});

test('initial account check does not expose a sign-in action', async () => {
  const html = readFileSync('ui/index.html', 'utf8');
  const dom = new JSDOM(html);
  const { document } = dom.window;
  let resolveStatus!: (value: 'signed-in' | 'signed-out') => void;
  setupLogin(document, {
    status: () => new Promise(resolve => { resolveStatus = resolve; }),
    start: async () => 'id', wait: async () => {}, cancel: async () => {},
  });
  const start = document.getElementById('login-start') as HTMLButtonElement;
  assert.equal(document.body.dataset.login, 'checking');
  assert.equal(start.hidden, true);
  resolveStatus('signed-out');
  await Promise.resolve();
  assert.equal(document.body.dataset.login, 'required');
  assert.equal(start.hidden, false);
  assert.equal(start.disabled, false);
  assert.equal(document.getElementById('login-status')!.textContent, '');
  assert.equal(document.querySelector('#login h1, #login img'), null);
  dom.window.close();
});
