import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { setupLogin } from '../src/desktop/login.js';

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('worker sign-in is requested on demand and supports cancel and retry', async () => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'));
  const { document } = dom.window;
  let complete!: () => void;
  let cancel = 0;
  let attempts = 0;
  const login = setupLogin(document, {
    start: async () => { attempts++; if (attempts === 1) throw new Error('Failed'); return 'login-1'; },
    wait: () => new Promise<void>(resolve => { complete = resolve; }),
    cancel: async () => { cancel++; },
  });
  const card = document.getElementById('login')!;
  const start = document.getElementById('login-start') as HTMLButtonElement;
  const abort = document.getElementById('login-cancel') as HTMLButtonElement;
  assert.equal(card.hidden, true);
  login.show();
  assert.equal(card.hidden, false);
  assert.match(card.textContent!, /Meanwhile хранит свои сессии Codex отдельно от ваших\./);
  start.click();
  await flush();
  assert.match(document.getElementById('login-error')!.textContent!, /Sign-in failed/);
  start.click();
  await flush();
  login.show();
  assert.equal(start.hidden, true, 'state refresh must not interrupt an active login');
  abort.click();
  await flush();
  assert.equal(cancel, 1);
  complete();
  await flush();
  assert.equal(card.hidden, false);
  start.click();
  await flush();
  complete();
  await flush();
  login.hide();
  assert.equal(card.hidden, true);
  login.show();
  assert.equal(start.hidden, false);
  assert.equal(abort.hidden, true);
  assert.equal(document.getElementById('login-status')!.textContent, '');
  dom.window.close();
});

test('cancelling while browser opens cancels the late attempt', async () => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'));
  const { document } = dom.window;
  let opened!: (id: string) => void;
  const cancelled: string[] = [];
  const login = setupLogin(document, {
    start: () => new Promise(resolve => { opened = resolve; }),
    wait: async () => {}, cancel: async id => { cancelled.push(id); },
  });
  login.show();
  (document.getElementById('login-start') as HTMLButtonElement).click();
  (document.getElementById('login-cancel') as HTMLButtonElement).click();
  opened('late-login');
  await flush();
  assert.deepEqual(cancelled, ['late-login']);
  assert.equal(document.getElementById('login')!.hidden, false);
  dom.window.close();
});

test('a late cancel failure cannot overwrite a newer sign-in attempt', async () => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'));
  const { document } = dom.window;
  let rejectCancel!: (error: Error) => void;
  let attempts = 0;
  const login = setupLogin(document, {
    start: async () => `login-${++attempts}`,
    wait: () => new Promise(() => {}),
    cancel: () => new Promise((_resolve, reject) => { rejectCancel = reject; }),
  });
  login.show();
  const start = document.getElementById('login-start') as HTMLButtonElement;
  const cancel = document.getElementById('login-cancel') as HTMLButtonElement;
  start.click();
  await flush();
  cancel.click();
  start.click();
  await flush();
  rejectCancel(new Error('late failure'));
  await flush();
  assert.equal(start.hidden, true);
  assert.equal(cancel.hidden, false);
  assert.equal(document.getElementById('login-error')!.hidden, true);
  dom.window.close();
});


test('late completion from a hidden attempt cannot alter the next request', async () => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'));
  const { document } = dom.window;
  let complete!: () => void;
  const login = setupLogin(document, {
    start: async () => 'old', wait: () => new Promise<void>(resolve => { complete = resolve; }),
    cancel: async () => {},
  });
  login.show();
  (document.getElementById('login-start') as HTMLButtonElement).click();
  await flush();
  login.hide();
  login.show();
  complete();
  await flush();
  assert.equal(document.getElementById('login-status')!.textContent, '');
  assert.equal((document.getElementById('login-start') as HTMLButtonElement).hidden, false);
  dom.window.close();
});
