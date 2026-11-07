import {join} from 'node:path';
import {
  createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager,
} from '@earendil-works/pi-coding-agent';
import {meanwhileExtension, systemPrompt} from './extension.js';

/** Opens the dedicated Telegram conversation using pi's existing configuration. */
export async function openTelegramSession(cwd: string, agentDir: string, sessionDir: string) {
  const settingsManager = SettingsManager.create(cwd, agentDir, {projectTrusted: false});
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noContextFiles: true, noThemes: true, systemPrompt,
    extensionFactories: [meanwhileExtension(cwd)],
  });
  await resourceLoader.reload();
  const {session, modelFallbackMessage} = await createAgentSession({
    cwd, agentDir, settingsManager, resourceLoader,
    sessionManager: SessionManager.continueRecent(cwd, join(sessionDir, 'sessions')),
    tools: ['create_codex_session', 'send_to_codex_session', 'answer_codex_questions'],
  });
  try {
    if (!session.model || modelFallbackMessage) {
      throw new Error(modelFallbackMessage ?? 'Configure a model in Meanwhile first.');
    }
    await session.bindExtensions({});
    return session;
  } catch (error) {
    session.dispose();
    throw error;
  }
}
