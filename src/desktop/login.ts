export interface LoginClient {
  status(): Promise<'signed-in' | 'signed-out'>;
  start(): Promise<string>;
  wait(loginId: string): Promise<void>;
  cancel(loginId: string): Promise<void>;
}

export function setupLogin(document: Document, client: LoginClient): void {
  const start = document.getElementById('login-start') as HTMLButtonElement;
  const cancel = document.getElementById('login-cancel') as HTMLButtonElement;
  const status = document.getElementById('login-status')!;
  const error = document.getElementById('login-error')!;
  let generation = 0;
  let loginId: string | undefined;
  const showError = (message: string, focus = false) => {
    error.textContent = message;
    error.hidden = false;
    status.textContent = '';
    start.disabled = false;
    start.hidden = false;
    cancel.hidden = true;
    if (focus) start.focus();
  };
  const ready = () => {
    document.body.dataset.login = 'ready';
    (document.getElementById('input') as HTMLTextAreaElement).focus();
  };
  void client.status().then(result => {
    if (result === 'signed-in') ready();
    else {
      document.body.dataset.login = 'required';
      status.textContent = '';
      start.disabled = false;
      start.hidden = false;
    }
  }).catch(() => {
    document.body.dataset.login = 'required';
    showError('Could not check sign-in. Please try signing in.');
  });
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
        start.hidden = true;
        cancel.hidden = false;
        status.textContent = 'Complete sign-in in your browser.';
        await client.wait(id);
        if (attempt === generation) ready();
      } catch {
        if (attempt === generation) showError('Sign-in failed. Please try again.', true);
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
      void client.cancel(id).catch(() => { if (cancelled === generation) showError('Could not cancel sign-in. Please try again.', true); });
    }
  });
}
