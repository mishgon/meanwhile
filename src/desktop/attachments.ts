import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export interface Attachment {
  id: string;
  name: string;
  path: string;
}

/** Owns local copies selected through the native file picker. */
export class AttachmentStore {
  private readonly files = new Map<string, Attachment>();

  constructor(private readonly root: string) {}

  async import(paths: string[]): Promise<Attachment[]> {
    await mkdir(this.root, { recursive: true });
    const folders: string[] = [];
    const imported: Attachment[] = [];
    try {
      for (const source of paths) {
        if (!(await stat(source)).isFile()) throw new Error('Please select files, not folders.');
        const folder = await mkdtemp(join(this.root, 'file-'));
        folders.push(folder);
        const name = basename(source);
        const path = join(folder, name);
        await copyFile(source, path);
        imported.push({ id: basename(folder), name, path });
      }
    } catch (error) {
      await Promise.all(folders.map(folder => rm(folder, { recursive: true, force: true })));
      throw error;
    }
    for (const file of imported) this.files.set(file.id, file);
    return imported;
  }

  message(text: string, ids: unknown): string {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
      throw new Error('Invalid attachments.');
    }
    const files = [...new Set(ids)].map(id => {
      const file = this.files.get(id);
      if (!file) throw new Error('Attachment is unavailable. Please attach the file again.');
      return file;
    });
    if (!files.length) return text;
    const description = files.map(file => [
      `File: ${JSON.stringify(file.name)}`,
      `Path: ${JSON.stringify(file.path)}`,
      `Working directory: ${JSON.stringify(dirname(file.path))}`,
    ].join('\n')).join('\n\n');
    return `${text.trim()}${text.trim() ? '\n\n' : ''}Attached local files (copies stored by Meanwhile; agents can use the working directories below):\n\n${description}`;
  }
}
