import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

test('thinking follows the reply lifecycle and sending stays available during generation', async t => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'), { runScripts: 'outside-only', url: 'https://meanwhile.test' });
  t.after(() => dom.window.close());
  const { window } = dom;
  let receive: (state: unknown) => void = () => {};
  let queuedReceive: (state: unknown) => void = () => {};
  let chooseDesign: (design: string) => void = () => {};
  let resizeViewport: () => void = () => {};
  let frame: FrameRequestCallback | undefined;
  const flush = () => { const callback = frame; frame = undefined; callback?.(0); };
  const sent: string[] = [];
  Object.assign(window, {
    ResizeObserver: class {
      constructor(callback: () => void) { resizeViewport = callback; }
      observe() {}
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frame = callback; return 1; },
    marked: { parse: (text: string) => text },
    DOMPurify: { sanitize: (html: string) => html },
    meanwhile: {
      onDesign: (callback: typeof chooseDesign) => { chooseDesign = callback; },
      ready: async () => undefined,
      subscribe: (callback: typeof receive) => {
        queuedReceive = callback;
        receive = state => { callback(state); flush(); };
      },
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

  const scroll = window.document.getElementById('scroll')!;
  let height = 600;
  Object.defineProperties(scroll, {
    clientHeight: { get: () => height },
    scrollHeight: { get: () => 1200 },
  });
  scroll.scrollTop = 600;
  resizeViewport();
  scroll.scrollTop = 600;
  scroll.dispatchEvent(new window.Event('scroll'));
  height = 440;
  scroll.dispatchEvent(new window.Event('scroll'));
  resizeViewport();
  assert.equal(scroll.scrollTop, 1200);
  scroll.scrollTop = 100;
  scroll.dispatchEvent(new window.Event('scroll'));
  height = 400;
  resizeViewport();
  assert.equal(scroll.scrollTop, 100);
  assert.equal(window.document.documentElement.dataset.design, 'ink');
  chooseDesign('paper');
  assert.equal(window.document.documentElement.dataset.design, 'paper');
  assert.equal(window.localStorage.getItem('chat-design'), 'paper');
  chooseDesign('unknown');
  assert.equal(window.document.documentElement.dataset.design, 'paper');

  state(false);
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  state(true);
  assert.equal(thinking.hidden, false);
  assert.equal(thinking.parentElement?.id, 'scroll');
  assert.equal(draft.nextElementSibling, thinking);
  assert.equal(window.document.getElementById('status')!.textContent, '');
  assert.equal(action.disabled, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  action.click();
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  input.value = 'Next task';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  assert.equal(action.type, 'submit');
  assert.equal(action.disabled, false);
  action.click();
  assert.deepEqual(sent, ['Next task']);
  assert.equal(input.value, '');
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  assert.equal(action.type, 'submit');

  receive({ type: 'draft', draft: { role: 'assistant', text: 'Hello' } });
  assert.equal(draft.textContent, 'Hello');
  const textNode = draft.firstChild;
  receive({ type: 'draft', draft: { role: 'assistant', text: 'Hello' } });
  assert.equal(draft.firstChild, textNode);
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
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

});
