import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createAgentSession, DefaultResourceLoader, getAgentDir, SessionManager, SettingsManager,
  type AgentSession,
} from '@earendil-works/pi-coding-agent';
import type { WorkerAccess } from './worker-access.js';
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

export interface ChatState {
  messages: ChatMessage[];
  pending: readonly string[];
  draft?: ChatMessage;
  busy: boolean;
  error?: string;
}

export function chatState(session: AgentSession): ChatState {
  return {
    messages: session.sessionManager.getBranch().flatMap(entry => {
      const message = entry.type === 'message' ? chatMessage(entry.message) : undefined;
      return message ? [message] : [];
    }),
    pending: session.getSteeringMessages(),
    busy: session.isStreaming,
  };
}

export function coordinatorReady(session: AgentSession): boolean {
  return !!session.model && session.modelRuntime.hasConfiguredAuth(session.model.provider);
}

async function desktopSession(cwd: string, agentDir: string): Promise<SessionManager> {
  const sessionDir = join(agentDir, 'sessions', 'desktop');
  const privateSessions = await SessionManager.list(cwd, sessionDir);
  if (privateSessions.length) return SessionManager.continueRecent(cwd, sessionDir);

  // Match the SDK's default directory for this exact desktop workspace. Existing
  // installations continue writing there; unrelated Pi workspaces are untouched.
  const sdkAgentDir = getAgentDir();
  const safeCwd = `--${resolve(cwd).replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`;
  const legacyDir = join(sdkAgentDir, 'sessions', safeCwd);
  if (existsSync(legacyDir)) {
    const legacy = (await SessionManager.list(cwd, legacyDir))
      .find(session => session.cwd && resolve(session.cwd) === resolve(cwd));
    if (legacy) return SessionManager.open(legacy.path, legacyDir, cwd);
  }
  return SessionManager.continueRecent(cwd, sessionDir);
}

export async function openChat(agentDir: string, workerAccess?: WorkerAccess) {
  const cwd = join(agentDir, 'desktop');
  await mkdir(cwd, { recursive: true });
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noContextFiles: true, systemPrompt,
    extensionFactories: [meanwhileExtension(agentDir, undefined, workerAccess)],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd, agentDir, settingsManager, resourceLoader,
    sessionManager: await desktopSession(cwd, agentDir),
    tools: ['create_codex_session', 'send_to_codex_session', 'answer_codex_questions'],
  });
  return { session, settingsManager };
}
