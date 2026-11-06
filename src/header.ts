import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {sep} from 'node:path';
import type {Theme} from '@earendil-works/pi-coding-agent';
import {replaceControlCharacters, truncateToWidth, visibleWidth} from '@earendil-works/pi-tui';

const version: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

/** Builds a compact, theme-aware startup header using terminal column widths. */
export function createHeader(cwd: string, theme: Pick<Theme, 'bold' | 'fg'>) {
  const home = homedir();
  const path = cwd === home ? '~' : cwd.startsWith(home + sep) ? `~${cwd.slice(home.length)}` : cwd;
  const directory = replaceControlCharacters(path);
  return {
    render(width: number) {
      const title = ' ∞ Meanwhile';
      const release = `v${version}`;
      const gap = width - visibleWidth(title) - visibleWidth(release) - 1;
      const heading = gap >= 3
        ? theme.bold(title) + ' '.repeat(gap) + theme.fg('dim', release)
        : theme.bold(title);
      return [
        truncateToWidth(heading, width),
        truncateToWidth(theme.fg('dim', `   ${directory}`), width),
      ];
    },
    invalidate() {},
  };
}
