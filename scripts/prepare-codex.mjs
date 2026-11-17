import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdtemp, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const targets = {
  arm64: ['aarch64-apple-darwin', '8a232260df7a12c5e83e0b4b7659e1c8d9259b41942517bc0068d8ab55c36461'],
  x64: ['x86_64-apple-darwin', '0a3c392235b4712409495ced02bbe0662ce7a038232766d1c1c34af74e905c2f'],
};
if (process.platform !== 'darwin' || !Object.hasOwn(targets, process.arch)) {
  throw new Error(`Unsupported Codex platform: ${process.platform} ${process.arch}`);
}
const [target, expectedHash] = targets[process.arch];
const archiveName = `codex-package-${target}.tar.gz`;
const url = `https://github.com/openai/codex/releases/download/rust-v0.169.0/${archiveName}`;
const temporary = await mkdtemp(join(tmpdir(), 'meanwhile-codex-'));
let stage;
try {
  const archive = join(temporary, archiveName);
  // A local archive can speed up repeat builds; it is verified in the same way.
  if (process.env.MEANWHILE_CODEX_ARCHIVE) await copyFile(process.env.MEANWHILE_CODEX_ARCHIVE, archive);
  else execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', url, '--output', archive], { stdio: 'inherit' });
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== expectedHash) throw new Error('Codex archive checksum does not match the pinned release.');
  await mkdir('dist', { recursive: true });
  stage = await mkdtemp(join('dist', '.codex-stage-'));
  execFileSync('tar', ['-xzf', archive, '-C', stage]);
  for (const file of ['bin/codex', 'bin/codex-code-mode-host', 'bin/codex-exec-server', 'codex-path/rg', 'codex-package.json']) {
    await access(join(stage, file));
  }
  const metadata = JSON.parse(await readFile(join(stage, 'codex-package.json'), 'utf8'));
  if (metadata.version !== '0.169.0' || metadata.target !== target ||
      metadata.variant !== 'codex' || metadata.entrypoint !== 'bin/codex') {
    throw new Error('Unexpected Codex package metadata.');
  }
  await copyFile('third_party/codex/LICENSE', join(stage, 'LICENSE'));
  await rm('dist/codex', { recursive: true, force: true });
  await rename(stage, 'dist/codex');
} finally {
  if (stage) await rm(stage, { recursive: true, force: true });
  await rm(temporary, { recursive: true, force: true });
}
