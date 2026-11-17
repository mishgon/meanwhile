const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meanwhile', {
  coordinatorStart: () => ipcRenderer.invoke('chat', { type: 'coordinator-start' }),
  coordinatorCancel: () => ipcRenderer.invoke('chat', { type: 'coordinator-cancel' }),
  loginStatus: () => ipcRenderer.invoke('chat', { type: 'login-status' }),
  loginStart: () => ipcRenderer.invoke('chat', { type: 'login-start' }),
  loginWait: (loginId) => ipcRenderer.invoke('chat', { type: 'login-wait', loginId }),
  loginCancel: (loginId) => ipcRenderer.invoke('chat', { type: 'login-cancel', loginId }),
  getTheme: () => ipcRenderer.invoke('chat', { type: 'get-theme' }),
  setTheme: (value) => ipcRenderer.invoke('chat', { type: 'theme', value }),
  setPreference: (value) => ipcRenderer.invoke('chat', { type: 'preference', value }),
  ready: () => ipcRenderer.invoke('chat', { type: 'ready' }),
  stop: () => ipcRenderer.invoke('chat', { type: 'stop' }),
  attach: () => ipcRenderer.invoke('chat', { type: 'attach' }),
  send: (text, attachments = []) => ipcRenderer.invoke('chat', { type: 'send', text, attachments }),
  openLink: (url) => ipcRenderer.invoke('chat', { type: 'link', url }),
  subscribe: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('chat-state', listener);
    return () => ipcRenderer.removeListener('chat-state', listener);
  },
});

// Page zoom changes CSS-to-DIP scaling without changing the header's CSS height.
window.addEventListener('DOMContentLoaded', () => {
  const header = document.getElementById('chat-header');
  if (!header) return;
  const syncHeader = () => {
    void ipcRenderer.invoke('chat', {
      type: 'header-height', height: header.getBoundingClientRect().height,
    }).catch(console.error);
  };
  new ResizeObserver(syncHeader).observe(header);
  window.addEventListener('resize', syncHeader);
  syncHeader();
});
