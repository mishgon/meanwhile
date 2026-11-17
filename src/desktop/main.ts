import {
  app,
  dialog,
  BrowserWindow,
  Menu,
  nativeTheme,
  shell,
  systemPreferences,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ipcMain } from 'electron';
import { AuthLease } from './auth-lease.js';
import { CodexLogin } from '../codex-login.js';
import { AttachmentStore } from './attachments.js';
import { trackWindowHeader } from './window-header.js';

process.env.PATH = [
  join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH ?? '',
].join(delimiter);
const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.meanwhile');
const login = new CodexLogin(agentDir);
let loginGeneration = 0;
const authLease = new AuthLease();
let workerAttempt: { id: string; lease: number; cancellation?: Promise<void> } | undefined;
let coordinatorLease: number | undefined;
const attachments = new AttachmentStore(join(agentDir, 'attachments'));
app.setPath('userData', join(agentDir, 'electron'));
process.on('SIGTERM', () => app.quit());

const here = dirname(fileURLToPath(import.meta.url));
let window: BrowserWindow | undefined;
let backend: UtilityProcess | undefined;
let state: unknown;
let quitting = false;
let stopped = false;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    window?.show();
    window?.focus();
  });
  app.on('will-quit', () => { void login.close(); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (stopped || !backend) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    backend.postMessage({ type: 'close' });
    setTimeout(() => {
      backend?.kill();
      stopped = true;
      app.quit();
    }, 5000).unref();
  });
  void app.whenReady().then(() => {
    app.setName('Meanwhile');
    const appearanceFile = join(app.getPath('userData'), 'appearance.json');
    const isTheme = (value: unknown): value is 'system' | 'light' | 'dark' =>
      value === 'system' || value === 'light' || value === 'dark';
    try {
      const value: unknown = JSON.parse(readFileSync(appearanceFile, 'utf8'));
      if (isTheme(value)) nativeTheme.themeSource = value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error);
    }
    if (process.platform === 'darwin') {
      systemPreferences.setUserDefault('ApplePressAndHoldEnabled', 'boolean', false);
    }
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'Meanwhile',
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        },
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [
            { role: 'resetZoom' },
            { role: 'zoomIn' },
            { role: 'zoomOut' },
            { role: 'togglefullscreen' },
          ],
        },
        { role: 'windowMenu' },
      ]),
    );
    window = new BrowserWindow({
      width: 850,
      height: 860,
      minWidth: 460,
      minHeight: 400,
      title: '',
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 16, y: 18 },
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
      show: false,
      webPreferences: {
        preload: join(here, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const updateHeaderHeight = trackWindowHeader(window);
    nativeTheme.on('updated', () => {
      window?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff');
    });
    window.on('page-title-updated', event => event.preventDefault());
    window.once('ready-to-show', () => window?.show());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    const startBackend = () => {
      if (backend || quitting) return;
      backend = utilityProcess.fork(join(here, 'backend.js'), [], {
        env: {
          ...process.env,
        },
        stdio: 'pipe',
        serviceName: 'Meanwhile agent',
      });
      backend.on('message', (message) => {
        if (message?.type === 'coordinator-settled' && typeof message.attempt === 'number') {
          authLease.release(message.attempt);
          if (coordinatorLease === message.attempt) coordinatorLease = undefined;
          return;
        }
        if (message?.type === 'coordinator-auth-url') {
          if (message.attempt !== coordinatorLease) return;
          try {
            const url = new URL(message.url);
            if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com' || url.port || url.username || url.password) throw new Error('Invalid sign-in URL');
            void shell.openExternal(url.href).catch(() => {
              if (authLease.owns(message.attempt)) backend?.postMessage({ type: 'coordinator-open-failed', attempt: message.attempt });
            });
          } catch { backend?.postMessage({ type: 'coordinator-open-failed', attempt: message.attempt }); }
          return;
        }
        if (message?.type === 'closed') {
          stopped = true;
          backend?.kill();
          app.quit();
          return;
        }
        if (message?.type !== 'draft') state = message;
        if (window && !window.isDestroyed()) window.webContents.send('chat-state', message);
      });
      backend.on('exit', () => {
        if (coordinatorLease !== undefined) authLease.release(coordinatorLease);
        coordinatorLease = undefined;
        stopped = true;
        if (quitting) app.quit();
        else {
          state = {
            type: 'error',
            error: 'The agent process stopped. Reopen Meanwhile to resume the conversation.',
          };
          if (window && !window.isDestroyed()) window.webContents.send('chat-state', state);
        }
      });
      backend.stdout?.resume();
      backend.stderr?.on('data', (data) => process.stderr.write(data));
    };
    ipcMain.handle('chat', async (event, command: unknown) => {
      if (
        event.sender !== window?.webContents ||
        event.senderFrame !== window.webContents.mainFrame
      ) {
        return;
      }
      if (!command || typeof command !== 'object') return;
      const value = command as { type?: unknown; text?: unknown; url?: unknown; value?: unknown; attachments?: unknown; height?: unknown; loginId?: unknown };
      if (value.type === 'login-start') {
        const lease = authLease.acquire('worker');
        try {
          const { loginId, authUrl } = await login.start();
          workerAttempt = { id: loginId, lease };
          try {
            const url = new URL(authUrl);
            if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com' || url.port || url.username || url.password) {
              throw new Error('Invalid Codex sign-in URL.');
            }
            await shell.openExternal(url.href);
          } catch (reason) {
            await login.cancel(loginId).catch(() => {});
            throw reason;
          }
          return loginId;
        } catch (reason) {
          if (workerAttempt?.lease === lease) workerAttempt = undefined;
          authLease.release(lease);
          throw reason;
        }
      }
      if (value.type === 'login-wait' && typeof value.loginId === 'string') {
        const generation = loginGeneration;
        const attempt = workerAttempt;
        try {
          await login.wait(value.loginId);
          if (generation === loginGeneration) backend?.postMessage({ type: 'worker-signed-in' });
        } finally {
          if (attempt?.id === value.loginId) await attempt.cancellation?.catch(() => {});
          if (attempt?.id === value.loginId && workerAttempt === attempt) {
            workerAttempt = undefined;
            authLease.release(attempt.lease);
          }
        }
        return;
      }
      if (value.type === 'login-cancel' && typeof value.loginId === 'string') {
        loginGeneration++;
        const attempt = workerAttempt;
        const cancellation = login.cancel(value.loginId);
        if (attempt?.id === value.loginId) attempt.cancellation = cancellation;
        try { await cancellation; }
        finally {
          if (attempt?.id === value.loginId && workerAttempt === attempt) {
            workerAttempt = undefined;
            authLease.release(attempt.lease);
          }
        }
        return;
      }
      if (value.type === 'coordinator-start') {
        if (quitting || !backend || stopped) throw new Error('Meanwhile is not connected.');
        const attempt = authLease.acquire('coordinator');
        coordinatorLease = attempt;
        backend.postMessage({ type: value.type, attempt });
        return;
      }
      if (value.type === 'coordinator-cancel') {
        if (!quitting && backend && !stopped && coordinatorLease !== undefined) backend.postMessage({ type: value.type, attempt: coordinatorLease });
        return;
      }
      if (value.type === 'header-height') {
        updateHeaderHeight(value.height);
        return;
      }
      if (value.type === 'attach') {
        const result = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'] });
        return result.canceled ? [] : attachments.import(result.filePaths);
      }
      if (value.type === 'ready') return state;
      if (value.type === 'get-theme') return nativeTheme.themeSource;
      if (value.type === 'theme') {
        if (!isTheme(value.value)) throw new Error('Invalid appearance.');
        mkdirSync(app.getPath('userData'), { recursive: true });
        writeFileSync(`${appearanceFile}.tmp`, JSON.stringify(value.value));
        renameSync(`${appearanceFile}.tmp`, appearanceFile);
        nativeTheme.themeSource = value.value;
        return;
      }
      if (value.type === 'send' && typeof value.text === 'string') {
        if (value.text.length > 100_000) {
          throw new Error('Message is too long. Split it into messages under 100,000 characters.');
        }
        if (quitting || !backend || stopped) {
          throw new Error('Meanwhile is not connected. Reopen the application.');
        }
        const text = attachments.message(value.text, value.attachments ?? []);
        if (text.trim()) backend.postMessage({ type: 'send', text });
      } else if (value.type === 'stop') {
        if (!quitting && backend && !stopped) backend.postMessage({ type: 'stop' });
      } else if (value.type === 'preference') {
        if (quitting || !backend || stopped) throw new Error('Meanwhile is not connected.');
        backend.postMessage({ type: 'preference', value: value.value });
      } else if (value.type === 'link' && typeof value.url === 'string') {
        const url = new URL(value.url);
        if (url.protocol === 'https:' || url.protocol === 'http:') {
          void shell.openExternal(url.href);
        }
      }
    });
    startBackend();
    void window.loadFile(join(here, 'index.html'));
  });
}
