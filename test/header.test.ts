import assert from 'node:assert/strict';
import {homedir} from 'node:os';
import {test} from 'node:test';
import {stripTerminalSequences, visibleWidth} from '@earendil-works/pi-tui';
import {createHeader} from '../src/header.js';

const theme = {
  bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
  fg: (_color: string, text: string) => `\x1b[2m${text}\x1b[22m`,
};

test('header fits narrow terminals and aligns metadata despite ANSI styling', () => {
  const header = createHeader(`${homedir()}/项目/long-project-name`, theme);
  for (const width of [1, 8, 16, 24, 40, 80]) {
    const lines = header.render(width);
    assert.equal(lines.length, 2);
    assert.ok(lines.every(line => visibleWidth(line) <= width));
  }
  const [title, path] = header.render(80).map(stripTerminalSequences);
  assert.match(title, /^  ∞ Meanwhile \(v\d+\.\d+\.\d+\)$/);
  assert.equal(path, '    ~/项目/long-project-name');
  assert.equal(title.indexOf('Meanwhile'), path.indexOf('~'));
  assert.equal(stripTerminalSequences(header.render(visibleWidth(title))[0]), title);
  assert.equal(stripTerminalSequences(header.render(visibleWidth(title) - 1)[0]), '  ∞ Meanwhile');
  assert.ok(!stripTerminalSequences(header.render(16)[0]).includes('v0.'));
});

test('directory names cannot inject terminal controls or extra header lines', () => {
  const lines = createHeader('/tmp/hello\n\x1b[31mworld', theme).render(80);
  const plain = lines.map(stripTerminalSequences);
  assert.ok(plain.every(line => !/[\x00-\x1f\x7f-\x9f]/.test(line)));
});
