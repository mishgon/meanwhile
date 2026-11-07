import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-system-prompt';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import type { Static } from 'typebox';
import { Codex, type CodexEvent } from './codex.js';
import { Assert } from 'typebox/value';
import {
  answerCodexQuestionsTool, createCodexSessionTool, sendToCodexSessionTool, systemPrompt,
} from './contracts.js';

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    meanwhile: { kind: 'meanwhile' };
  }
}

export const inject = ['agents', 'tools', 'systemPrompt'];

export function apply(ctx: Context): void {
  ctx.on('agent/created', ({ agent }) => {
    connectAgent(agent);
    return undefined;
  });
}

export function connectAgent(
  agent: Agent,
  createCodex = (onEvent: (event: CodexEvent) => void) => new Codex(process.cwd(), onEvent),
): void {
  const scope = agent.ctx;
  const codex = createCodex(event => {
    agent.steer(createUserMessage({
      source: { kind: 'meanwhile' },
      content: [{ type: 'text', text: JSON.stringify(event) }],
    }));
  });
  scope.effect(() => () => codex.close());
  scope.tools.restrict({ allow: [] });
  scope.systemPrompt.section({ name: 'meanwhile', order: 0, text: systemPrompt, complete: true });
  scope.systemPrompt.suppressRuntimeContext();
  scope.on('system-prompt/assemble', async (_assembly, _context, next) => ({
    ...await next(), contexts: [],
  }));
  const output: ToolDefinition['output'] = {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  };
  scope.tools.register({
    ...createCodexSessionTool, parameters: JSON.parse(JSON.stringify(createCodexSessionTool.parameters)), output,
    async execute() { return { session_id: await codex.create() }; },
  });
  scope.tools.register({
    ...sendToCodexSessionTool, parameters: JSON.parse(JSON.stringify(sendToCodexSessionTool.parameters)), output,
    async execute(args) {
      Assert(sendToCodexSessionTool.parameters, args);
      const { session_id, message } = args as Static<typeof sendToCodexSessionTool.parameters>;
      await codex.send(session_id, message);
      return { error: null };
    },
  });
  scope.tools.register({
    ...answerCodexQuestionsTool, parameters: JSON.parse(JSON.stringify(answerCodexQuestionsTool.parameters)), output,
    async execute(args) {
      Assert(answerCodexQuestionsTool.parameters, args);
      const { session_id, request_id, answers } = args as Static<typeof answerCodexQuestionsTool.parameters>;
      await codex.answer(session_id, request_id, answers);
      return { error: null };
    },
  });
}
