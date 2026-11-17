export interface LoginClient {
  start(): Promise<string>;
  wait(loginId: string): Promise<void>;
  cancel(loginId: string): Promise<void>;
}

/** Shows worker sign-in only when a deferred operation needs it. */
export function setupLogin(document: Document, client: LoginClient) {
  const card = document.getElementById('login')!;
  const start = document.getElementById('login-start') as HTMLButtonElement;
  const cancel = document.getElementById('login-cancel') as HTMLButtonElement;
  const status = document.getElementById('login-status')!;
  const error = document.getElementById('login-error')!;
  let generation = 0;
  let loginId: string | undefined;
  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = false;
    status.textContent = '';
    start.disabled = false;
    start.hidden = false;
    cancel.hidden = true;
  };
  start.addEventListener('click', () => {
    const attempt = ++generation;
    error.hidden = true;
    start.hidden = true;
    cancel.hidden = false;
    cancel.focus();
    status.textContent = 'Opening the sign-in page…';
    void (async () => {
      try {
        const id = await client.start();
        if (attempt !== generation) { await client.cancel(id); return; }
        loginId = id;
        status.textContent = 'Complete sign-in in your browser.';
        await client.wait(id);
        if (attempt === generation) status.textContent = 'Finishing sign-in…';
      } catch (reason) {
        if (attempt === generation) showError(String(reason).includes('Finish or cancel the other sign-in')
          ? 'Finish or cancel the other sign-in, then try again.' : 'Sign-in failed. Please try again.');
      }
    })();
  });
  cancel.addEventListener('click', () => {
    const id = loginId;
    ++generation;
    loginId = undefined;
    cancel.hidden = true;
    start.hidden = false;
    start.disabled = false;
    status.textContent = 'Sign-in cancelled.';
    start.focus();
    if (id) {
      const cancelled = generation;
      void client.cancel(id).catch(() => {
        if (cancelled === generation) showError('Could not cancel sign-in. Please try again.');
      });
    }
  });
  return {
    show() {
      if (!card.hidden) return;
      ++generation;
      card.hidden = false;
      loginId = undefined;
      start.hidden = false;
      start.disabled = false;
      cancel.hidden = true;
      status.textContent = '';
      error.hidden = true;
    },
    hide() { card.hidden = true; },
  };
}
