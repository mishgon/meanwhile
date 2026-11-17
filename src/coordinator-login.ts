import type { AgentSession } from '@earendil-works/pi-coding-agent';

/** Runs Pi's ChatGPT OAuth flow without accepting a pasted callback URL. */
export class CoordinatorLogin {
  private controller?: AbortController;

  constructor(
    private readonly session: AgentSession,
    private readonly deviceId: () => string,
    private readonly openUrl: (url: string) => void,
  ) {}

  async start(): Promise<void> {
    if (this.controller) throw new Error('Sign-in is already in progress.');
    const previous = this.session.model;
    const preserveSelection = previous?.provider === 'openai' && this.session.modelRuntime.hasConfiguredAuth('openai');
    const controller = new AbortController();
    this.controller = controller;
    try {
      await this.session.modelRuntime.login('openai', 'oauth', {
        signal: controller.signal,
        notify: event => {
          if (event.type === 'auth_url' && !controller.signal.aborted) this.openUrl(event.url);
        },
        prompt: prompt => new Promise((_resolve, reject) => {
          const signal = prompt.signal ?? controller.signal;
          if (signal.aborted) reject(new Error('Sign-in cancelled.'));
          else signal.addEventListener('abort', () => reject(new Error('Sign-in cancelled.')), { once: true });
        }),
      }, { getDeviceId: this.deviceId, agentName: 'Meanwhile' });
      if (controller.signal.aborted) throw new Error('Sign-in cancelled.');
      const available = this.session.modelRuntime.getAvailableSnapshot();
      if (preserveSelection && available.some(model => model.provider === previous.provider && model.id === previous.id)) return;
      const models = available.filter(model => model.provider === 'openai');
      const model = models.find(model => model.id === 'gpt-6.1-sol') ?? models[0];
      if (!model) throw new Error('No ChatGPT model is available.');
      await this.session.setModel(model, { persist: true });
    } finally {
      if (this.controller === controller) this.controller = undefined;
    }
  }

  cancel(): void { this.controller?.abort(); }
}
