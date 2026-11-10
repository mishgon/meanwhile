const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meanwhile', {
  getTheme: () => ipcRenderer.invoke('chat', { type: 'get-theme' }),
  setTheme: (value) => ipcRenderer.invoke('chat', { type: 'theme', value }),
  setPreference: (value) => ipcRenderer.invoke('chat', { type: 'preference', value }),
  ready: () => ipcRenderer.invoke('chat', { type: 'ready' }),
  stop: () => ipcRenderer.invoke('chat', { type: 'stop' }),
  send: (text) => ipcRenderer.invoke('chat', { type: 'send', text }),
  openLink: (url) => ipcRenderer.invoke('chat', { type: 'link', url }),
  subscribe: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('chat-state', listener);
    return () => ipcRenderer.removeListener('chat-state', listener);
  },
});
