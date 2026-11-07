import type {AgentSession} from '@earendil-works/pi-coding-agent';
import type {Bot} from 'grammy';
import {autoRetry} from '@grammyjs/auto-retry';
import {createReplyStream} from './telegram-stream.js';

type ChatSession = Pick<AgentSession, 'prompt' | 'abort' | 'subscribe' | 'messages'>;

/** Connects one authorized private chat to pi without waiting for model runs. */
export function connectTelegram(bot: Bot, userId: number, session: ChatSession) {
  let outgoing = Promise.resolve();
  let closed = false;
  let draftId = Date.now();
  let reply: ReturnType<typeof createReplyStream> | undefined;
  bot.api.config.use(autoRetry({maxRetryAttempts: 3, maxDelaySeconds: 10,
    rethrowHttpErrors: true, rethrowInternalServerErrors: true}));
  const updateReply = (text: string) => {
    if (!text) return;
    if (!reply) {
      const current = createReplyStream(bot.api, userId, draftId);
      draftId += 65536;
      reply = current;
      outgoing = outgoing.then(() => current.send()).catch(() => {
        console.error('Telegram streaming stopped. The answer remains in pi session history.');
      });
    }
    reply.update(text);
  };
  const send = (text: string) => {
    outgoing = outgoing.then(async () => {
      // Stay below Telegram's limit without splitting a surrogate pair.
      const characters = Array.from(text);
      for (let start = 0; start < characters.length; start += 2000) {
        await bot.api.sendMessage(userId, characters.slice(start, start + 2000).join(''));
      }
    }).catch(() => {
      // Telegram errors may contain the bot token; never print the raw error.
      console.error('Telegram delivery failed. The answer remains in pi session history.');
    });
  };
  const unsubscribe = session.subscribe(event => {
    if (closed) return;
    if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
      updateReply(event.assistantMessageEvent.partial.content
        .flatMap(part => part.type === 'text' ? [part.text] : []).join('\n'));
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      if (event.message.stopReason === 'error' || event.message.stopReason === 'aborted') {
        reply?.cancel();
      } else {
        updateReply(event.message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n'));
        reply?.finish();
      }
      reply = undefined;
    }
    if (event.type === 'agent_settled') {
      const last = session.messages.at(-1);
      if (last?.role === 'assistant' && last.stopReason === 'error') {
        send('The model could not complete the response. Please try again.');
      }
    }
  });
  bot.use(async (ctx, next) => {
    if (!closed && ctx.chat?.type === 'private' && ctx.chat.id === userId && ctx.from?.id === userId) {
      await next();
    }
  });
  bot.command('start', () => {
    send('Meanwhile is ready. Send a message to continue our conversation. /stop interrupts my response, not Codex workers.');
  });
  bot.command('stop', async () => {
    await session.abort();
    send('Response interrupted. Codex workers may still be running.');
  });
  bot.on('message:text', ctx => {
    // Awaiting the run here would block long polling and prevent steering.
    void session.prompt(ctx.message.text, {
      streamingBehavior: 'steer', expandPromptTemplates: false,
    }).catch(() => {
      if (!closed) send('Could not process that message. Please try again.');
    });
  });
  bot.on('message', () => {
    send('This prototype supports text messages only.');
  });
  bot.catch(() => {
    console.error('Telegram update failed. No credentials or message content were logged.');
  });
  return {
    flush: () => outgoing,
    close: async () => {
      closed = true;
      unsubscribe();
      reply?.cancel();
      reply = undefined;
      await outgoing;
    },
  };
}
