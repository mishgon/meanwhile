import type { ChatState, ChatMessage } from '../runtime.js';

declare global {
  interface Window {
    meanwhile: {
      stop(): Promise<void>;
      ready(): Promise<Update | undefined>;
      send(text: string): Promise<void>;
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
function updateSend() {
  const hasText = !!input.value.trim();
  const stopping = ready && busy && !hasText;
  send.disabled = !ready || (!hasText && !busy);
  send.dataset.action = stopping ? 'stop' : hasText ? 'send' : 'idle';
  send.setAttribute('aria-label', stopping ? 'Stop reply' : 'Send message');
  element('send-icon').toggleAttribute('hidden', stopping);
  element('stop-icon').toggleAttribute('hidden', !stopping);
}
function groupMessages() {
  const rows = Array.from(scroll.querySelectorAll<HTMLElement>('.message'))
    .filter(row => !row.hidden && !!row.textContent);
  for (const [index, row] of rows.entries()) {
    const role = row.classList.contains('user') ? 'user' : 'assistant';
    const bubble = row.classList.contains(role);
    const sameAuthor = (other?: HTMLElement) =>
      other?.classList.contains(role);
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
    updateSend();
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
    row.className = `message ${message.role}`;
    // Leave completed DOM nodes intact so streaming does not disrupt text selection.
    if (row.dataset.text !== message.text) {
      row.dataset.text = message.text;
      if (message.role === 'user') row.textContent = message.text;
      else markdown(row, message.text);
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
  updateSend();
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
// Remember intentional scrolling separately from viewport changes caused by the composer.
let followBottom = true;
let viewportWidth = scroll.clientWidth;
let viewportHeight = scroll.clientHeight;
scroll.addEventListener('scroll', () => {
  if (scroll.clientWidth !== viewportWidth || scroll.clientHeight !== viewportHeight) return;
  followBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
});
new ResizeObserver(() => {
  viewportWidth = scroll.clientWidth;
  viewportHeight = scroll.clientHeight;
  if (followBottom) scroll.scrollTop = scroll.scrollHeight;
}).observe(scroll);
input.addEventListener('input', updateSend);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!input.value.trim()) return;
    element<HTMLFormElement>('composer').requestSubmit();
  }
});
element('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!ready) return;
  if (!input.value.trim()) {
    if (busy) void window.meanwhile.stop().catch(showError);
    return;
  }
  const text = input.value;
  input.value = '';
  updateSend();
  void window.meanwhile.send(text).catch((reason) => {
    input.value = text + (input.value ? `\n${input.value}` : '');
    updateSend();
    showError(reason);
  });
  input.focus();
});
document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest('a');
  if (link) {
    event.preventDefault();
    void window.meanwhile.openLink(link.href).catch(showError);
  }
});
