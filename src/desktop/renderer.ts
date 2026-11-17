import { setupLogin } from './login.js';
import type { Attachment } from './attachments.js';
import type { Preferences } from './preferences.js';
import { findChatMatches, revealChatMatch } from './search.js';
import type { ChatState, ChatMessage } from '../runtime.js';

declare global {
  interface Window {
    meanwhile: {
      coordinatorStart(): Promise<void>;
      coordinatorCancel(): Promise<void>;
      loginStart(): Promise<string>;
      loginWait(loginId: string): Promise<void>;
      loginCancel(loginId: string): Promise<void>;
      stop(): Promise<void>;
      getTheme(): Promise<string>;
      setTheme(value: string): Promise<void>;
      setPreference(value: { provider: string; model: string } | { effort: string }): Promise<void>;
      ready(): Promise<Update | undefined>;
      attach(): Promise<Attachment[]>;
      send(text: string, attachments?: string[]): Promise<void>;
      openLink(url: string): Promise<void>;
      subscribe(callback: (state: Update) => void): () => void;
    };
    marked: { parse(text: string, options: { async: false }): string };
    DOMPurify: { sanitize(html: string, options: object): string };
  }
}
type Update =
  | ({ type: 'state'; ready: boolean; workerRequired?: boolean; workerError?: string; coordinatorRequired?: boolean; coordinatorConnecting?: boolean; coordinatorError?: string; preferences?: Preferences; preferencesDisabled?: boolean; preferencesSaving?: boolean; preferenceError?: string } & ChatState)
  | { type: 'error'; error: string }
  | { type: 'draft'; draft?: ChatMessage };
