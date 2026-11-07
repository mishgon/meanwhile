import type { ExtensionFactory, ToolRenderers } from '@earendil-works/pi-coding-agent';
import { Text, truncateToWidth } from '@earendil-works/pi-tui';
import { createCodexSessionTool, sendToCodexSessionTool, answerCodexQuestionsTool } from './contracts.js';
import { Codex, type CodexEvent } from './codex.js';
import { createHeader } from './header.js';
import { ChatEditor } from './editor.js';

export { systemPrompt } from './contracts.js';

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], details: {} };
}

async function runTool(action: () => Promise<unknown>) {
  try {
    return result(await action());
  } catch (error) {
    return { ...result({ error: error instanceof Error ? error.message : String(error) }), isError: true };
  }
}

const invisible = { render: () => [] as string[], invalidate() {} };
const chatRenderers: ToolRenderers = {
  renderShell: 'self',
  renderCall: () => invisible,
  renderResult: (result, _options, theme, context) => {
    if (!context.isError) return invisible;
    const message = result.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n');
    return new Text(theme.fg('error', message || 'An action failed.'), 0, 0);
  },
};

export function meanwhileExtension(
  cwd: string,
  createCodex = (onEvent: (event: CodexEvent) => void) => new Codex(cwd, onEvent),
): ExtensionFactory {
  return (pi) => {
    let codex: Codex;
    pi.on('session_start', (_event, ctx) => {
      if (ctx.mode === 'tui') {
        ctx.ui.setEditorComponent((tui, theme, keybindings) =>
          new ChatEditor(tui, theme, keybindings, () => ctx.ui.theme));
        ctx.ui.setHeader((_tui, theme) => createHeader(ctx.cwd, theme));
        ctx.ui.setFooter((_tui, theme) => ({
          render(width) {
            const model = ctx.model?.id ?? 'No model selected';
            const thinking = pi.getThinkingLevel();
            return [truncateToWidth(theme.fg('dim', ` ${model} · reasoning ${thinking}`), width)];
          },
          invalidate() {},
        }));
      }
      codex = createCodex((event) => {
        pi.sendMessage({ customType: event.type, content: JSON.stringify(event), display: false },
          { triggerTurn: true, deliverAs: 'steer' });
      });
    });
    pi.on('session_shutdown', async () => { await codex.close(); });
    pi.registerTool({
      ...chatRenderers,
      label: 'Create Codex session',
      ...createCodexSessionTool,
      async execute() { return runTool(async () => ({ session_id: await codex.create() })); },
    });
    pi.registerTool({
      ...chatRenderers,
      label: 'Send to Codex session',
      ...sendToCodexSessionTool,
      async execute(_id, { session_id, message }) {
        return runTool(async () => {
          await codex.send(session_id, message);
          return { error: null };
        });
      },
    });
    pi.registerTool({
      ...chatRenderers,
      label: 'Answer Codex questions',
      ...answerCodexQuestionsTool,
      async execute(_id, { session_id, request_id, answers }) {
        return runTool(async () => {
          await codex.answer(session_id, request_id, answers);
          return { error: null };
        });
      },
    });
  };
}
