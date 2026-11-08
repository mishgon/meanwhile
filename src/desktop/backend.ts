import { homedir } from 'node:os';
import { join } from 'node:path';
import { chatMessage, chatState, openChat, reactToMessage, type ChatMessage } from '../runtime.js';

const port = process.parentPort;
if (!port) throw new Error('Desktop backend must run in an Electron utility process');
const send = (message: unknown) => port.postMessage(message);
let chat: Awaited<ReturnType<typeof openChat>> | undefined;
let draft: ChatMessage | undefined;
let error: string | undefined;
let closing = false;
let ready = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let initializing: Promise<void>;

function publish() {
  clearTimeout(timer);
  timer = undefined;
  if (chat && !closing) send({ type: 'state', ready, ...chatState(chat.session), draft, error });
}
function fail(reason: unknown) {
  error = reason instanceof Error ? reason.message : String(reason);
  if (chat) publish();
  else send({ type: 'error', error });
}

port.on('message', ({ data }) => {
  if (data?.type === 'close') {
    closing = true;
    clearTimeout(timer);
    void (async () => {
      await initializing;
      if (chat) {
        await chat.session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
        await chat.session.abort();
        chat.session.dispose();
        await chat.settingsManager.flush();
      }
      send({ type: 'closed' });
    })().catch(fail);
  } else if (
    data?.type === 'send' &&
    typeof data.text === 'string' &&
    data.text.trim() &&
    chat &&
    !closing
  ) {
    error = undefined;
    void chat.session
      .prompt(data.text, {
        streamingBehavior: 'steer',
        expandPromptTemplates: false,
      })
      .catch(fail);
  } else if (
    data?.type === 'react' &&
    chat &&
    !closing &&
    typeof data.messageId === 'string' &&
    (data.reaction === null || data.reaction === '❤️' || data.reaction === '💩')
  ) {
    try {
      reactToMessage(chat.session, data.messageId, data.reaction);
      publish();
    } catch (reason) {
      fail(reason);
    }
  } else if (data?.type === 'stop' && chat) {
    void chat.session.abort().catch(fail);
  }
});

initializing = (async () => {
  try {
    chat = await openChat(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.meanwhile'));
    chat.session.subscribe((event) => {
      if (event.type === 'message_update') {
        draft = chatMessage(event.message);
        timer ??= setTimeout(() => {
          timer = undefined;
          if (!closing) send({ type: 'draft', draft });
        }, 32);
      } else if (event.type === 'message_end') {
        draft = undefined;
        if (event.message.role === 'assistant' && event.message.errorMessage) {
          error = event.message.errorMessage;
        }
        // pi persists message_end after notifying subscribers.
        queueMicrotask(publish);
      } else if (
        ['agent_start', 'agent_settled', 'queue_update', 'entry_appended'].includes(event.type)
      ) {
        queueMicrotask(publish);
      }
    });
    await chat.session.bindExtensions({ onError: (event) => fail(event.error) });
    ready = true;
    publish();
  } catch (reason) {
    fail(reason);
  }
})();