const workerLogin = setupLogin(document, {
  start: () => window.meanwhile.loginStart(),
  wait: id => window.meanwhile.loginWait(id),
  cancel: id => window.meanwhile.loginCancel(id),
});
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const coordinatorConnect = element('coordinator-connect');
const coordinatorStart = element<HTMLButtonElement>('coordinator-start');
const coordinatorCancel = element<HTMLButtonElement>('coordinator-cancel');
function startCoordinator() {
  coordinatorConnect.hidden = false;
  coordinatorConnecting = true;
  input.disabled = true;
  updateSend();
  void window.meanwhile.coordinatorStart().catch(reason => {
    coordinatorConnecting = false;
    input.disabled = !ready;
    updateSend();
    element('coordinator-error').textContent = String(reason).includes('Finish or cancel the other sign-in')
      ? 'Finish or cancel the other sign-in, then try again.' : 'Could not start sign-in. Please try again.';
    element('coordinator-error').hidden = false;
  });
}
coordinatorStart.addEventListener('click', startCoordinator);
coordinatorCancel.addEventListener('click', () => { void window.meanwhile.coordinatorCancel(); });
const input = element<HTMLTextAreaElement>('input');
const send = element<HTMLButtonElement>('send');
const attach = element<HTMLButtonElement>('attach');
let attached: Attachment[] = [];
let attaching = false;
const scroll = element('scroll');
const messages = element('messages');
const draft = element('draft');
const thinking = element('thinking');
const pending = element('pending');
const status = element('status');
const error = element('error');
const searchBar = element('search-bar');
const searchInput = element<HTMLInputElement>('search-input');
const searchCount = element('search-count');
const settings = element('settings');
const settingsFields = element<HTMLFieldSetElement>('settings-fields');
const modelSelect = element<HTMLSelectElement>('model-select');
const effortSelect = element<HTMLSelectElement>('effort-select');
let preferencesSaving = false;
let ready = false;
let coordinatorConnecting = false;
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
  const hasText = !!input.value.trim() || attached.length > 0;
  const stopping = ready && busy && !hasText;
  attach.disabled = !ready || coordinatorConnecting || attaching;
  send.disabled = !ready || coordinatorConnecting || preferencesSaving || attaching || (!hasText && !busy);
  send.hidden = !hasText && !stopping;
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
    const follow = searchBar.hidden && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
    const hadText = !!draft.textContent;
    const wasThinking = !thinking.hidden;
    const hadNestedMessages = !!draft.querySelector('.message');
    markdown(draft, state.draft?.text ?? '');
    thinking.hidden = !busy || !!state.draft?.text;
    // Nested messages can come from Markdown HTML and also affect grouping.
    if (hadText !== !!draft.textContent || wasThinking !== !thinking.hidden ||
        hadNestedMessages || draft.querySelector('.message')) groupMessages();
    refreshSearch();
    if (follow) scroll.scrollTop = scroll.scrollHeight;
    return;
  }
  if (state.type === 'error') {
    ready = false;
    busy = false;
    input.disabled = true;
    settingsFields.disabled = true;
    updateSend();
    showError(state.error);
    status.textContent = 'Disconnected';
    thinking.hidden = true;
    groupMessages();
    return;
  }
  const follow = searchBar.hidden && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
  const becameReady = !ready && state.ready;
  ready = state.ready;
  coordinatorConnecting = !!state.coordinatorConnecting;
  if (state.workerRequired) workerLogin.show(); else workerLogin.hide();
  element('worker-error').textContent = state.workerError ?? '';
  element('worker-error').hidden = !state.workerError;
  coordinatorConnect.hidden = !state.coordinatorRequired && !state.coordinatorConnecting && !state.coordinatorError;
  coordinatorStart.hidden = !!state.coordinatorConnecting;
  coordinatorCancel.hidden = !state.coordinatorConnecting;
  element('coordinator-status').textContent = state.coordinatorConnecting ? 'Complete sign-in in your browser.' : '';
  element('coordinator-error').textContent = state.coordinatorError ?? '';
  element('coordinator-error').hidden = !state.coordinatorError;
  busy = state.busy;
  preferencesSaving = !!state.preferencesSaving;
  updatePreferences(state);
  input.disabled = !ready || coordinatorConnecting;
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
  status.textContent = !ready && !state.coordinatorRequired ? 'Restoring conversation…' : '';
  groupMessages();
  error.hidden = !state.error;
  error.textContent = state.error ?? '';
  updateSend();
  refreshSearch();
  if (becameReady && searchBar.hidden) input.focus();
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
const footer = element('footer');
let composerHeight = 0;
const layoutObserver = new ResizeObserver(() => {
  const height = footer.getBoundingClientRect().height;
  if (height && height !== composerHeight) {
    composerHeight = height;
    scroll.style.setProperty('--composer-height', `${height}px`);
  }
  viewportWidth = scroll.clientWidth;
  viewportHeight = scroll.clientHeight;
  if (followBottom && searchBar.hidden) scroll.scrollTop = scroll.scrollHeight;
});
layoutObserver.observe(scroll);
layoutObserver.observe(footer);
function renderAttachments() {
  const list = element('attachments');
  list.hidden = !attached.length;
  list.replaceChildren(...attached.map(file => {
    const chip = document.createElement('div');
    chip.className = 'attachment';
    const label = document.createElement('span');
    label.textContent = file.name;
    label.title = file.path;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.addEventListener('click', () => {
      attached = attached.filter(item => item.id !== file.id);
      renderAttachments();
      updateSend();
    });
    chip.append(label, remove);
    return chip;
  }));
}
attach.addEventListener('click', async () => {
  attaching = true;
  updateSend();
  try {
    attached.push(...await window.meanwhile.attach());
    renderAttachments();
  } catch (reason) { showError(reason); }
  finally { attaching = false; updateSend(); input.focus(); }
});
input.addEventListener('input', updateSend);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!input.value.trim() && !attached.length) return;
    element<HTMLFormElement>('composer').requestSubmit();
  }
});
element('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!ready || coordinatorConnecting || preferencesSaving || attaching) return;
  if (!input.value.trim() && !attached.length) {
    if (busy) void window.meanwhile.stop().catch(showError);
    return;
  }
  const text = input.value;
  const files = attached;
  attached = [];
  renderAttachments();
  input.value = '';
  updateSend();
  void window.meanwhile.send(text, files.map(file => file.id)).catch((reason) => {
    attached = [...files, ...attached];
    renderAttachments();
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

let matches: Range[] = [];
let matchIndex = 0;
function showSearchResult(reveal: boolean) {
  searchCount.textContent = searchInput.value ? `${matches.length ? matchIndex + 1 : 0} / ${matches.length}` : '';
  CSS.highlights.set('chat-matches', new Highlight(...matches));
  const active = matches[matchIndex];
  CSS.highlights.set('chat-active-match', new Highlight(...(active ? [active] : [])));
  if (active && reveal) {
    const visibleHeight = Math.max(0, Math.min(
      scroll.clientHeight, footer.getBoundingClientRect().top - scroll.getBoundingClientRect().top,
    ));
    revealChatMatch(active, scroll, visibleHeight);
  }
}
function refreshSearch() {
  if (searchBar.hidden) return;
  matches = findChatMatches(scroll, searchInput.value);
  matchIndex = Math.min(matchIndex, Math.max(0, matches.length - 1));
  showSearchResult(false);
}
function search(next = false, forward = true) {
  if (next && matches.length) {
    matchIndex = (matchIndex + (forward ? 1 : -1) + matches.length) % matches.length;
  } else {
    matches = findChatMatches(scroll, searchInput.value);
    matchIndex = 0;
  }
  showSearchResult(true);
}
function toggleSearch(open: boolean) {
  searchBar.hidden = !open;
  element('search-toggle').setAttribute('aria-expanded', String(open));
  if (open) {
    searchInput.focus();
    searchInput.select();
    if (searchInput.value) search();
  } else {
    searchInput.value = '';
    search();
    input.focus();
  }
}
element('search-toggle').addEventListener('click', () => toggleSearch(searchBar.hidden));
element('search-close').addEventListener('click', () => toggleSearch(false));
searchInput.addEventListener('input', () => search());
searchBar.addEventListener('submit', event => { event.preventDefault(); search(true); });
element('search-previous').addEventListener('click', () => search(true, false));
searchInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && event.shiftKey) {
    event.preventDefault();
    search(true, false);
  }
});
document.addEventListener('keydown', event => {
  if (!settings.hidden) {
    if (event.key === 'Escape') { event.preventDefault(); showSettings(false); }
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    toggleSearch(true);
  } else if (event.key === 'Escape' && !searchBar.hidden) {
    event.preventDefault();
    toggleSearch(false);
  }
});
let chatScrollTop = 0;
function showSettings(open: boolean) {
  if (open) {
    chatScrollTop = scroll.scrollTop;
    toggleSearch(false);
  }
  settings.hidden = !open;
  scroll.hidden = open;
  element('footer').hidden = open;
  element('search-toggle').hidden = open;
  element('settings-toggle').hidden = open;
  element('settings-close').hidden = !open;
  if (!open) scroll.scrollTop = chatScrollTop;
  element(open ? 'settings-close' : 'settings-toggle').focus();
}
element('coordinator-reconnect').addEventListener('click', () => { showSettings(false); startCoordinator(); });
element('settings-toggle').addEventListener('click', () => showSettings(true));
element('settings-close').addEventListener('click', () => showSettings(false));
function updatePreferences(state: Extract<Update, { type: 'state' }>) {
  const value = state.preferences;
  settingsFields.disabled = !value || !!state.preferencesDisabled;
  (element('coordinator-reconnect') as HTMLButtonElement).disabled = !ready || !!state.preferencesDisabled || !!state.coordinatorConnecting;
  element('settings-status').textContent = preferencesSaving ? 'Saving…' :
    state.preferencesDisabled ? 'Available after the current reply finishes.' : '';
  element('settings-error').textContent = state.preferenceError ?? '';
  element('settings-error').hidden = !state.preferenceError;
  if (!value) return;
  const modelsKey = JSON.stringify(value.models);
  if (modelSelect.dataset.models !== modelsKey) {
    modelSelect.dataset.models = modelsKey;
    modelSelect.replaceChildren(...value.models.map(model =>
      new Option(`${model.name} · ${model.provider}`, JSON.stringify([model.provider, model.id]))));
  }
  modelSelect.value = JSON.stringify([value.provider, value.model]);
  const effortsKey = value.efforts.join(',');
  if (effortSelect.dataset.efforts !== effortsKey) {
    effortSelect.dataset.efforts = effortsKey;
    effortSelect.replaceChildren(...value.efforts.map(level => new Option(level, level)));
  }
  effortSelect.value = value.effort;
}
function setPreference(value: Parameters<Window['meanwhile']['setPreference']>[0]) {
  settingsFields.disabled = true;
  element('settings-status').textContent = 'Saving…';
  void window.meanwhile.setPreference(value).catch(reason => {
    settingsFields.disabled = busy || !ready;
    element('settings-status').textContent = '';
    element('settings-error').hidden = false;
    element('settings-error').textContent = String(reason);
  });
}
modelSelect.addEventListener('change', () => {
  const [provider, model] = JSON.parse(modelSelect.value) as [string, string];
  setPreference({ provider, model });
});
effortSelect.addEventListener('change', () => setPreference({ effort: effortSelect.value }));

const themeSelect = element<HTMLSelectElement>('theme-select');
void window.meanwhile.getTheme().then(value => {
  themeSelect.value = value;
  themeSelect.disabled = false;
}).catch(showError);
themeSelect.addEventListener('change', () => {
  themeSelect.disabled = true;
  void window.meanwhile.setTheme(themeSelect.value).catch(async reason => {
    themeSelect.value = await window.meanwhile.getTheme();
    showError(reason);
  }).finally(() => { themeSelect.disabled = false; });
});
