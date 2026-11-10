import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { BrowserWindow } from 'electron';
import { trackWindowHeader } from '../src/desktop/window-header.js';

test('native header tracks zoom, layout and window transitions, rejecting invalid IPC heights', () => {
  let zoom = 1;
  let destroyed = false;
  const positions: Array<{ x: number; y: number }> = [];
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    webContents: { getZoomFactor: () => zoom },
    setWindowButtonPosition: (point: { x: number; y: number }) => positions.push(point),
  });
  const update = trackWindowHeader(window as unknown as BrowserWindow, 'darwin');
  update(50);
  assert.deepEqual(positions.pop(), { x: 16, y: 18 });
  zoom = 1.5;
  update(50);
  assert.deepEqual(positions.pop(), { x: 16, y: 31 });
  for (const invalid of [undefined, null, '50', NaN, Infinity, -1, 0, 31, 201]) update(invalid);
  assert.equal(positions.length, 0);
  for (const event of ['show', 'resize', 'focus', 'leave-full-screen', 'sheet-end']) {
    window.emit(event);
    assert.deepEqual(positions.pop(), { x: 16, y: 31 }, event);
  }
  zoom = 0.8;
  update(60);
  assert.deepEqual(positions.pop(), { x: 16, y: 17 });
  destroyed = true;
  update(50);
  window.emit('focus');
  assert.equal(positions.length, 0);
});

test('native header synchronization does not call macOS APIs on other platforms', () => {
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    setWindowButtonPosition: () => assert.fail('macOS API called on Linux'),
  });
  trackWindowHeader(window as unknown as BrowserWindow, 'linux')(50);
  window.emit('show');
});
