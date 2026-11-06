import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CustomEditor, type KeybindingsManager} from '@earendil-works/pi-coding-agent';
import {
  CombinedAutocompleteProvider, CURSOR_MARKER, stripTerminalSequences, visibleWidth,
  type EditorTheme, type TUI,
} from '@earendil-works/pi-tui';
import {ChatEditor} from '../src/editor.js';

const identity = (text: string) => text;
const editorTheme: EditorTheme = {
  borderColor: identity,
  selectList: {
    selectedPrefix: identity, selectedText: identity, description: identity,
    scrollInfo: identity, noMatch: identity,
  },
};
const tui = {terminal: {rows: 24}, requestRender() {}} as TUI;
const keybindings = {
  matches: (data: string, key: string) => key === 'app.interrupt' && data === '\x1b',
} as KeybindingsManager;

function createEditors() {
  let background = '\x1b[48;2;32;32;32m';
  const chat = new ChatEditor(tui, editorTheme, keybindings, () => ({
    getBgAnsi: () => background,
    style: text => `${background}${text}\x1b[49m`,
  }));
  const native = new CustomEditor(tui, editorTheme, keybindings, {paddingX: 4});
  chat.focused = native.focused = true;
  return {chat, native, setBackground: (value: string) => { background = value; }};
}

test('chat decoration preserves wrapping, cursor positions and draft text', () => {
  const {chat, native} = createEditors();
  chat.setPaddingX(0); // Mirrors pi installing the component with default settings.
  for (const text of ['hello', '    spaces', 'Привет 世界 👋\nsecond line', 'long '.repeat(30)]) {
    chat.setText(text);
    native.setText(text);
    // Pi's own word wrapper cannot fit a two-column grapheme in one column.
    const widths = text.includes('世界') ? [20, 80] : [1, 4, 7, 9, 20, 80];
    for (const width of widths) {
      const decorated = chat.render(width);
      const original = native.render(width);
      assert.equal(decorated.length, original.length);
      for (let i = 1; i < original.length - 1; i++) {
        const plain = stripTerminalSequences(decorated[i]);
        const expected = stripTerminalSequences(original[i]);
        assert.equal(plain, i === 1 && width >= 9 ? `  › ${expected.slice(4)}` : expected);
        assert.equal(visibleWidth(decorated[i]), visibleWidth(original[i]));
        assert.equal(decorated[i].includes(CURSOR_MARKER), original[i].includes(CURSOR_MARKER));
      }
      assert.equal(chat.getExpandedText(), text);
    }
  }
});

test('scroll indicators and borders remain visible when needed', () => {
  const {chat, setBackground} = createEditors();
  chat.setText('hello');
  assert.equal(stripTerminalSequences(chat.render(40)[0]).trim(), '');
  setBackground('\x1b[49m');
  assert.match(stripTerminalSequences(chat.render(40)[0]), /─/);
  setBackground('\x1b[48;2;240;240;240m');
  chat.setText(Array.from({length: 30}, (_, i) => `line ${i}`).join('\n'));
  assert.match(stripTerminalSequences(chat.render(40)[0]), /↑/);
});

test('mouse positioning and submitted text use native coordinates', () => {
  const {chat, native} = createEditors();
  for (const editor of [chat, native]) {
    editor.setText('hello world');
    editor.render(40);
    editor.handleMouse({
      type: 'click', button: 'left', x: 6, y: 1, screenX: 6, screenY: 1,
      width: 40, height: 3, shift: false, alt: false, ctrl: false,
    });
    editor.handleInput('!');
  }
  assert.deepEqual(chat.getCursor(), native.getCursor());
  assert.equal(chat.getText(), native.getText());
  let submitted = '';
  chat.onSubmit = text => { submitted = text; };
  chat.handleInput('\r');
  assert.equal(submitted, 'he!llo world');
});

test('autocomplete stays selectable and Escape keeps its native behavior', async () => {
  const {chat, native} = createEditors();
  let interrupted = false;
  chat.onEscape = () => { interrupted = true; };
  for (const editor of [chat, native]) {
    editor.setAutocompleteProvider(new CombinedAutocompleteProvider([
      {name: 'models', description: 'Choose a model'},
      {name: 'settings', description: 'Change settings'},
    ], process.cwd()));
    editor.render(40);
    editor.handleInput('/');
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(chat.isShowingAutocomplete());
  assert.deepEqual(chat.render(40).slice(3).map(stripTerminalSequences),
    native.render(40).slice(3).map(stripTerminalSequences));
  chat.handleInput('\x1b');
  assert.equal(chat.isShowingAutocomplete(), false);
  assert.equal(interrupted, false);
  chat.handleInput('\x1b');
  assert.equal(interrupted, true);
});
