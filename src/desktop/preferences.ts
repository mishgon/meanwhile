import type { AgentSession } from '@earendil-works/pi-coding-agent';

export function preferences(session: AgentSession) {
  return {
    models: session.modelRuntime.getAvailableSnapshot().map(model => ({
      provider: model.provider, id: model.id, name: model.name,
    })),
    provider: session.model?.provider,
    model: session.model?.id,
    effort: session.thinkingLevel,
    efforts: session.getAvailableThinkingLevels(),
  };
}
export type Preferences = ReturnType<typeof preferences>;

export async function changePreference(session: AgentSession, value: unknown) {
  if (!session.isIdle) throw new Error('Wait for the current reply to finish before changing settings.');
  if (!value || typeof value !== 'object') throw new Error('Invalid setting');
  if ('model' in value && 'provider' in value) {
    const model = session.modelRuntime.getAvailableSnapshot().find(model =>
      model.id === value.model && model.provider === value.provider);
    if (!model) throw new Error('This model is not available.');
    await session.setModel(model, { persist: true });
  } else if ('effort' in value) {
    const effort = session.getAvailableThinkingLevels().find(level => level === value.effort);
    if (!effort) throw new Error('This reasoning effort is not supported by the selected model.');
    session.setThinkingLevel(effort, { persist: true });
  } else {
    throw new Error('Invalid setting');
  }
}
