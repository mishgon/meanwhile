import type { Context } from '@deepseek-ai/cordis';
import type { ConversationNodeDefinition, ConversationSlotProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client';
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client';
import { createElement, useEffect } from 'react';

export const inject = ['uiConversation', 'slots', 'uiWorkspace', 'layout'];

function Chat({ sessionId, renderFactorySlot, start, toggleSidebar }: ConversationSlotProps & {
  start: () => void;
  toggleSidebar: () => void;
}) {
  const header = createElement('header', {
    style: { display: 'flex', alignItems: 'center', gap: 16, padding: '16px 24px' },
  },
    createElement('button', {
      type: 'button', onClick: toggleSidebar, 'aria-label': 'Conversations',
      style: { background: 'transparent', color: 'inherit', border: 0, padding: 8, cursor: 'pointer' },
    }, '☰'),
    createElement('strong', null, '∞ Meanwhile'),
    sessionId === undefined ? createElement('button', { type: 'button', onClick: start }, 'Start conversation') : null);
  return createElement('div', {
    style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0 },
  }, header, renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }));
}

function SkipHarnessWelcome({ complete }: { complete: () => void }) {
  useEffect(complete, [complete]);
  return null;
}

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
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({
    name: 'sidebar.brand.mark',
  }, () => createElement('span', { 'aria-hidden': true }, '∞')));
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({
    name: 'sidebar.brand.name',
  }, () => createElement('span', null, 'Meanwhile')));
  ctx.slots.inject('main.conversation', () => ctx.slots.register({
    name: 'main.conversation', priority: -1,
    inject: () => ({
      start: () => ctx.uiWorkspace.startSession(),
      toggleSidebar: () => ctx.layout.toggleSidebar(),
    }),
  }, Chat));
  ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
    name: 'settings.onboarding', id: 'welcome-notice', order: -100, priority: -1,
  }, SkipHarnessWelcome));
}
