import {PassThrough} from 'node:stream';
import {AbortController} from 'abort-controller';
import {streamApi} from '@grammyjs/stream';
import type {Api} from 'grammy';

/** Adapts pi's text snapshots to the official grammY draft streaming API. */
export function createReplyStream(api: Api, chatId: number, draftId: number) {
  const input = new PassThrough({objectMode: true});
  const controller = new AbortController();
  let text = '';
  async function* chunks() {
    for await (const part of input) {
      const characters = Array.from(String(part));
      for (let start = 0; start < characters.length; start += 2000) {
        yield characters.slice(start, start + 2000).join('');
      }
    }
  }
  return {
    update(snapshot: string) {
      if (controller.signal.aborted || !snapshot.startsWith(text)) return;
      const delta = snapshot.slice(text.length);
      if (delta) input.write(delta);
      text = snapshot;
    },
    finish() { input.end(); },
    cancel() { controller.abort(); input.end(); },
    async send() {
      try {
        if (!controller.signal.aborted) {
          await streamApi(api.raw).streamMessage(chatId, draftId, chunks(), {}, {}, controller.signal);
        }
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      } finally {
        controller.abort();
        input.destroy();
      }
    },
  };
}
