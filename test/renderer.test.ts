import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

test('thinking follows the reply lifecycle and stop remains usable during generation', async t => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'), { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  let receive: (state: unknown) => void = () => {};
  let queuedReceive: (state: unknown) => void = () => {};
  let frame: FrameRequestCallback | undefined;
  const flush = () => { const callback = frame; frame = undefined; callback?.(0); };
  let stops = 0;
  const sent: string[] = [];
  Object.assign(window, {
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frame = callback; return 1; },
    marked: { parse: (text: string) => text },
    DOMPurify: { sanitize: (html: string) => html },
    meanwhile: {
      ready: async () => undefined,
      subscribe: (callback: typeof receive) => {
        queuedReceive = callback;
        receive = state => { callback(state); flush(); };
      },
      stop: async () => { stops++; },
      send: async (text: string) => { sent.push(text); },
    },
  });
  const script = ts.transpileModule(readFileSync('src/desktop/renderer.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  window.eval(`const exports = {};\n${script}`);
  await Promise.resolve();
  const thinking = window.document.getElementById('thinking')!;
  const draft = window.document.getElementById('draft')!;
  const action = window.document.getElementById('send') as HTMLButtonElement;
  const input = window.document.getElementById('input') as HTMLTextAreaElement;
  const state = (busy: boolean) => receive({
    type: 'state', ready: true, messages: [], pending: [], busy,
  });

  state(false);
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  state(true);
  assert.equal(thinking.hidden, false);
  assert.equal(thinking.parentElement?.id, 'scroll');
  assert.equal(draft.nextElementSibling, thinking);
  assert.equal(window.document.getElementById('status')!.textContent, '');
  assert.equal(action.disabled, false);
  assert.equal(action.getAttribute('aria-label'), 'Stop reply');
  action.click();
  assert.equal(stops, 1);
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(stops, 1);
  input.value = 'Next task';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  assert.equal(action.type, 'submit');
  action.click();
  assert.deepEqual(sent, ['Next task']);
  assert.equal(stops, 1);
  assert.equal(input.value, '');
  assert.equal(action.getAttribute('aria-label'), 'Stop reply');
  assert.equal(action.type, 'button');

  receive({ type: 'draft', draft: { role: 'assistant', text: 'Hello' } });
  assert.equal(draft.textContent, 'Hello');
  const textNode = draft.firstChild;
  receive({ type: 'draft', draft: { role: 'assistant', text: 'Hello' } });
  assert.equal(draft.firstChild, textNode);
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, false);
  assert.equal(action.getAttribute('aria-label'), 'Stop reply');
  receive({ type: 'draft' });
  assert.equal(thinking.hidden, false);
  state(false);
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');

  state(true);
  receive({ type: 'error', error: 'Connection lost' });
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  receive({ type: 'draft' });
  assert.equal(thinking.hidden, true);
  const stopped = {
    type: 'state', ready: true, busy: false, pending: [],
    messages: [{ role: 'assistant', text: 'Partial answer', stopped: true }],
  };
  receive(stopped);
  receive(stopped);
  assert.equal(window.document.querySelectorAll('.stopped').length, 1);
  assert.equal(window.document.querySelector('.stopped')!.textContent, 'You stopped');
  assert.ok(window.document.getElementById('messages')!.textContent!.includes('Partial answer'));
  assert.equal(window.document.getElementById('error')!.hidden, true);
  receive({ ...stopped, messages: [{ role: 'assistant', text: '', stopped: true }] });
  assert.equal(window.document.getElementById('messages')!.textContent, 'You stopped');

  receive({ type: 'state', ready: true, busy: true, messages: [], pending: ['Queued'] });
  const pending = window.document.getElementById('pending')!;
  queuedReceive({ type: 'state', ready: true, busy: true, messages: [], pending: [] });
  assert.equal(pending.textContent, 'Queued');
  queuedReceive({
    type: 'state', ready: true, busy: true, pending: [],
    messages: [{ role: 'user', text: 'Queued' }],
  });
  flush();
  assert.equal(pending.textContent, '');
  assert.equal(window.document.getElementById('messages')!.textContent, 'Queued');

  receive({ type: 'state', ready: true, busy: true, pending: [], messages: [
    { role: 'user', text: 'One' }, { role: 'user', text: 'Two' },
    { role: 'assistant', text: 'Answer' },
  ] });
  const rows = window.document.querySelectorAll('#messages > article');
  assert.ok(rows[0].classList.contains('group-start'));
  assert.ok(!rows[0].classList.contains('group-end'));
  assert.ok(!rows[1].classList.contains('group-start'));
  assert.ok(rows[1].classList.contains('group-end'));
  assert.ok(rows[2].classList.contains('group-end'));
  receive({ type: 'draft', draft: { role: 'assistant', text: 'More' } });
  assert.ok(!rows[2].classList.contains('group-end'));
  assert.ok(!draft.classList.contains('group-start'));
  assert.ok(draft.classList.contains('group-end'));
  receive({ type: 'state', ready: true, busy: false, pending: [], messages: [
    { role: 'assistant', text: '', stopped: true },
  ] });
  const notice = window.document.querySelector('#messages > article')!;
  assert.ok(notice.classList.contains('notice'));
  assert.ok(!notice.classList.contains('group-end'));

});
