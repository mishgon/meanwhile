import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Rpc } from '../src/rpc.js';
import { createServer } from './server.js';

test('one timed-out request leaves other requests and notifications usable', { timeout: 5000 }, async (t) => {
  const server = await createServer(t);
  const methods: string[] = [];
  const failures: Error[] = [];
  const rpc = await Rpc.connect(server.url, (message) => {
    methods.push(message.method);
    return false;
  }, error => failures.push(error));
  t.after(() => rpc.close());
  server.ignoredMethods.add('slow');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const timeout = assert.rejects(rpc.request('slow', {}), /delivery is unknown/);
  t.mock.timers.tick(30_000);
  await timeout;
  t.mock.timers.reset();
  await server.flush();
  const id = server.requests.find(request => request.method === 'slow')!.id;
  server.sendRaw(JSON.stringify({ id, result: { late: true } }));
  server.notify('test/event', {});
  assert.deepEqual(await rpc.request('healthy', {}), {});
  assert.deepEqual(methods, ['test/event']);
  assert.deepEqual(failures, []);
  assert.equal(server.requests.filter(request => request.method === 'slow').length, 1);
});

for (const input of ['not json', 'null', '{"id":2}', '{"method":42}']) {
  test(`rejects malformed RPC envelope ${input}`, async (t) => {
    const server = await createServer(t);
    let report!: (error: Error) => void;
    const failure = new Promise<Error>((resolve) => { report = resolve; });
    const rpc = await Rpc.connect(server.url, () => false, report);
    t.after(() => rpc.close());
    server.sendRaw(input);
    assert.match((await failure).message, /Invalid Codex RPC envelope/);
    await assert.rejects(rpc.request('healthy', {}), /closed/);
  });
}

test('a handler failure is not mislabeled as invalid JSON', async (t) => {
  const server = await createServer(t);
  let report!: (error: Error) => void;
  const failure = new Promise<Error>((resolve) => { report = resolve; });
  const rpc = await Rpc.connect(server.url, () => { throw new Error('Handler bug'); }, report);
  t.after(() => rpc.close());
  server.notify('test/event', {});
  assert.match((await failure).message, /Failed to handle Codex test\/event: Error: Handler bug/);
});

test('contradictory responses reject pending calls instead of escaping the listener', async (t) => {
  const server = await createServer(t);
  const failures: Error[] = [];
  const rpc = await Rpc.connect(server.url, () => false, error => failures.push(error));
  t.after(() => rpc.close());
  server.ignoredMethods.add('held');
  const pending = assert.rejects(rpc.request('held', {}), /Invalid Codex RPC envelope/);
  await server.flush();
  const id = server.requests.find(request => request.method === 'held')!.id;
  server.sendRaw(JSON.stringify({ id, result: {}, error: null }));
  await pending;
  assert.equal(failures.length, 1);
  await assert.rejects(rpc.request('healthy', {}), /closed/);
});
