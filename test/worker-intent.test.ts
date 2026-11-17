import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkerIntent, type IntentEntry } from '../src/worker-intent.js';

test('waiting work survives cancellation and dispatches only once after authentication', async () => {
  const entries: IntentEntry[] = [];
  const events: IntentEntry[] = [];
  let creates = 0;
  const make = (delivered: string[] = []) => new WorkerIntent(entries, entry => entries.push(entry), async () => `worker-${++creates}`, event => events.push(event), delivered);
  let pending = make();
  pending.defer({ id: 'call-1', kind: 'create', cwd: '/project', state: 'waiting' });
  assert.equal(creates, 0);
  pending = make();
  await Promise.all([pending.resume(), pending.resume()]);
  assert.equal(creates, 1);
  assert.equal(events[0].state, 'accepted');
  make(['call-1']).recover();
  assert.equal(events.length, 1);
});

test('a crash after dispatch does not replay an uncertain worker creation', async () => {
  const entries: IntentEntry[] = [{ id: 'call-1', kind: 'create', state: 'dispatching' }];
  let creates = 0;
  const events: IntentEntry[] = [];
  const pending = new WorkerIntent(entries, entry => entries.push(entry), async () => { creates++; return 'worker'; }, event => events.push(event));
  await pending.resume();
  pending.recover();
  assert.equal(creates, 0);
  assert.equal(events[0].state, 'uncertain');
});

test('accepted outcome is recovered only until the continuation is persisted', () => {
  const entries: IntentEntry[] = [{ id: 'call-1', kind: 'create', state: 'accepted', sessionId: 'worker-1' }];
  const events: IntentEntry[] = [];
  const make = (delivered: string[]) => new WorkerIntent(entries, entry => entries.push(entry), async () => { throw new Error('must not dispatch'); }, event => events.push(event), delivered);
  const first = make([]);
  first.recover();
  first.recover();
  assert.equal(events.length, 1);
  make(['call-1']).recover();
  assert.equal(events.length, 1);
  make([]).recover();
  assert.equal(events.length, 2, 'a queued but unpersisted continuation is recovered');
});

test('a deferred send is reconsidered after sign-in instead of dispatched', async () => {
  const events: IntentEntry[] = [];
  const pending = new WorkerIntent([], () => {}, async () => { throw new Error('must not create'); }, event => events.push(event));
  pending.defer({ id: 'call-2', kind: 'send', sessionId: 'worker', message: 'old task', state: 'waiting' });
  await pending.resume();
  assert.equal(events[0].state, 'reconsider');
});

test('shutdown leaves an in-flight create uncertain and does not dispatch the next', async () => {
  const entries: IntentEntry[] = [];
  const events: IntentEntry[] = [];
  let release!: (id: string) => void;
  let creates = 0;
  const pending = new WorkerIntent([], entry => entries.push(entry), () => {
    creates++;
    return new Promise(resolve => { release = resolve; });
  }, entry => events.push(entry));
  pending.defer({ id: 'one', kind: 'create', state: 'waiting' });
  pending.defer({ id: 'two', kind: 'create', state: 'waiting' });
  const resume = pending.resume();
  pending.stop();
  release('worker');
  await resume;
  assert.equal(creates, 1);
  assert.deepEqual(events, []);
  assert.equal([...entries].reverse().find(entry => entry.id === 'one')?.state, 'dispatching');
  assert.equal([...entries].reverse().find(entry => entry.id === 'two')?.state, 'waiting');
});
