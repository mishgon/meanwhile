import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuthLease } from '../src/desktop/auth-lease.js';

test('browser sign-ins remain serialized until the matching attempt settles', () => {
  const lease = new AuthLease();
  const first = lease.acquire('worker');
  assert.throws(() => lease.acquire('coordinator'), /other sign-in/i);
  lease.release(first);
  const second = lease.acquire('coordinator');
  lease.release(first);
  assert.throws(() => lease.acquire('worker'), /other sign-in/i);
  lease.release(second);
  assert.doesNotThrow(() => lease.acquire('worker'));
});

test('a late browser failure from an old attempt cannot cancel a newer flow', async () => {
  const lease = new AuthLease();
  const old = lease.acquire('coordinator');
  let rejectBrowser!: (reason: Error) => void;
  let cancelled = false;
  const browser = new Promise<void>((_resolve, reject) => { rejectBrowser = reject; });
  const onFailure = browser.catch(() => { if (lease.owns(old)) cancelled = true; });
  lease.release(old);
  const current = lease.acquire('coordinator');
  rejectBrowser(new Error('late browser failure'));
  await onFailure;
  assert.equal(cancelled, false);
  assert.equal(lease.owns(current), true);
});
