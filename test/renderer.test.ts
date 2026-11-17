import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { findChatMatches, revealChatMatch } from '../src/desktop/search.js';

test('thinking follows the reply lifecycle and sending stays available during generation', async t => {
  const dom = new JSDOM(readFileSync('ui/index.html', 'utf8'), { runScripts: 'outside-only', url: 'https://meanwhile.test' });
  t.after(() => dom.window.close());
  const { window } = dom;
  let receive: (state: unknown) => void = () => {};
  let queuedReceive: (state: unknown) => void = () => {};
  let stops = 0;
  let coordinatorStarts = 0;
  let coordinatorCancels = 0;
  const preferenceChanges: unknown[] = [];
  let resizeViewport: () => void = () => {};
  let frame: FrameRequestCallback | undefined;
  const flush = () => { const callback = frame; frame = undefined; callback?.(0); };
  const sent: string[] = [];
  const sentFiles: string[][] = [];
  let failSend = false;
  let pickedFiles = [{ id: 'one', name: 'отчёт.txt', path: '/attachments/one/отчёт.txt' }];
  Object.assign(window, {
    require: () => ({ findChatMatches, revealChatMatch, setupLogin: () => ({ show: () => {}, hide: () => {} }) }),
    CSS: { highlights: new Map() },
    Highlight: class { constructor(..._ranges: Range[]) {} },
    ResizeObserver: class {
      constructor(callback: () => void) { resizeViewport = callback; }
      observe() {}
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => { frame = callback; return 1; },
    marked: { parse: (text: string) => text },
    DOMPurify: { sanitize: (html: string) => html },
    meanwhile: {
      coordinatorStart: async () => { coordinatorStarts++; },
      coordinatorCancel: async () => { coordinatorCancels++; },
      getTheme: async () => 'system',
      setTheme: async (value: string) => { preferenceChanges.push({ theme: value }); },
      setPreference: async (value: unknown) => { preferenceChanges.push(value); },
      stop: async () => { stops++; },
      ready: async () => undefined,
      subscribe: (callback: typeof receive) => {
        queuedReceive = callback;
        receive = state => { callback(state); flush(); };
      },
      attach: async () => pickedFiles,
      send: async (text: string, files: string[] = []) => {
        if (failSend) throw new Error('Disconnected');
        sent.push(text);
        sentFiles.push(files);
      },
    },
  });
  const script = ts.transpileModule(readFileSync('src/desktop/renderer.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  window.Range.prototype.getBoundingClientRect = () => new window.DOMRect();
  window.eval(`const exports = {};\n${script}`);
  await Promise.resolve();
  const theme = window.document.getElementById('theme-select') as HTMLSelectElement;
  assert.equal(theme.value, 'system');
  assert.equal(theme.disabled, false);
  theme.value = 'dark';
  theme.dispatchEvent(new window.Event('change'));
  await Promise.resolve();
  assert.deepEqual(preferenceChanges.pop(), { theme: 'dark' });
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

  receive({ type: 'state', ready: false, coordinatorRequired: true,
    messages: [{ role: 'user', text: 'Restored history' }], pending: [], busy: false });
  assert.equal(window.document.getElementById('messages')!.textContent, 'Restored history');
  assert.equal(window.document.getElementById('coordinator-connect')!.hidden, false);
  (window.document.getElementById('coordinator-start') as HTMLButtonElement).click();
  assert.equal(coordinatorStarts, 1);
  receive({ type: 'state', ready: false, coordinatorRequired: true, coordinatorConnecting: true,
    messages: [{ role: 'user', text: 'Restored history' }], pending: [], busy: false });
  (window.document.getElementById('coordinator-cancel') as HTMLButtonElement).click();
  assert.equal(coordinatorCancels, 1);
  receive({ type: 'state', ready: false, coordinatorRequired: true,
    messages: [{ role: 'user', text: 'Restored history' }], pending: [], busy: false });
  assert.equal(window.document.getElementById('coordinator-error')!.hidden, true);
  assert.equal((window.document.getElementById('coordinator-start') as HTMLButtonElement).hidden, false);
  assert.equal(input.disabled, true);
  state(false);
  assert.equal(window.document.getElementById('coordinator-connect')!.hidden, true);
  input.value = 'Keep this draft';
  (window.document.getElementById('settings-toggle') as HTMLButtonElement).click();
  (window.document.getElementById('coordinator-reconnect') as HTMLButtonElement).click();
  assert.equal(input.disabled, true);
  assert.equal(input.value, 'Keep this draft');
  assert.equal(coordinatorStarts, 2);
  assert.equal(window.document.getElementById('settings')!.hidden, true);
  assert.equal(window.document.getElementById('coordinator-connect')!.hidden, false);
  input.value = '';
  state(false);
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.hidden, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  state(true);
  assert.equal(thinking.hidden, false);
  assert.equal(thinking.parentElement?.id, 'scroll');
  assert.equal(draft.nextElementSibling, thinking);
  assert.equal(window.document.getElementById('status')!.textContent, '');
  assert.equal(action.disabled, false);
  assert.equal(action.getAttribute('aria-label'), 'Stop reply');
  assert.equal(action.dataset.action, 'stop');
  assert.equal(action.hidden, false);
  assert.equal(window.document.getElementById('stop-icon')!.hasAttribute('hidden'), false);
  assert.equal(window.document.getElementById('send-icon')!.hasAttribute('hidden'), true);
  action.click();
  assert.equal(stops, 1);
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(stops, 1, 'Empty Enter must not stop a reply');
  input.value = 'Next task';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  assert.equal(action.type, 'submit');
  assert.equal(action.hidden, false);
  assert.equal(action.disabled, false);
  action.click();
  assert.deepEqual(sent, ['Next task']);
  assert.equal(input.value, '');
  assert.equal(action.getAttribute('aria-label'), 'Stop reply');
  assert.equal(action.type, 'submit');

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
  assert.equal(action.hidden, true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');

  state(true);
  receive({ type: 'error', error: 'Connection lost' });
  assert.equal(thinking.hidden, true);
  assert.equal(action.disabled, true);
  assert.equal(action.hidden, true);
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

  // Streamed text changes do not need to regroup the whole conversation.
  const queryRows = scroll.querySelectorAll.bind(scroll);
  let groupScans = 0;
  scroll.querySelectorAll = ((selectors: string) => {
    if (selectors === '.message') groupScans++;
    return queryRows(selectors);
  }) as typeof scroll.querySelectorAll;
  receive({ type: 'draft', draft: { role: 'assistant', text: 'More text' } });
  receive({ type: 'draft', draft: { role: 'assistant', text: 'More text still' } });
  assert.equal(groupScans, 0);
  receive({ type: 'draft' });
  assert.equal(groupScans, 1);
  assert.ok(rows[2].classList.contains('group-end'));
  assert.equal(thinking.hidden, false);
  receive({ type: 'draft', draft: { role: 'assistant', text: '<br>' } });
  assert.equal(groupScans, 2, 'Thinking visibility changes even when rendered text is empty');
  assert.equal(thinking.hidden, true);
  receive({ type: 'draft', draft: { role: 'assistant', text: 'Reply' } });
  assert.equal(groupScans, 3);
  receive({ type: 'draft', draft: { role: 'assistant', text: '<span class="message user">Nested</span>' } });
  assert.equal(groupScans, 4, 'Nested message elements participate in grouping');
  assert.ok(draft.querySelector('.message')!.classList.contains('group-start'));
  receive({ type: 'draft', draft: { role: 'assistant', text: 'Reply again' } });
  assert.equal(groupScans, 5, 'Removing a nested message also regroups');
  receive({ type: 'state', ready: true, busy: true, pending: ['Queued'], messages: [
    { role: 'assistant', text: 'Answer' },
  ] });
  assert.equal(groupScans, 6, 'Full state changes always regroup pending messages');
  assert.ok(pending.firstElementChild!.classList.contains('group-end'));
  scroll.querySelectorAll = queryRows as typeof scroll.querySelectorAll;

  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', metaKey: true }));
  const searchBar = window.document.getElementById('search-bar')!;
  const searchInput = window.document.getElementById('search-input') as HTMLInputElement;
  assert.equal(searchBar.hidden, false);
  assert.equal(window.document.activeElement, searchInput);
  searchInput.value = 'Answer';
  searchInput.dispatchEvent(new window.Event('input'));
  assert.equal(window.document.getElementById('search-count')!.textContent, '1 / 1');
  window.document.getElementById('search-previous')!.click();
  assert.equal(window.document.getElementById('search-count')!.textContent, '1 / 1');
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(searchBar.hidden, true);
  assert.equal(window.document.activeElement, input);
  assert.equal(window.document.getElementById('search-count')!.textContent, '');
  window.document.getElementById('settings-toggle')!.click();
  assert.equal(window.document.getElementById('settings')!.hidden, false);
  assert.equal(scroll.hidden, true);
  assert.equal(window.document.getElementById('settings-title')!.textContent, 'Settings');
  assert.equal(window.document.getElementById('footer')!.hidden, true);
  receive({ type: 'state', ready: true, busy: false, messages: [], pending: [], preferences: {
    models: [{ provider: 'test', id: 'one', name: 'First' }], provider: 'test', model: 'one',
    efforts: ['off', 'low'], effort: 'low',
  } });
  const effort = window.document.getElementById('effort-select') as HTMLSelectElement;
  assert.equal(effort.value, 'low');
  effort.value = 'off';
  effort.dispatchEvent(new window.Event('change'));
  assert.equal(JSON.stringify(preferenceChanges.at(-1)), JSON.stringify({ effort: 'off' }));
  assert.equal((window.document.getElementById('settings-fields') as HTMLFieldSetElement).disabled, true);
  window.document.getElementById('settings-close')!.click();
  assert.equal(window.document.getElementById('settings')!.hidden, true);
  assert.equal(scroll.hidden, false);

  state(false);
  input.value = '';
  const attach = window.document.getElementById('attach') as HTMLButtonElement;
  const attachments = window.document.getElementById('attachments')!;
  attach.click();
  assert.equal(action.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attachments.textContent, 'отчёт.txt×');
  assert.equal(action.hidden, false);
  attachments.querySelector('button')!.click();
  assert.equal(attachments.hidden, true);
  assert.equal(action.hidden, true);
  pickedFiles = [];
  attach.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attachments.hidden, true);
  pickedFiles = [{ id: 'one', name: 'отчёт.txt', path: '/attachments/one/отчёт.txt' }];
  attach.click();
  await new Promise(resolve => setImmediate(resolve));
  failSend = true;
  window.document.getElementById('composer')!.dispatchEvent(new window.Event('submit'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attachments.textContent, 'отчёт.txt×');
  failSend = false;
  state(true);
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  window.document.getElementById('composer')!.dispatchEvent(new window.Event('submit'));
  assert.equal(sent.at(-1), '');
  assert.equal(JSON.stringify(sentFiles.at(-1)), '["one"]');
  assert.equal(attachments.hidden, true);

});

test('chat search spans Markdown nodes and excludes controls', () => {
  const dom = new JSDOM('<main><header>Needle</header><article class="message assistant">A <b>nee</b>dle and NEEDLE. [a+b]</article><article class="message user">Привет</article><input value="needle"></main>');
  const root = dom.window.document.querySelector('main')!;
  assert.deepEqual(findChatMatches(root, 'needle').map(range => range.toString()), ['needle', 'NEEDLE']);
  assert.deepEqual(findChatMatches(root, '[a+b]').map(range => range.toString()), ['[a+b]']);
  assert.deepEqual(findChatMatches(root, 'ПРИВЕТ').map(range => range.toString()), ['Привет']);
  assert.equal(findChatMatches(root, '').length, 0);
  dom.window.close();
});

test('search reveals matches in horizontal code and table scrollers', () => {
  for (const tag of ['pre', 'table']) {
    const content = tag === 'pre' ? '<code>needle</code>' : '<tbody><tr><td>needle</td></tr></tbody>';
    const dom = new JSDOM(`<main><${tag}>${content}</${tag}></main>`);
    const root = dom.window.document.querySelector('main')!;
    const container = dom.window.document.querySelector(tag)! as HTMLElement;
    Object.defineProperties(container, {
      scrollWidth: { value: 900 }, clientWidth: { value: 200 },
    });
    const range = dom.window.document.createRange();
    range.selectNodeContents(dom.window.document.createTreeWalker(container, dom.window.NodeFilter.SHOW_TEXT).nextNode()!);
    range.getBoundingClientRect = () => new dom.window.DOMRect(700 - container.scrollLeft, 50, 40, 20);
    revealChatMatch(range, root);
    assert.equal(container.scrollLeft, 540);
    container.scrollLeft = 800;
    revealChatMatch(range, root);
    assert.equal(container.scrollLeft, 700);
    dom.window.close();
  }
});


test('search centers matches above a floating composer', () => {
  const dom = new JSDOM('<main>needle</main>');
  const root = dom.window.document.querySelector('main')!;
  Object.defineProperty(root, 'clientHeight', { value: 350 });
  const range = dom.window.document.createRange();
  range.selectNodeContents(root);
  range.getBoundingClientRect = () => new dom.window.DOMRect(0, 500, 40, 20);
  revealChatMatch(range, root, 160);
  assert.equal(root.scrollTop, 420);
  dom.window.close();
});
