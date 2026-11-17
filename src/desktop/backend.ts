import { homedir } from 'node:os';
import { join } from 'node:path';
import { changePreference, preferences } from './preferences.js';
import { CodexLogin } from '../codex-login.js';
import { WorkerAccess } from '../worker-access.js';
import { CoordinatorLogin } from '../coordinator-login.js';
import { chatMessage, chatState, coordinatorReady, openChat, type ChatMessage } from '../runtime.js';

const port = process.parentPort;
if (!port) throw new Error('Desktop backend must run in an Electron utility process');
const send = (message: unknown) => port.postMessage(message);
let chat: Awaited<ReturnType<typeof openChat>> | undefined;
let draft: ChatMessage | undefined;
let error: string | undefined;
let closing = false;
let ready = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let initializing: Promise<void>;
let preferenceChange: Promise<void> | undefined;
let preferenceError: string | undefined;
let coordinatorLogin: CoordinatorLogin | undefined;
let coordinatorAttempt: Promise<void> | undefined;
let coordinatorError: string | undefined;
let coordinatorCancelled = false;
let extensionsBound = false;
let workerRequired = false;
let workerError: string | undefined;
let workerGeneration = 0;
const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.meanwhile');
const workerLogin = new CodexLogin(agentDir);
const workerAccess = new WorkerAccess(() => workerLogin.status(), () => {
  workerError = undefined;
  workerRequired = true;
  const generation = ++workerGeneration;
  publish();
  void workerLogin.status().then(async status => {
    if (status !== 'signed-in' || generation !== workerGeneration || closing) return;
    await workerAccess.signedIn();
    if (generation === workerGeneration) { workerRequired = false; publish(); }
  }).catch(() => {});
}, reason => {
  const message = reason instanceof Error ? reason.message : '';
  workerError = message === 'The bundled Codex runtime is missing or not executable. Reinstall Meanwhile.'
    ? message : 'Could not connect to Codex. Check your connection and try again.';
  publish();
});

async function bindExtensions() {
  if (extensionsBound || !chat) return;
  await chat.session.bindExtensions({ onError: event => fail(event.error) });
  extensionsBound = true;
}

function publish() {
  clearTimeout(timer);
  timer = undefined;
  if (chat && !closing) send({
    type: 'state', ready, workerRequired, workerError, coordinatorRequired: !ready, coordinatorConnecting: !!coordinatorAttempt, coordinatorError, ...chatState(chat.session), draft, error,
    preferences: preferences(chat.session),
    preferencesDisabled: !chat.session.isIdle || !!preferenceChange,
    preferencesSaving: !!preferenceChange,
    preferenceError,
  });
}
function fail(reason: unknown) {
  error = reason instanceof Error ? reason.message : String(reason);
  if (chat) publish();
  else send({ type: 'error', error });
}

port.on('message', ({ data }) => {
  if (data?.type === 'close') {
    closing = true;
    coordinatorLogin?.cancel();
    clearTimeout(timer);
    void (async () => {
      await initializing;
      await coordinatorAttempt;
      await preferenceChange;
      await workerLogin.close();
      if (chat) {
        if (extensionsBound) await chat.session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
        await chat.session.abort();
        chat.session.dispose();
        await chat.settingsManager.flush();
      }
      send({ type: 'closed' });
    })().catch(fail);
  } else if (data?.type === 'coordinator-start' && chat && !ready && !coordinatorAttempt && !closing) {
    coordinatorError = undefined;
    coordinatorCancelled = false;
    coordinatorAttempt = coordinatorLogin!.start().then(async () => {
      await chat!.settingsManager.flush();
      await bindExtensions();
      ready = coordinatorReady(chat!.session);
    }).catch(reason => {
      if (!coordinatorCancelled) coordinatorError = reason instanceof Error && reason.message.startsWith('Port 1455 is in use')
        ? 'Finish or cancel the other sign-in, then try again.'
        : 'Could not connect ChatGPT. Check your connection and access, then try again.';
    }).finally(() => { coordinatorAttempt = undefined; publish(); });
    publish();
  } else if (data?.type === 'coordinator-open-failed') {
    coordinatorCancelled = false;
    coordinatorLogin?.cancel();
  } else if (data?.type === 'coordinator-cancel') {
    coordinatorCancelled = true;
    coordinatorLogin?.cancel();
  } else if (data?.type === 'worker-signed-in' && !closing) {
    const generation = ++workerGeneration;
    void workerAccess.signedIn().then(() => {
      if (generation === workerGeneration) { workerRequired = false; workerError = undefined; publish(); }
    }).catch(fail);
  } else if (data?.type === 'preference' && chat && !closing) {
    if (preferenceChange) return;
    preferenceError = undefined;
    const current = chat;
    preferenceChange = changePreference(current.session, data.value)
      .then(() => current.settingsManager.flush())
      .catch(reason => { preferenceError = reason instanceof Error ? reason.message : String(reason); })
      .finally(() => { preferenceChange = undefined; publish(); });
    publish();
  } else if (data?.type === 'stop' && chat && !closing) {
    void chat.session.abort().then(publish).catch(fail);
  } else if (
    data?.type === 'send' &&
    typeof data.text === 'string' &&
    data.text.trim() &&
    ready && chat &&
    !closing
  ) {
    error = undefined;
    const current = chat;
    void (preferenceChange ?? Promise.resolve())
      .then(() => {
        if (closing) return;
        return current.session.prompt(data.text, {
          streamingBehavior: 'steer',
          expandPromptTemplates: false,
        });
      })
      .catch(fail);
  }
});

initializing = (async () => {
  try {
    chat = await openChat(agentDir, workerAccess);
    coordinatorLogin = new CoordinatorLogin(chat.session,
      () => chat!.settingsManager.getOrCreateDeviceId(),
      url => send({ type: 'coordinator-auth-url', url }));
    chat.session.subscribe((event) => {
      if (event.type === 'message_update') {
        draft = chatMessage(event.message);
        timer ??= setTimeout(() => {
          timer = undefined;
          if (!closing) send({ type: 'draft', draft });
        }, 32);
      } else if (event.type === 'message_end') {
        draft = undefined;
        if (event.message.role === 'assistant' && event.message.stopReason === 'error') {
          error = event.message.errorMessage;
        }
        // pi persists message_end after notifying subscribers.
        queueMicrotask(publish);
      } else if (
        ['agent_start', 'agent_settled', 'queue_update', 'entry_appended'].includes(event.type)
      ) {
        queueMicrotask(publish);
      }
    });
    ready = coordinatorReady(chat.session);
    if (ready) await bindExtensions();
    publish();
  } catch (reason) {
    fail(reason);
  }
})();
