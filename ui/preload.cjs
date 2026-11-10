const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('meanwhile', {
  onDesign: (callback) => {
    ipcRenderer.on('chat-design', (_event, design) => callback(design));
  },
  ready: () => ipcRenderer.invoke('chat', { type: 'ready' }),
  send: (text) => ipcRenderer.invoke('chat', { type: 'send', text }),
  openLink: (url) => ipcRenderer.invoke('chat', { type: 'link', url }),
  subscribe: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('chat-state', listener);
    return () => ipcRenderer.removeListener('chat-state', listener);
  },
});
