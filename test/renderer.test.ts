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
  let stops = 0;
  Object.assign(window, {
    ResizeObserver: class { observe() {} },
    marked: { parse: (text: string) => text },
    DOMPurify: { sanitize: (html: string) => html },
    meanwhile: {
      ready: async () => undefined,
      subscribe: (callback: typeof receive) => { receive = callback; },
      stop: async () => { stops++; },
    },
  });
  const script = ts.transpileModule(readFileSync('src/desktop/renderer.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  window.eval(`const exports = {};\n${script}`);
  await Promise.resolve();
  const thinking = window.document.getElementById('thinking')!;
  const draft = window.document.getElementById('draft')!;
  const stop = window.document.getElementById('stop')!;
  const state = (busy: boolean) => receive({
    type: 'state', ready: true, messages: [], pending: [], busy,
  });

  state(false);
  assert.equal(thinking.hidden, true);
  assert.equal(stop.hidden, true);
  state(true);
  assert.equal(thinking.hidden, false);
  assert.equal(thinking.parentElement?.id, 'scroll');
  assert.equal(draft.nextElementSibling, thinking);
  assert.equal(window.document.getElementById('status')!.textContent, '');
  assert.equal(stop.hidden, false);
  stop.click();
  assert.equal(stops, 1);

  receive({ type: 'draft', draft: { role: 'assistant', text: 'Hello' } });
  assert.equal(draft.textContent, 'Hello');
  assert.equal(thinking.hidden, true);
  assert.equal(stop.hidden, false);
  receive({ type: 'draft' });
  assert.equal(thinking.hidden, false);
  state(false);
  assert.equal(thinking.hidden, true);
  assert.equal(stop.hidden, true);

  state(true);
  receive({ type: 'error', error: 'Connection lost' });
  assert.equal(thinking.hidden, true);
  assert.equal(stop.hidden, true);
  receive({ type: 'draft' });
  assert.equal(thinking.hidden, true);
});
