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
  const showError = (reason: unknown) => {
    error.textContent = reason instanceof Error ? reason.message : String(reason);
    error.hidden = false;
    status.textContent = 'Sign in to connect Codex to Meanwhile.';
    start.disabled = false;
    start.hidden = false;
    cancel.hidden = true;
  };
  const ready = () => {
    document.body.dataset.login = 'ready';
    (document.getElementById('input') as HTMLTextAreaElement).focus();
  };
  void client.status().then(result => {
    if (result === 'signed-in') ready();
    else {
      document.body.dataset.login = 'required';
      status.textContent = 'Sign in to connect Codex to Meanwhile.';
      start.disabled = false;
    }
  }).catch(reason => {
    document.body.dataset.login = 'required';
    showError(reason);
  });
  start.addEventListener('click', () => {
    const attempt = ++generation;
    error.hidden = true;
    start.disabled = true;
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
      } catch (reason) {
        if (attempt === generation) showError(reason);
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
    if (id) {
      const cancelled = generation;
      void client.cancel(id).catch(reason => { if (cancelled === generation) showError(reason); });
    }
  });
}
