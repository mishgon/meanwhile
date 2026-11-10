import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { AttachmentStore } from '../src/desktop/attachments.js';

test('attachments preserve names and independent copies with usable workspaces', async t => {
  const root = await mkdtemp(join(tmpdir(), 'meanwhile-attachments-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sources = await Promise.all(['a', 'b'].map(async (name) => {
    const folder = join(root, name);
    await mkdir(folder);
    const path = join(folder, 'отчёт.txt');
    await writeFile(path, name);
    return path;
  }));
  const store = new AttachmentStore(join(root, 'attachments'));
  const files = await store.import(sources);
  assert.equal(files[0].name, 'отчёт.txt');
  assert.notEqual(files[0].path, files[1].path);
  await writeFile(sources[0], 'changed original');
  assert.equal(await readFile(files[0].path, 'utf8'), 'a');
  assert.equal(await readFile(files[1].path, 'utf8'), 'b');
  const prompt = store.message('', files.map(file => file.id));
  for (const file of files) {
    assert.ok(prompt.includes(JSON.stringify(file.name)));
    assert.ok(prompt.includes(JSON.stringify(file.path)));
    assert.ok(prompt.includes(JSON.stringify(dirname(file.path))));
  }
  assert.equal(store.message('hello', []), 'hello');
  assert.throws(() => store.message('hello', [sources[0]]), /unavailable/);
  assert.throws(() => store.message('hello', 'not an array'), /Invalid/);
});

test('failed batch import cleans partial copies without exposing attachments', async t => {
  const root = await mkdtemp(join(tmpdir(), 'meanwhile-attachments-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'file.txt');
  await writeFile(source, 'content');
  const destination = join(root, 'attachments');
  const store = new AttachmentStore(destination);
  await assert.rejects(store.import([source, join(root, 'missing.txt')]));
  assert.deepEqual(await readdir(destination), []);
  await assert.rejects(store.import([root]), /select files/);
});
