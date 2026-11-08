import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager,
  type AgentSession,
} from '@earendil-works/pi-coding-agent';
import { meanwhileExtension, systemPrompt } from './extension.js';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export function chatMessage(value: unknown): ChatMessage | undefined {
  if (!value || typeof value !== 'object') return;
  const message = value as { role?: unknown; content?: unknown };
  if (message.role !== 'user' && message.role !== 'assistant') return;
  const text = typeof message.content === 'string' ? message.content :
    Array.isArray(message.content) ? message.content.flatMap(part =>
      part?.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n') : '';
  if (text) return { role: message.role, text };
}

export type Reaction = '❤️' | '💩';

export interface SavedMessage extends ChatMessage {
  id: string;
  reaction?: Reaction;
}

export interface ChatState {
  messages: SavedMessage[];
  pending: readonly string[];
  draft?: ChatMessage;
  busy: boolean;
  error?: string;
}

export function reactToMessage(session: AgentSession, messageId: string, reaction: Reaction | null) {
  const entry = session.sessionManager.getBranch().find(entry => entry.id === messageId);
  if (entry?.type !== 'message' || !chatMessage(entry.message)) {
    throw new Error('Message not found in this conversation.');
  }
  session.sessionManager.appendCustomEntry('message_reaction', { messageId, reaction });
}

export function chatState(session: AgentSession): ChatState {
  const branch = session.sessionManager.getBranch();
  const reactions = new Map<string, Reaction>();
  for (const entry of branch) {
    if (entry.type !== 'custom' || entry.customType !== 'message_reaction') continue;
    const data = entry.data as { messageId?: unknown; reaction?: unknown } | undefined;
    if (typeof data?.messageId !== 'string') continue;
    if (data.reaction === '❤️' || data.reaction === '💩') reactions.set(data.messageId, data.reaction);
    else if (data.reaction === null) reactions.delete(data.messageId);
  }
  return {
    messages: branch.flatMap(entry => {
      const message = entry.type === 'message' ? chatMessage(entry.message) : undefined;
      return message ? [{ ...message, id: entry.id, reaction: reactions.get(entry.id) }] : [];
    }),
    pending: session.getSteeringMessages(),
    busy: session.isStreaming,
  };
}

export async function openChat(agentDir: string) {
  const cwd = join(agentDir, 'desktop');
  await mkdir(cwd, { recursive: true });
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noContextFiles: true, systemPrompt,
    extensionFactories: [meanwhileExtension(agentDir)],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd, agentDir, settingsManager, resourceLoader,
    sessionManager: SessionManager.continueRecent(cwd),
    tools: ['create_codex_session', 'send_to_codex_session', 'answer_codex_questions'],
  });
  return { session, settingsManager };
}
