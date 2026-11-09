import type { ChatState, ChatMessage } from '../runtime.js';

declare global {
  interface Window {
    meanwhile: {
      ready(): Promise<Update | undefined>;
      send(text: string): Promise<void>;
      stop(): Promise<void>;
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
const thinking = element('thinking');
const pending = element('pending');
const status = element('status');
const error = element('error');
let ready = false;
let seen = false;
let busy = false;

function markdown(node: HTMLElement, text: string) {
  if (node === draft) {
    if (node.dataset.markdown === text) return;
    node.dataset.markdown = text;
  }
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
  const stopping = ready && busy && !input.value.trim();
  send.type = stopping ? 'button' : 'submit';
  send.dataset.action = stopping ? 'stop' : 'send';
  send.textContent = stopping ? '' : '↑';
  send.setAttribute('aria-label', stopping ? 'Stop reply' : 'Send message');
  send.title = stopping ? 'Stop reply' : 'Send message';
  send.disabled = !ready || (!busy && !input.value.trim());
}
function groupMessages() {
  const rows = Array.from(scroll.querySelectorAll<HTMLElement>('.message'))
    .filter(row => !row.hidden && !!row.textContent);
  for (const [index, row] of rows.entries()) {
    const role = row.classList.contains('user') ? 'user' : 'assistant';
    const bubble = row.classList.contains(role) && !row.classList.contains('notice');
    const sameAuthor = (other?: HTMLElement) =>
      other?.classList.contains(role) && !other.classList.contains('notice');
    row.classList.toggle('group-start', bubble && !sameAuthor(rows[index - 1]));
    row.classList.toggle('group-end', bubble && !sameAuthor(rows[index + 1]));
  }
}
function update(state: Update) {
  seen = true;
  if (state.type === 'draft') {
    const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
    markdown(draft, state.draft?.text ?? '');
    thinking.hidden = !busy || !!state.draft?.text;
    groupMessages();
    if (follow) scroll.scrollTop = scroll.scrollHeight;
    return;
  }
  if (state.type === 'error') {
    ready = false;
    busy = false;
    input.disabled = true;
    resize();
    showError(state.error);
    status.textContent = 'Disconnected';
    thinking.hidden = true;
    groupMessages();
    return;
  }
  const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
  const becameReady = !ready && state.ready;
  ready = state.ready;
  busy = state.busy;
  input.disabled = !ready;
  state.messages.forEach((message, index) => {
    let row = messages.children[index] as HTMLElement | undefined;
    if (!row) {
      row = document.createElement('article');
      messages.append(row);
    }
    row.className = `message ${message.role}${message.stopped && !message.text ? ' notice' : ''}`;
    // Leave completed DOM nodes intact so streaming does not disrupt text selection.
    if (row.dataset.text !== message.text || row.dataset.stopped !== String(!!message.stopped)) {
      row.dataset.text = message.text;
      row.dataset.stopped = String(!!message.stopped);
      if (message.role === 'user') row.textContent = message.text;
      else markdown(row, message.text);
      if (message.stopped) {
        const notice = document.createElement('div');
        notice.className = 'stopped';
        notice.textContent = 'You stopped';
        row.append(notice);
      }
    }
  });
  while (messages.children.length > state.messages.length) messages.lastChild?.remove();
  markdown(draft, state.draft?.text ?? '');
  thinking.hidden = !busy || !!state.draft?.text;
  pending.replaceChildren(
    ...state.pending.map((text) => {
      const row = document.createElement('div');
      row.className = 'message user';
      row.textContent = text;
      return row;
    }),
  );
  status.textContent = !ready ? 'Restoring conversation…' : '';
  groupMessages();
  error.hidden = !state.error;
  error.textContent = state.error ?? '';
  resize();
  if (becameReady) input.focus();
  if (follow) scroll.scrollTop = scroll.scrollHeight;
}
let frame: number | undefined;
let updates: Update[] = [];
function enqueue(state: Update) {
  seen = true;
  // Keep only the newest snapshot/draft while animation frames are paused in the background.
  if (state.type === 'state') updates = [state];
  else {
    updates = updates.filter(previous => previous.type !== state.type);
    updates.push(state);
  }
  frame ??= requestAnimationFrame(() => {
    frame = undefined;
    const batch = updates;
    updates = [];
    for (const next of batch) update(next);
  });
}
window.meanwhile.subscribe(enqueue);
void window.meanwhile
  .ready()
  .then((state) => {
    if (state && !seen) enqueue(state);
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
send.addEventListener('click', () => {
  if (ready && busy && !input.value.trim()) {
    void window.meanwhile.stop().catch(showError);
  }
});
document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest('a');
  if (link) {
    event.preventDefault();
    void window.meanwhile.openLink(link.href).catch(showError);
  }
});
