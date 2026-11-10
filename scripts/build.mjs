import { chmod, copyFile, cp, mkdir } from 'node:fs/promises';

await mkdir('dist/desktop', { recursive: true });
for (const name of ['index.html', 'style.css', 'preload.cjs']) {
  await copyFile(`ui/${name}`, `dist/desktop/${name}`);
}
await copyFile('node_modules/marked/lib/marked.umd.js', 'dist/desktop/marked.js');
await copyFile('node_modules/dompurify/dist/purify.min.js', 'dist/desktop/purify.js');
await chmod('dist/cli.js', 0o755);
await cp('ui/fonts', 'dist/desktop/fonts', { recursive: true });
await copyFile('design/logo/macos-icon.png', 'dist/desktop/icon.png');
await copyFile('design/logo/macos-icon-dark.png', 'dist/desktop/icon-dark.png');
