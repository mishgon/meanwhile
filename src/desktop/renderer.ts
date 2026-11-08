import type { ChatState, ChatMessage, SavedMessage, Reaction } from '../runtime.js';

declare global {
  interface Window {
    meanwhile: {
      ready(): Promise<Update | undefined>;
      send(text: string): Promise<void>;
      stop(): Promise<void>;
      copy(text: string): Promise<void>;
      react(messageId: string, reaction: Reaction | null): Promise<void>;
      openLink(url: string): Promise<void>;
      subscribe(callback: (state: Update) => void): () => void;
    };
    marked: { parse(text: string, options: { async: false }): string };
    DOMPurify: { sanitize(html: string, options: object): string };
  }
}
type Update =
  | ({ type: 'state'; ready: boolean } & ChatState)
  | { type: 'error'; error: string }
  | { type: 'draft'; draft?: ChatMessage };
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = element<HTMLTextAreaElement>('input');
const send = element<HTMLButtonElement>('send');
const scroll = element('scroll');
const messages = element('messages');
const draft = element('draft');
const pending = element('pending');
const status = element('status');
const error = element('error');
let ready = false;
let seen = false;

function markdown(node: HTMLElement, text: string) {
  node.innerHTML = window.DOMPurify.sanitize(window.marked.parse(text, { async: false }), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['img', 'input', 'form', 'button', 'style'],
    FORBID_ATTR: ['style'],
  });
}
function showError(reason: unknown) {
  error.textContent = reason instanceof Error ? reason.message : String(reason);
  error.hidden = false;
}
function resize() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  send.disabled = !ready || !input.value.trim();
}
function messageRow(message: SavedMessage) {
  const row = document.createElement('article');
  row.dataset.id = message.id;
  const content = document.createElement('div');
  content.className = 'message-content';
  const actions = document.createElement('div');
  actions.className = 'message-actions';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.title = 'Copy message';
  copy.setAttribute('aria-label', 'Copy message');
  copy.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="8" y="3" width="12" height="13" rx="2"/><rect x="4" y="8" width="12" height="13" rx="2"/></svg>';
  copy.addEventListener('click', () => {
    void window.meanwhile
      .copy(row.dataset.text ?? '')
      .then(() => {
        copy.dataset.copied = 'true';
        copy.title = 'Copied';
        copy.setAttribute('aria-label', 'Copied');
        setTimeout(() => {
          delete copy.dataset.copied;
          copy.title = 'Copy message';
          copy.setAttribute('aria-label', 'Copy message');
        }, 1500);
      })
      .catch(showError);
  });
  const picker = document.createElement('div');
  picker.className = 'reaction-picker';
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'reaction-trigger';
  trigger.setAttribute('aria-label', 'React to message');
  trigger.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14a4 4 0 0 0 8 0M8 9h1M15 9h1" stroke-linecap="round"/></svg><span class="reaction-symbol" aria-hidden="true"></span>';
  const options = document.createElement('div');
  options.className = 'reaction-options';
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', 'Choose reaction');
  picker.append(trigger, options);
  actions.append(copy, picker);
  for (const reaction of ['❤️', '💩'] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = reaction;
    button.title = `React with ${reaction}`;
    button.setAttribute('aria-label', button.title);
    button.dataset.reaction = reaction;
    button.addEventListener('click', () => {
      const next = button.getAttribute('aria-pressed') === 'true' ? null : reaction;
      void window.meanwhile.react(row.dataset.id!, next).catch(showError);
    });
    options.append(button);
  }
  row.append(content, actions);
  return row;
}

function update(state: Update) {
  seen = true;
  if (state.type === 'draft') {
    const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
    markdown(draft, state.draft?.text ?? '');
    if (follow) scroll.scrollTop = scroll.scrollHeight;
    return;
  }
  if (state.type === 'error') {
    ready = false;
    input.disabled = true;
    resize();
    showError(state.error);
    status.textContent = 'Disconnected';
    return;
  }
  const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
  const becameReady = !ready && state.ready;
  ready = state.ready;
  input.disabled = !ready;
  state.messages.forEach((message, index) => {
    let row = messages.children[index] as HTMLElement | undefined;
    if (!row || row.dataset.id !== message.id) {
      const next = messageRow(message);
      if (row) row.replaceWith(next);
      else messages.append(next);
      row = next;
    }
    row.className = `message ${message.role}`;
    // Leave completed DOM nodes intact so streaming does not disrupt text selection.
    if (row.dataset.text !== message.text) {
      row.dataset.text = message.text;
      const content = row.querySelector<HTMLElement>('.message-content')!;
      if (message.role === 'user') content.textContent = message.text;
      else markdown(content, message.text);
    }
    const trigger = row.querySelector<HTMLButtonElement>('.reaction-trigger')!;
    trigger.dataset.selected = String(!!message.reaction);
    trigger.setAttribute(
      'aria-label',
      message.reaction ? `Change reaction ${message.reaction}` : 'React to message',
    );
    trigger.querySelector('.reaction-symbol')!.textContent = message.reaction ?? '';
    for (const button of row.querySelectorAll<HTMLButtonElement>(
      '.reaction-options > button[data-reaction]',
    )) {
      button.setAttribute('aria-pressed', String(button.dataset.reaction === message.reaction));
    }
  });
  while (messages.children.length > state.messages.length) messages.lastChild?.remove();
  markdown(draft, state.draft?.text ?? '');
  pending.replaceChildren(
    ...state.pending.map((text) => {
      const row = document.createElement('div');
      row.className = 'message user';
      const content = document.createElement('div');
      content.className = 'message-content';
      content.textContent = text;
      row.append(content);
      return row;
    }),
  );
  status.textContent = !ready ? 'Restoring conversation…' : state.busy ? 'Thinking…' : '';
  status.classList.toggle('busy', state.busy);
  element('stop').hidden = !state.busy;
  error.hidden = !state.error;
  error.textContent = state.error ?? '';
  resize();
  if (becameReady) input.focus();
  if (follow) scroll.scrollTop = scroll.scrollHeight;
}
window.meanwhile.subscribe(update);
void window.meanwhile
  .ready()
  .then((state) => {
    if (state && !seen) update(state);
  })
  .catch(showError);
input.addEventListener('input', resize);
window.addEventListener('resize', resize);
new ResizeObserver(() => {
  const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
  document.documentElement.style.setProperty(
    '--composer-height',
    `${element('footer').offsetHeight}px`,
  );
  if (follow) scroll.scrollTop = scroll.scrollHeight;
}).observe(element('footer'));
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    element<HTMLFormElement>('composer').requestSubmit();
  }
});
element('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!ready || !input.value.trim()) return;
  const text = input.value;
  input.value = '';
  resize();
  void window.meanwhile.send(text).catch((reason) => {
    input.value = text + (input.value ? `\n${input.value}` : '');
    resize();
    showError(reason);
  });
  input.focus();
});
element('stop').addEventListener('click', () => {
  void window.meanwhile.stop().catch(showError);
});
document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest('a');
  if (link) {
    event.preventDefault();
    void window.meanwhile.openLink(link.href).catch(showError);
  }
});
