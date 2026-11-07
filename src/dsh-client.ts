import type { Context } from '@deepseek-ai/cordis';
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client';

export const inject = ['uiConversation'];

export const hiddenAgentMessages: ConversationNodeDefinition = {
  kind: 'meanwhile-agent-message',
  target: 'chat',
  match(event) {
    if (event.type !== 'user/message' || event.data.source.kind !== 'meanwhile') return null;
    return { id: String(event.seq), role: 'start', exclusive: true };
  },
  start: () => ({}),
  update: context => context.state,
  buildViewNode: () => null,
};

export const hiddenTools: ConversationNodeDefinition = {
  kind: 'meanwhile-tool',
  target: 'chat',
  match(event) {
    if (event.type === 'tool/call') {
      return { id: String(event.data.callId), role: 'start', exclusive: true };
    }
    if (event.type === 'tool/result' && !event.data.message.isError) {
      return { id: String(event.data.message.toolCallId), role: 'start', exclusive: true };
    }
    if (event.type === 'assistant/live-chunk') {
      const chunk = event.data.chunk;
      if (chunk.type === 'tool-call-delta') {
        return { id: String(chunk.id), role: 'start', exclusive: true };
      }
      if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
        return { id: String(chunk.block.id), role: 'start', exclusive: true };
      }
    }
    return null;
  },
  start: () => ({}),
  update: context => context.state,
  buildViewNode: () => null,
};

export function apply(ctx: Context): void {
  ctx.uiConversation.events.register(hiddenAgentMessages);
  ctx.uiConversation.events.register(hiddenTools);
}
