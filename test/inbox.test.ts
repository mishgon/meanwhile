import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Inbox } from '../src/inbox.js';

test('drains queued events in arrival order exactly once', async () => {
  const inbox = new Inbox<string>();
  inbox.push('second session');
  inbox.push('first session');
  assert.deepEqual(await inbox.wait(), ['second session', 'first session']);
  const waiting = inbox.wait();
  inbox.push('next');
  assert.deepEqual(await waiting, ['next']);
});

test('user input wakes wait without inventing an agent message', async () => {
  const inbox = new Inbox<string>();
  const waiting = inbox.wait();
  inbox.interrupt();
  assert.deepEqual(await waiting, []);
  const next = inbox.wait();
  inbox.push('answer');
  assert.deepEqual(await next, ['answer']);
});

test('Escape aborts waiting without consuming subsequent events', async () => {
  const inbox = new Inbox<string>();
  const abort = new AbortController();
  const waiting = inbox.wait(abort.signal);
  abort.abort();
  inbox.push('still running');
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.deepEqual(await inbox.wait(), ['still running']);
});
