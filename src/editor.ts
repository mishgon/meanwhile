import {CustomEditor, type KeybindingsManager, type Theme} from '@earendil-works/pi-coding-agent';
import type {EditorTheme, TUI} from '@earendil-works/pi-tui';

/** Styles pi's editor without changing its text layout or input handling. */
export class ChatEditor extends CustomEditor {
  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: KeybindingsManager,
    private readonly getTheme: () => Pick<Theme, 'style' | 'getBgAnsi'>,
  ) {
    super(tui, theme, keybindings, {paddingX: 4});
  }

  override setPaddingX(padding: number): void {
    // Pi copies the native editor's padding when installing a custom editor.
    super.setPaddingX(Math.max(4, padding));
  }

  protected override renderTopBorder(width: number, hiddenLineCount: number): string {
    return hiddenLineCount > 0 || !this.hasBackground()
      ? super.renderTopBorder(width, hiddenLineCount) : ' '.repeat(width);
  }

  protected override renderBottomBorder(width: number, hiddenLineCount: number): string {
    return hiddenLineCount > 0 || !this.hasBackground()
      ? super.renderBottomBorder(width, hiddenLineCount) : ' '.repeat(width);
  }

  override render(width: number): string[] {
    const theme = this.getTheme();
    const lines = super.render(width);
    // Replace only existing padding, keeping cursor and mouse coordinates intact.
    if (width >= 9 && lines[1]?.startsWith('    ')) {
      lines[1] = `  › ${lines[1].slice(4)}`;
    }
    return lines.map(line => theme.style(line, {fg: 'userMessageText', bg: 'userMessageBg'}));
  }

  private hasBackground(): boolean {
    const background = this.getTheme().getBgAnsi('userMessageBg');
    return background !== '' && background !== '\x1b[49m';
  }
}
