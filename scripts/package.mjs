import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

if (process.platform !== 'darwin') throw new Error('Package the macOS app on macOS');
await mkdir('dist/Meanwhile.iconset', { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale;
    const width = Math.round(pixels * 0.8);
    const height = Math.round((width * 206) / 401);
    execFileSync(
      'sips',
      [
        '-z',
        String(height),
        String(width),
        'design/logo/selected-12.png',
        '--padToHeightWidth',
        String(pixels),
        String(pixels),
        '--padColor',
        'FAF9F6',
        '--out',
        `dist/Meanwhile.iconset/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`,
      ],
      { stdio: 'ignore' },
    );
  }
}
execFileSync('iconutil', ['-c', 'icns', 'dist/Meanwhile.iconset']);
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
  icon: 'dist/Meanwhile.icns',
  // A local ad-hoc identity has no Team ID for hardened-runtime library validation.
  osxSign: {
    identity: '-', identityValidation: false,
    optionsForFile: () => ({ hardenedRuntime: false }),
  },
  ignore: [/^\/(?!dist(?:\/|$)|node_modules(?:\/|$)|package\.json$)/],
});
for (const path of paths) console.log(path);
