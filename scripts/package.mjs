import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';

if (process.platform !== 'darwin') throw new Error('Package the macOS app on macOS');
await mkdir('dist/Meanwhile.iconset', { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale;
    execFileSync(
      'sips',
      [
        '-z',
        String(pixels),
        String(pixels),
        'design/logo/macos-icon.png',
        '--out',
        `dist/Meanwhile.iconset/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`,
      ],
      { stdio: 'ignore' },
    );
  }
}
execFileSync('iconutil', ['-c', 'icns', 'dist/Meanwhile.iconset']);
// A changed asset gets a new bundle resource name so macOS cannot reuse its old icon.
const iconHash = createHash('sha256')
  .update(await readFile('dist/Meanwhile.icns'))
  .digest('hex').slice(0, 12);
const paths = await packager({
  dir: '.',
  out: 'release',
  name: 'Meanwhile',
  executableName: 'Meanwhile',
  appBundleId: 'org.meanwhile.desktop',
  platform: 'darwin',
  arch: process.arch,
  overwrite: true,
  prune: true,
  asar: false,
  icon: 'dist/Meanwhile.icns',
  extendInfo: { CFBundleIconFile: `Meanwhile-${iconHash}.icns` },
  // A local ad-hoc identity has no Team ID for hardened-runtime library validation.
  osxSign: {
    identity: '-',
    identityValidation: false,
    optionsForFile: () => ({ hardenedRuntime: false }),
  },
  ignore: [/^\/(?!dist(?:\/|$)|node_modules(?:\/|$)|package\.json$)/],
});
for (const path of paths) console.log(path);
