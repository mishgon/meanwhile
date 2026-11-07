import { readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';

// DSH's documented browser entry format is a lazy CommonJS factory.
const source = await readFile(new URL('../src/dsh-client.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
await writeFile(new URL('../dist/dsh-client.cjs', import.meta.url),
  `window.__ModuleLoader__.load({id: 'meanwhile', factory: (require) => {\n` +
  `const module = {exports: {}}; const exports = module.exports;\n${outputText}\n` +
  `return module.exports;\n}});\n`);
